-- Forward QA setup compatibility migration. Applied 2026-12-16 after QA control setup and internal training categories.
-- This forward migration preserves the service-only transaction, CAS, RLS, audit
-- and notification guarantees while allowing audited manual-control setup actions.
begin;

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
  if action_name is null or action_name not in ('set_governance','add_control','remove_controls','update_setup','request_qa_applicability','review_qa_applicability','assign_task','assign_gate','grant_delegation','accept_delegation','revoke_delegation','start_task','add_evidence','submit_task','review_task','approve_task','close_task','propose_na','approve_na','add_comment','resolve_comment','verify_comment','create_plan','revise_plan','submit_plan','review_plan','approve_plan','set_plan_requirements','verify_readiness','acknowledge_plan','submit_gate','review_gate','approve_gate','raise_issue','resolve_issue','verify_issue','reopen_issue','certify_release','submit_release','archive_release','generate_deliverable_qa','submit_deliverable_qa','authorise_deliverable_qa','assign_qa_component','assign_qa_output','add_qa_component_evidence','add_qa_output_evidence','submit_qa_component','submit_qa_output','review_qa_component','review_qa_output','approve_qa_component','approve_qa_output','revise_qa_output','add_qa_comment','resolve_qa_comment','verify_qa_comment') then raise exception 'QA_STATE_CONFLICT: Unsupported audited action.'; end if;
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
  if action_name in ('request_qa_applicability','review_qa_applicability') then
    -- A whole-plan disposition is a named governance request and an independent
    -- Senior Ecologist review, not an implicit bulk N/A or release exemption.
    identity := p_workspace->'governance'->>'projectManagerId';
    changed := p_workspace->'governance'->>'seniorEcologistId';
    if identity is null or changed is null or identity=changed or not public.project_qa_is_member(p_project_id,identity::uuid)
      or not public.project_qa_is_member(p_project_id,changed::uuid) then
      raise exception 'QA_ROLE_CONFLICT: Independent active project manager and Senior Ecologist required.';
    end if;
    perform public.project_qa_lock_signatories(p_project_id,array[identity::uuid,changed::uuid]);
    for bucket in select unnest(array['tasks','gates','plans','deliverableQA']) loop
      if p_workspace->bucket is distinct from p_audit->'before'->bucket then
        raise exception 'QA_STATE_CONFLICT: Applicability cannot change QA records.';
      end if;
    end loop;
    if p_workspace->'release' is distinct from p_audit->'before'->'release' then
      raise exception 'QA_STATE_CONFLICT: Applicability cannot change release decisions.';
    end if;
    changed := p_workspace->'qaApplicability';
    if jsonb_typeof(changed) is distinct from 'object' or changed->>'status' not in ('applicable','not_applicable')
      or changed->'history' is distinct from p_audit->'before'->'qaApplicability'->'history' then
      raise exception 'QA_STATE_CONFLICT: Invalid whole QA plan disposition.';
    end if;
    if action_name='request_qa_applicability' then
      if not p_actor_is_admin and p_actor_id::text is distinct from identity then
        raise exception 'QA_ROLE_DENIED: Project manager or administrator request required.';
      end if;
      if changed->>'status' is distinct from p_audit->'before'->'qaApplicability'->>'status'
        or changed->'request'->>'requestedBy' is distinct from p_actor_id::text
        or changed->'request'->>'requestedStatus' not in ('applicable','not_applicable')
        or changed->'review'->>'status' is distinct from 'pending'
        or changed->'review'->>'reviewerId' is distinct from p_workspace->'governance'->>'seniorEcologistId'
        or length(btrim(coalesce(changed->'request'->>'reason',''))) not between 1 and 2000 then
        raise exception 'QA_STATE_CONFLICT: Exact reasoned disposition request required.';
      end if;
    else
      if p_actor_id::text is distinct from p_workspace->'governance'->>'seniorEcologistId'
        or p_actor_id::text is distinct from p_audit->'before'->'qaApplicability'->'review'->>'reviewerId'
        or p_actor_id::text = p_audit->'before'->'qaApplicability'->'request'->>'requestedBy'
        or p_audit->'before'->'qaApplicability'->'review'->>'status' is distinct from 'pending'
        or changed->'review'->>'status' not in ('accepted','declined')
        or changed->'review'->>'reviewerId' is distinct from p_actor_id::text
        or length(btrim(coalesce(changed->'review'->>'findings',''))) not between 1 and 2000 then
        raise exception 'QA_ROLE_CONFLICT: Current independent Senior Ecologist review required.';
      end if;
      if changed->'review'->>'status'='accepted' then
        if changed->>'status' is distinct from p_audit->'before'->'qaApplicability'->'request'->>'requestedStatus' then
          raise exception 'QA_STATE_CONFLICT: Disposition must match the reviewed request.';
        end if;
      elsif changed->>'status' is distinct from p_audit->'before'->'qaApplicability'->>'status' then
        raise exception 'QA_STATE_CONFLICT: Declined disposition cannot change effective applicability.';
      end if;
    end if;
    perform public.project_qa_lock_signatories(p_project_id,array[p_actor_id]);
  end if;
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

commit;
