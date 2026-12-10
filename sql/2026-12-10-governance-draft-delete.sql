-- Delete a selected, unused governance draft without affecting approved records.
-- The application authenticates and authorises the administrator before calling
-- this function. Only the server-side service role may execute it.
-- Uploaded files remain in the private bucket because another document or a
-- previous version may reference the same object.

begin;

create or replace function public.delete_governance_draft(
  p_document_id uuid,
  p_actor_id uuid
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  target public.policy_documents%rowtype;
  version_history jsonb;
begin
  if p_document_id is null or p_actor_id is null then
    raise exception 'A document and administrator are required.';
  end if;

  -- Lock first so a simultaneous status change cannot publish or open the
  -- document between the status check and deletion.
  select * into target
  from public.policy_documents
  where id = p_document_id
  for update;

  if not found then
    return jsonb_build_object('id', p_document_id, 'status', 'error', 'message', 'Document not found; refresh the register.');
  end if;

  if target.status <> 'draft' then
    return jsonb_build_object('id', target.id, 'title', target.title, 'status', 'error', 'message', 'Only drafts can be deleted; this document has changed status.');
  end if;

  -- Documents which have generated a review, consultation, acknowledgement,
  -- approval or dependent revision contain controlled history. Preserve them.
  if target.consultation_starts_at is not null
    or target.submitted_for_approval_at is not null
    or target.approved_at is not null
    or target.published_at is not null
    or target.review_assigned_to is not null
    or target.review_assigned_at is not null
    or target.review_completed_at is not null
    or exists (select 1 from public.policy_document_comments c where c.document_id = target.id)
    or exists (select 1 from public.policy_acknowledgements a where a.document_id = target.id)
    or exists (select 1 from public.policy_document_versions v where v.document_id = target.id and v.status <> 'draft')
    or exists (select 1 from public.portal_events e where e.source_table = 'policy_documents' and e.source_id = target.id)
    or exists (select 1 from public.policy_documents d where d.supersedes_document_id = target.id)
  then
    return jsonb_build_object('id', target.id, 'title', target.title, 'status', 'error', 'message', 'This draft has review, approval or dependent-document history and was retained.');
  end if;

  select coalesce(jsonb_agg(to_jsonb(v) order by v.recorded_at, v.id), '[]'::jsonb)
  into version_history
  from public.policy_document_versions v
  where v.document_id = target.id;

  -- The audit snapshot and deletion are in the same database transaction. If
  -- either fails, neither is committed. Draft versions cascade with the row,
  -- but their snapshots remain available to administrators in the audit log.
  insert into public.admin_audit_log (
    actor_id, action, entity_type, entity_id, resource_key, before_data, after_data, reason
  ) values (
    p_actor_id, 'governance.draft_deleted', 'policy_document', target.id,
    'admin.internal_governance',
    jsonb_build_object('document', to_jsonb(target), 'versions', version_history),
    jsonb_build_object('removed_from_register', true, 'private_storage_retained', true),
    'Administrator deleted a selected draft from the governance register.'
  );

  delete from public.policy_documents
  where id = target.id and status = 'draft';

  if not found then
    raise exception 'The document changed before it could be deleted.';
  end if;

  return jsonb_build_object('id', target.id, 'title', target.title, 'status', 'deleted');
end;
$function$;

revoke all on function public.delete_governance_draft(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_governance_draft(uuid, uuid) to service_role;

commit;
