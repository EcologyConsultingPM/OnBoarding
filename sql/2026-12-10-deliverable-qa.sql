-- Prepared for review: not applied by this update. Retains 251-control template and all existing RLS/audit guarantees.
-- Membership sources and signatory rows are locked before their current status is read.
create or replace function public.project_qa_lock_signatories(p_project_id uuid, p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform a.id from public.project_allocations a where a.project_id=p_project_id order by a.id for share;
  perform a.id from public.project_activities a where a.project_id=p_project_id order by a.id for share;
  perform s.id from public.project_activity_assignees s join public.project_activities a on a.id=s.activity_id
    where a.project_id=p_project_id order by s.id for share of s;
  perform u.id from auth.users u where u.id=any(p_ids) order by u.id for share;
end;
$$;
create or replace function public.project_qa_current_authority(w jsonb, signing jsonb, delegate_id text, required_scope text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare d jsonb; wall_time timestamptz;
begin
  d := w->'delegations'->(signing->'delegation'->>'id');
  wall_time := clock_timestamp();
  return coalesce(d is not null and d->>'projectId'=w->>'projectId' and d->>'delegateId'=delegate_id
    and signing->>'actorId'=delegate_id and d->>'acceptedAt' is not null and d->>'revokedAt' is null
    and d->'scopes' ? required_scope
    and (d->>'effectiveFrom')::timestamptz <= wall_time and (d->>'expiresAt')::timestamptz > wall_time,false);
end;
$$;
create or replace function public.project_qa_current_deliverable_plan(p_project_id uuid, w jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare extension jsonb := w->'deliverableQA'; signing jsonb; senior_id text;
begin
  signing := extension->'authorisation'; senior_id := w->'governance'->>'seniorEcologistId';
  perform public.project_qa_lock_signatories(p_project_id,array[senior_id::uuid,(w->'governance'->>'projectManagerId')::uuid]);
  return coalesce(extension->>'status'='authorised' and signing->>'version'=extension->>'version'
    and senior_id <> w->'governance'->>'projectManagerId'
    and public.project_qa_is_member(p_project_id,senior_id::uuid)
    and public.project_qa_is_member(p_project_id,(w->'governance'->>'projectManagerId')::uuid)
    and public.project_qa_current_authority(w,signing,senior_id,'qa-plan'),false);
end;
$$;
create or replace function public.project_qa_current_deliverable_approval(p_project_id uuid,w jsonb,item jsonb,required_scope text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform public.project_qa_lock_signatories(p_project_id,array[(item->>'ownerId')::uuid,(item->>'reviewerId')::uuid,(item->>'approverId')::uuid]);
  return coalesce(item->>'status' in ('approved','closed') and item->'approval'->>'version'=item->>'version'
    and item->>'ownerId' <> item->>'reviewerId' and item->>'ownerId' <> item->>'approverId' and item->>'reviewerId' <> item->>'approverId'
    and public.project_qa_is_member(p_project_id,(item->>'ownerId')::uuid)
    and public.project_qa_is_member(p_project_id,(item->>'reviewerId')::uuid)
    and public.project_qa_is_member(p_project_id,(item->>'approverId')::uuid)
    and public.project_qa_current_authority(w,item->'approval',item->>'approverId',required_scope),false);
end;
$$;
revoke all on function public.project_qa_lock_signatories(uuid,uuid[]), public.project_qa_current_authority(jsonb,jsonb,text,text), public.project_qa_current_deliverable_plan(uuid,jsonb), public.project_qa_current_deliverable_approval(uuid,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.project_qa_lock_signatories(uuid,uuid[]), public.project_qa_current_authority(jsonb,jsonb,text,text), public.project_qa_current_deliverable_plan(uuid,jsonb), public.project_qa_current_deliverable_approval(uuid,jsonb,jsonb,text) to service_role;

create or replace function public.project_qa_commit(
  p_project_id uuid, p_expected_version integer, p_actor_id uuid, p_actor_is_admin boolean,
  p_workspace jsonb, p_audit jsonb, p_notifications jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p record;
  old_state public.project_qa_workspaces%rowtype;
  receipt public.project_qa_audit%rowtype;
  current_version integer;
  n jsonb;
  event_id uuid;
  changed jsonb;
  before_item jsonb;
  bucket text;
  role_key text;
  identity text;
  action_name text;
  decision_record jsonb;
  authority_record jsonb;
  claimed_role text;
  source_deliverables jsonb;
  extension jsonb;
  t timestamptz;
begin
  claimed_role := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role');
  if claimed_role is distinct from 'service_role' then raise exception 'QA_FORBIDDEN: Service-only QA transaction.'; end if;
  if p_expected_version is null or p_expected_version < 0 or p_expected_version > 2147483646 then raise exception 'QA_STALE_VERSION: Supply a current expected version.'; end if;
  if p_actor_is_admin is null or p_actor_id is null then raise exception 'QA_FORBIDDEN: Verified actor context required.'; end if;
  -- Serialize new and existing workspace writers on the project, then workspace.
  select id,status,deleted_at into p from public.projects where id = p_project_id limit 1 for update;
  if not found or p.deleted_at is not null then raise exception 'QA_FORBIDDEN: An existing non-deleted project is required.'; end if;
  perform public.project_qa_lock_signatories(p_project_id,array[p_actor_id]);
  if not public.project_qa_is_active(p_actor_id) then raise exception 'QA_INACTIVE_ACTOR: Current active directory actor required.'; end if;
  if p_actor_is_admin then
    if not public.project_qa_is_admin(p_actor_id) then raise exception 'QA_FORBIDDEN: Administrator context could not be verified.'; end if;
  elsif p.status <> 'active' or not public.project_qa_is_member(p_project_id, p_actor_id) then
    raise exception 'QA_FORBIDDEN: Active project membership required.';
  end if;
  -- Recheck visibility in the transaction; no technical authority is inferred.
  if exists(select 1 from public.portal_visibility_overrides v where v.user_id = p_actor_id and v.is_visible = false
    and v.resource_key = any(case when p_actor_is_admin then array['admin.projects','admin.projects.qa'] else array['staff.qa'] end) limit 1) then
    raise exception 'QA_FORBIDDEN: Project QA portal resource is disabled.';
  end if;
  select project_id,version,workspace,updated_at,updated_by into old_state from public.project_qa_workspaces where project_id = p_project_id limit 1 for update;
  current_version := coalesce(old_state.version, 0);
  if current_version <> p_expected_version then raise exception 'QA_STALE_VERSION: Reload current version %.', current_version; end if;
  if jsonb_typeof(p_workspace) is distinct from 'object' or p_workspace->>'projectId' is distinct from p_project_id::text
    or (p_workspace->>'version')::integer is distinct from current_version + 1
    or p_workspace->>'templateVersion' is distinct from 'EC-QA-2026-12-10.1'
    or p_workspace->>'projectType' is null or p_workspace->>'projectType' not in ('BDAR','NON_BAM')
    or jsonb_typeof(p_workspace->'tasks') is distinct from 'object'
    or (select count(*) from jsonb_object_keys(p_workspace->'tasks')) < 251
    or (select count(*) from jsonb_object_keys(p_workspace->'tasks')) > 351
    or jsonb_typeof(p_workspace->'gates') is distinct from 'object'
    or (select count(*) from jsonb_object_keys(p_workspace->'gates')) <> 6
    or octet_length(p_workspace::text) > 16000000 then raise exception 'QA_STATE_CONFLICT: Invalid engine workspace envelope.'; end if;
  if jsonb_typeof(p_audit) is distinct from 'object' or p_audit->>'projectId' is distinct from p_project_id::text
    or p_audit->>'actorId' is distinct from p_actor_id::text or (p_audit->>'version')::integer is distinct from current_version + 1
    or p_audit->'after' is distinct from p_workspace or jsonb_typeof(p_audit->'before') is distinct from 'object'
    or p_audit->'before'->>'projectId' is distinct from p_project_id::text
    or (p_audit->'before'->>'version')::integer is distinct from current_version
    or (current_version > 0 and p_audit->'before' is distinct from old_state.workspace) then raise exception 'QA_STATE_CONFLICT: Audit must exactly match actor, before-state and persisted after-state.'; end if;
  action_name := p_audit->>'action';
  if action_name is null or action_name not in ('set_governance','add_control','remove_controls','assign_task','assign_gate','grant_delegation','accept_delegation','revoke_delegation','start_task','add_evidence','submit_task','review_task','approve_task','close_task','propose_na','approve_na','add_comment','resolve_comment','verify_comment','create_plan','revise_plan','submit_plan','review_plan','approve_plan','set_plan_requirements','verify_readiness','acknowledge_plan','submit_gate','review_gate','approve_gate','raise_issue','resolve_issue','verify_issue','reopen_issue','certify_release','submit_release','archive_release','generate_deliverable_qa','submit_deliverable_qa','authorise_deliverable_qa','assign_qa_component','assign_qa_output','add_qa_component_evidence','add_qa_output_evidence','submit_qa_component','submit_qa_output','review_qa_component','review_qa_output','approve_qa_component','approve_qa_output','revise_qa_output','add_qa_comment','resolve_qa_comment','verify_qa_comment') then raise exception 'QA_STATE_CONFLICT: Unsupported audited action.'; end if;
  if coalesce(old_state.workspace->'release'->>'status','draft') = 'archived' then raise exception 'QA_STATE_CONFLICT: Archived workspace is immutable.'; end if;
  -- The service-generated plan is pinned to the actual current saved outputs.
  extension := p_workspace->'deliverableQA';
  if extension is not null then
    perform d.id from public.project_deliverables d where d.project_id=p_project_id and d.is_active=true order by d.id for share;
    select coalesce(jsonb_agg(jsonb_build_object('id',d.id::text,'type',coalesce(d.deliverable_type,''),'title',coalesce(d.title,''),'dueDate',d.due_date) order by d.id),'[]'::jsonb)
      into source_deliverables from public.project_deliverables d where d.project_id=p_project_id and d.is_active=true;
    if extension->'sourceDeliverables' is distinct from source_deliverables
      or extension->>'libraryVersion' is distinct from 'EC-DQA-2026-12-10.1'
      or jsonb_typeof(extension->'components') is distinct from 'object'
      or jsonb_typeof(extension->'outputs') is distinct from 'object'
      or jsonb_array_length(source_deliverables) not between 1 and 100 then
      raise exception 'QA_DELIVERABLES_CHANGED: Generate a reviewed plan for the current saved deliverables.';
    end if;
    if (action_name='authorise_deliverable_qa' and extension->>'status'='authorised') or
      action_name in ('submit_qa_component','submit_qa_output','review_qa_component','review_qa_output','approve_qa_component','approve_qa_output','submit_gate','review_gate','approve_gate','certify_release','submit_release','archive_release') then
      if not public.project_qa_current_deliverable_plan(p_project_id,p_workspace) then
        raise exception 'QA_FORBIDDEN: Current independent Senior Ecologist QA-plan delegation required.';
      end if;
      if action_name='authorise_deliverable_qa' and extension->'authorisation'->>'actorId' is distinct from p_actor_id::text then
        raise exception 'QA_FORBIDDEN: Personal Senior Ecologist authorisation required.';
      end if;
    end if;
    if action_name in ('submit_release','archive_release') or action_name in ('submit_gate','review_gate','approve_gate') and p_audit->>'entityId'='GF' then
      foreach bucket in array array['components','outputs'] loop
        for identity, changed in select key,value from jsonb_each(extension->bucket) loop
          if not public.project_qa_current_deliverable_approval(p_project_id,p_workspace,changed,(case when bucket='outputs' then 'qa-output:' else 'qa-component:' end)||identity) then
            raise exception 'QA_FORBIDDEN: Every component and output needs current exact approval authority.';
          end if;
        end loop;
      end loop;
    end if;
    if action_name in ('submit_qa_component','submit_qa_output','review_qa_component','review_qa_output','approve_qa_component','approve_qa_output') then
      bucket := case when action_name like '%_output' then 'outputs' else 'components' end;
      changed := extension->bucket->(p_audit->>'entityId');
      if changed is null then raise exception 'QA_STATE_CONFLICT: Exact deliverable decision target required.'; end if;
      perform public.project_qa_lock_signatories(p_project_id,array[(changed->>'ownerId')::uuid,(changed->>'reviewerId')::uuid,(changed->>'approverId')::uuid]);
      foreach role_key in array array['ownerId','reviewerId','approverId'] loop
        identity := changed->>role_key;
        if identity is null or not public.project_qa_is_member(p_project_id,identity::uuid) then raise exception 'QA_NOT_ACTIVE_TEAM: Deliverable signatories must remain active project members.'; end if;
      end loop;
      if changed->>'ownerId'=changed->>'reviewerId' or changed->>'ownerId'=changed->>'approverId' or changed->>'reviewerId'=changed->>'approverId' then raise exception 'QA_FORBIDDEN: Three independent deliverable signatories required.'; end if;
      if action_name like 'review_%' then
        if changed->>'reviewerId' is distinct from p_actor_id::text or changed->'review'->>'actorId' is distinct from p_actor_id::text or changed->'review'->>'version' is distinct from changed->>'version' then raise exception 'QA_FORBIDDEN: Current named deliverable review required.'; end if;
      elsif action_name like 'submit_%' then
        if changed->>'ownerId' is distinct from p_actor_id::text or changed->'submission'->>'actorId' is distinct from p_actor_id::text or changed->'submission'->>'version' is distinct from changed->>'version' then raise exception 'QA_FORBIDDEN: Current named deliverable submission required.'; end if;
      else
        decision_record := changed->'approval';
        authority_record := p_workspace->'delegations'->(decision_record->'delegation'->>'id');
        if changed->>'approverId' is distinct from p_actor_id::text or decision_record->>'actorId' is distinct from p_actor_id::text or decision_record->>'version' is distinct from changed->>'version'
          or authority_record->>'delegateId' is distinct from p_actor_id::text or authority_record->>'acceptedAt' is null or authority_record->>'revokedAt' is not null
          or not coalesce(authority_record->'scopes' ? (case when bucket='outputs' then 'qa-output:' else 'qa-component:' end || (p_audit->>'entityId')),false)
          or not public.project_qa_current_authority(p_workspace,decision_record,p_actor_id::text,(case when bucket='outputs' then 'qa-output:' else 'qa-component:' end || (p_audit->>'entityId'))) then raise exception 'QA_FORBIDDEN: Exact current deliverable approval delegation required.'; end if;
      end if;
    end if;
    foreach bucket in array array['components','outputs'] loop
      for identity, changed in select key,value from jsonb_each(extension->bucket) loop
        before_item := old_state.workspace->'deliverableQA'->bucket->identity;
        foreach role_key in array array['ownerId','reviewerId','approverId'] loop
          if changed->>role_key is not null and changed->>role_key is distinct from before_item->>role_key then
            perform public.project_qa_lock_signatories(p_project_id,array[(changed->>role_key)::uuid]);
            if not public.project_qa_is_member(p_project_id,(changed->>role_key)::uuid) then raise exception 'QA_NOT_ACTIVE_TEAM: New deliverable role must be an active named project member.'; end if;
          end if;
        end loop;
      end loop;
    end loop;
  elsif action_name in ('generate_deliverable_qa','submit_deliverable_qa','authorise_deliverable_qa','assign_qa_component','assign_qa_output','add_qa_component_evidence','add_qa_output_evidence','submit_qa_component','submit_qa_output','review_qa_component','review_qa_output','approve_qa_component','approve_qa_output','revise_qa_output','add_qa_comment','resolve_qa_comment','verify_qa_comment') then
    raise exception 'QA_STATE_CONFLICT: Deliverable action requires a generated plan.';
  end if;
  -- CAS freezes all internal prerequisites. Recheck directory membership and
  -- authority expiry under the lock for the exact new technical decision.
  if action_name in ('review_task','approve_task','approve_na','review_plan','approve_plan','review_gate','approve_gate') then
    bucket := case when action_name like '%_task' or action_name='approve_na' then 'tasks' when action_name like '%_plan' then 'plans' else 'gates' end;
    changed := p_workspace->bucket->(p_audit->>'entityId');
    if changed is null then raise exception 'QA_STATE_CONFLICT: Decision target must match the audit entity.'; end if;
    foreach role_key in array array['ownerId','reviewerId','approverId'] loop
      identity := changed->>role_key;
      if identity is not null then
        perform u.id from auth.users u where u.id=identity::uuid for share;
        if not public.project_qa_is_member(p_project_id,identity::uuid) then raise exception 'QA_NOT_ACTIVE_TEAM: Every current decision signatory must remain active project member.'; end if;
      end if;
    end loop;
    if changed->>'ownerId' is not distinct from changed->>'reviewerId' then raise exception 'QA_FORBIDDEN: Independent review is mandatory.'; end if;
    if action_name like 'review_%' then
      if changed->>'reviewerId' is distinct from p_actor_id::text or changed->'review'->>'actorId' is distinct from p_actor_id::text
        or changed->'review'->>'version' is distinct from changed->>'version' then raise exception 'QA_FORBIDDEN: Exact allocated review actor/version required.'; end if;
    else
      if changed->>'approverId' is distinct from p_actor_id::text or changed->>'ownerId'=p_actor_id::text or changed->>'reviewerId'=p_actor_id::text then raise exception 'QA_FORBIDDEN: Independent named approval is mandatory.'; end if;
      decision_record := case when action_name='approve_na' then changed->'na' else changed->'approval' end;
      authority_record := p_workspace->'delegations'->(decision_record->'delegation'->>'id');
      if authority_record is null or authority_record->>'delegateId' is distinct from p_actor_id::text
        or authority_record->>'acceptedAt' is null or authority_record->>'revokedAt' is not null
        or (authority_record->>'effectiveFrom')::timestamptz > clock_timestamp() or (authority_record->>'expiresAt')::timestamptz <= clock_timestamp() then raise exception 'QA_FORBIDDEN: Current personally accepted delegation required at commit.'; end if;
    end if;
  end if;
  -- Check newly introduced or reassigned current identities, not historical
  -- signatories. This retains originals and allows inactive staff reassignment.
  foreach bucket in array array['tasks','gates','plans'] loop
    for identity, changed in select key,value from jsonb_each(coalesce(p_workspace->bucket,'{}'::jsonb)) loop
      before_item := p_audit->'before'->bucket->identity;
      foreach role_key in array array['ownerId','reviewerId','approverId'] loop
        if changed->>role_key is not null and changed->>role_key is distinct from before_item->>role_key then
          perform u.id from auth.users u where u.id = (changed->>role_key)::uuid for share;
          if not public.project_qa_is_member(p_project_id, (changed->>role_key)::uuid) then raise exception 'QA_NOT_ACTIVE_TEAM: New QA role must be an active named project member.'; end if;
        end if;
      end loop;
    end loop;
  end loop;
  foreach role_key in array array['projectManagerId','seniorEcologistId','assessorId'] loop
    identity := p_workspace->'governance'->>role_key;
    if identity is not null and identity is distinct from p_audit->'before'->'governance'->>role_key and not public.project_qa_is_member(p_project_id, identity::uuid) then raise exception 'QA_NOT_ACTIVE_TEAM: Governance identity must be active project member.'; end if;
  end loop;
  if jsonb_typeof(p_notifications) is distinct from 'array' or jsonb_array_length(p_notifications) > 200 then raise exception 'QA_STATE_CONFLICT: Bounded notification array required.'; end if;
  -- Recheck time-sensitive prerequisites after every potentially blocking role lock.
  if extension is not null and action_name in ('authorise_deliverable_qa','submit_qa_component','submit_qa_output','review_qa_component','review_qa_output','approve_qa_component','approve_qa_output','submit_gate','review_gate','approve_gate','certify_release','submit_release','archive_release') and not (action_name='authorise_deliverable_qa' and extension->>'status'<>'authorised') then
    if not public.project_qa_current_deliverable_plan(p_project_id,p_workspace) then raise exception 'QA_FORBIDDEN: QA-plan authority expired before persistence.'; end if;
    if action_name in ('submit_qa_output','review_qa_output','approve_qa_output') then
      for identity, changed in select key,value from jsonb_each(extension->'components') loop
        if changed->'deliverableIds' ? (p_audit->>'entityId') and not public.project_qa_current_deliverable_approval(p_project_id,p_workspace,changed,'qa-component:'||identity) then
          raise exception 'QA_FORBIDDEN: Every linked component needs current exact approval authority.';
        end if;
      end loop;
      if not public.project_qa_current_deliverable_plan(p_project_id,p_workspace) then raise exception 'QA_FORBIDDEN: QA-plan authority expired while checking linked components.'; end if;
    end if;
    if action_name in ('approve_qa_component','approve_qa_output') then
      bucket := case when action_name='approve_qa_output' then 'outputs' else 'components' end;
      changed := extension->bucket->(p_audit->>'entityId');
      if not public.project_qa_current_deliverable_approval(p_project_id,p_workspace,changed,(case when bucket='outputs' then 'qa-output:' else 'qa-component:' end)|| (p_audit->>'entityId')) then raise exception 'QA_FORBIDDEN: Deliverable approval authority expired before persistence.'; end if;
    end if;
    if action_name in ('submit_release','archive_release') or action_name in ('submit_gate','review_gate','approve_gate') and p_audit->>'entityId'='GF' then
      foreach bucket in array array['components','outputs'] loop
        for identity, changed in select key,value from jsonb_each(extension->bucket) loop
          if not public.project_qa_current_deliverable_approval(p_project_id,p_workspace,changed,(case when bucket='outputs' then 'qa-output:' else 'qa-component:' end)||identity) then
            raise exception 'QA_FORBIDDEN: Final deliverable authority expired before persistence.';
          end if;
        end loop;
      end loop;
    end if;
  end if;
  t := clock_timestamp(); -- Receipt time sampled after all blocking prerequisite locks.
  insert into public.project_qa_workspaces(project_id,version,workspace,updated_at,updated_by)
    values(p_project_id,current_version+1,p_workspace,t,p_actor_id)
    on conflict(project_id) do update set version=excluded.version,workspace=excluded.workspace,updated_at=excluded.updated_at,updated_by=excluded.updated_by;
  insert into public.project_qa_audit(project_id,version,actor_id,action,entity_id,before_state,after_state,created_at)
    values(p_project_id,current_version+1,p_actor_id,action_name,coalesce(p_audit->>'entityId',p_project_id::text),p_audit->'before',p_workspace,t) returning * into receipt;
  -- Both the outbox receipt and existing inbox entry share this transaction.
  -- A portal_events failure rolls back state + audit + outbox; no best-effort save.
  for n in select value from jsonb_array_elements(p_notifications) loop
    identity := n->>'recipientId';
    if identity is null or not public.project_qa_is_member(p_project_id, identity::uuid) then raise exception 'QA_NOT_ACTIVE_TEAM: Notification recipient must be active project member.'; end if;
    if n->>'dedupKey' is distinct from p_project_id::text || ':' || (current_version+1)::text || ':' || identity || ':' || (n->>'eventType')
      or length(n->>'title') not between 1 and 300 or n->>'eventType' not like 'qa_%'
      or n->>'href' is distinct from '/staff/qa?projectId=' || p_project_id::text then raise exception 'QA_STATE_CONFLICT: Invalid notification envelope.'; end if;
    if not exists(select 1 from public.project_qa_notifications o where o.dedup_key = n->>'dedupKey' limit 1) then
      insert into public.portal_events(recipient_id,event_type,severity,title,body,href,source_table,source_id)
        values(identity::uuid,n->>'eventType','action_required',n->>'title','Open the authorised QA workspace to view this action.',n->>'href','project_qa_workspaces',p_project_id) returning id into event_id;
      insert into public.project_qa_notifications(project_id,audit_id,recipient_id,dedup_key,event_type,portal_event_id,created_at)
        values(p_project_id,receipt.id,identity::uuid,n->>'dedupKey',n->>'eventType',event_id,t);
    end if;
  end loop;
  return jsonb_build_object('workspace',p_workspace,'auditEvent',jsonb_build_object('id',receipt.id,'version',receipt.version,'action',receipt.action,'created_at',receipt.created_at));
end;
$$;
revoke all on function public.project_qa_commit(uuid,integer,uuid,boolean,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.project_qa_commit(uuid,integer,uuid,boolean,jsonb,jsonb,jsonb) to service_role;

-- Existing source and schedule triggers call this shared locked guard.
CREATE OR REPLACE FUNCTION public.project_qa_require_gate(p_project_id uuid, p_gate_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w jsonb; g jsonb; extension jsonb; source_deliverables jsonb; item jsonb; bucket text; identity text;
BEGIN
  -- Same parent lock as project_qa_commit: a check and its source update cannot
  -- race a concurrent QA reopening. Do not lock workspace first.
  PERFORM id FROM public.projects WHERE id = p_project_id FOR UPDATE;
  SELECT workspace INTO w FROM public.project_qa_workspaces WHERE project_id = p_project_id;
  IF w IS NULL THEN RETURN NULL; END IF;
  g := w #> ARRAY['gates', p_gate_id];
  IF g IS NULL OR g->>'status' <> 'approved'
      OR g #>> '{approval,version}' IS DISTINCT FROM g->>'version' THEN
    RAISE EXCEPTION 'QA_GATE_BLOCKED: Current % approval is required for this project operation.', p_gate_id USING ERRCODE = 'P0001';
  END IF;
  extension := w->'deliverableQA';
  IF extension IS NOT NULL THEN
    PERFORM d.id FROM public.project_deliverables d WHERE d.project_id=p_project_id AND d.is_active=true ORDER BY d.id FOR SHARE;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id',d.id::text,'type',coalesce(d.deliverable_type,''),'title',coalesce(d.title,''),'dueDate',d.due_date) ORDER BY d.id),'[]'::jsonb)
      INTO source_deliverables FROM public.project_deliverables d WHERE d.project_id=p_project_id AND d.is_active=true;
    IF extension->'sourceDeliverables' IS DISTINCT FROM source_deliverables
      OR NOT public.project_qa_current_deliverable_plan(p_project_id,w) THEN
      RAISE EXCEPTION 'QA_GATE_BLOCKED: Current deliverable QA plan and Senior Ecologist authority are required.';
    END IF;
    IF p_gate_id='GF' THEN
      FOREACH bucket IN ARRAY ARRAY['outputs','components'] LOOP
        FOR identity,item IN SELECT key,value FROM jsonb_each(extension->bucket) LOOP
          IF NOT public.project_qa_current_deliverable_approval(p_project_id,w,item,(CASE WHEN bucket='outputs' THEN 'qa-output:' ELSE 'qa-component:' END)||identity) THEN
            RAISE EXCEPTION 'QA_GATE_BLOCKED: Every deliverable and linked component needs current independent acceptance and exact authority.';
          END IF;
        END LOOP;
      END LOOP;
    END IF;
  END IF;
  RETURN w;
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_require_gate(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.project_qa_require_gate(uuid,text) TO service_role;


-- Keep the existing project/person/day dedup and atomic inbox delivery.
CREATE OR REPLACE FUNCTION public.project_qa_notify_overdue(p_now timestamptz DEFAULT now())
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp AS $$
DECLARE reminder_day date := (p_now AT TIME ZONE 'Australia/Sydney')::date; reminder record; inserted integer; sent integer := 0; event_uuid uuid;
BEGIN
  IF p_now > now() + interval '5 minutes' OR p_now < now() - interval '2 days' THEN RAISE EXCEPTION 'QA_REMINDER_TIME_INVALID'; END IF;
  FOR reminder IN
    WITH overdue AS (
      SELECT w.project_id,p.name,w.workspace,t.value AS task
      FROM public.project_qa_workspaces w JOIN public.projects p ON p.id = w.project_id
      CROSS JOIN LATERAL (SELECT value FROM jsonb_each(w.workspace->'tasks') UNION ALL SELECT value FROM jsonb_each(COALESCE(w.workspace->'deliverableQA'->'components','{}'::jsonb)) UNION ALL SELECT value FROM jsonb_each(COALESCE(w.workspace->'deliverableQA'->'outputs','{}'::jsonb))) t
      WHERE p.deleted_at IS NULL AND p.status = 'active'
        AND t.value->>'dueDate' ~ '^\d{4}-\d{2}-\d{2}$'
        AND t.value->>'dueDate' < reminder_day::text
        AND t.value->>'status' NOT IN ('approved','closed','na_approved')
    ), recipients AS (
      SELECT project_id,name,CASE WHEN task->>'status' IN ('submitted','resubmitted') THEN task->>'reviewerId' WHEN task->>'status' IN ('awaiting_approval','na_proposed') THEN task->>'approverId' ELSE task->>'ownerId' END AS recipient FROM overdue
      UNION ALL SELECT project_id,name,workspace #>> '{governance,projectManagerId}' FROM overdue
      UNION ALL SELECT project_id,name,workspace #>> '{governance,seniorEcologistId}' FROM overdue
    )
    SELECT r.project_id,r.name,r.recipient::uuid AS recipient_id FROM recipients r JOIN auth.users u ON u.id::text = r.recipient
    WHERE r.recipient IS NOT NULL AND public.project_qa_is_member(r.project_id,r.recipient::uuid)
      AND NOT EXISTS (SELECT 1 FROM public.portal_visibility_overrides v WHERE v.user_id = r.recipient::uuid AND v.resource_key IN ('staff','staff.qa') AND v.is_visible = false)
    GROUP BY r.project_id,r.name,r.recipient
    ORDER BY r.project_id,r.recipient LIMIT 5000
  LOOP
    event_uuid := gen_random_uuid();
    INSERT INTO public.project_qa_overdue_delivery(project_id,recipient_id,reminder_date,event_id) VALUES(reminder.project_id,reminder.recipient_id,reminder_day,event_uuid) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    IF inserted = 1 THEN
      INSERT INTO public.portal_events(id,recipient_id,event_type,severity,title,body,href,source_table,source_id)
      VALUES(event_uuid,reminder.recipient_id,'project_qa_overdue','action_required','Overdue internal QA work',reminder.name || ': a QA deadline requires attention. Open Internal QA to see your current responsibility and any blockers.','/staff/qa?projectId=' || reminder.project_id::text,'project_qa_workspaces',reminder.project_id);
      sent := sent + 1;
    END IF;
  END LOOP;
  RETURN sent;
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_notify_overdue(timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.project_qa_notify_overdue(timestamptz) TO service_role;
