-- Ecology Consulting Project QA. Additive schema only; no production seed/backfill.
-- Apply after the existing projects, assignment, portal_events and visibility migrations.
-- The trusted API verifies session/portal access and runs the pure engine before
-- calling this service-only transaction. Never expose a replacement-state RPC to browsers.
begin;

create table if not exists public.project_qa_workspaces (
  project_id uuid primary key references public.projects(id) on delete restrict,
  version integer not null check (version >= 1),
  workspace jsonb not null check (jsonb_typeof(workspace) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict,
  check (workspace->>'projectId' = project_id::text),
  check ((workspace->>'version')::integer = version)
);
create table if not exists public.project_qa_audit (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete restrict,
  version integer not null check (version >= 1),
  actor_id uuid not null references auth.users(id) on delete restrict,
  action text not null,
  entity_id text not null,
  before_state jsonb not null,
  after_state jsonb not null,
  created_at timestamptz not null default now(),
  unique(project_id, version)
);
create table if not exists public.project_qa_notifications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete restrict,
  audit_id uuid not null references public.project_qa_audit(id) on delete restrict,
  recipient_id uuid not null references auth.users(id) on delete restrict,
  dedup_key text not null unique,
  event_type text not null,
  portal_event_id uuid references public.portal_events(id) on delete restrict,
  status text not null default 'published' check (status = 'published'),
  created_at timestamptz not null default now()
);
create index if not exists project_qa_audit_project_recent on public.project_qa_audit(project_id, version desc);
create index if not exists project_qa_notifications_project_recent on public.project_qa_notifications(project_id, created_at desc);

alter table public.project_qa_workspaces enable row level security;
alter table public.project_qa_audit enable row level security;
alter table public.project_qa_notifications enable row level security;
alter table public.project_qa_workspaces force row level security;
alter table public.project_qa_audit force row level security;
alter table public.project_qa_notifications force row level security;
-- No browser policies. The API is the only read/mutation boundary.
revoke all on public.project_qa_workspaces, public.project_qa_audit, public.project_qa_notifications from public, anon, authenticated, service_role;
grant select on public.project_qa_workspaces, public.project_qa_audit, public.project_qa_notifications to service_role;

create or replace function public.project_qa_append_only()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'QA_APPEND_ONLY: QA audit and notification receipts are append-only.';
end;
$$;
drop trigger if exists project_qa_audit_immutable on public.project_qa_audit;
create trigger project_qa_audit_immutable before update or delete on public.project_qa_audit for each row execute function public.project_qa_append_only();
drop trigger if exists project_qa_notifications_immutable on public.project_qa_notifications;
create trigger project_qa_notifications_immutable before update or delete on public.project_qa_notifications for each row execute function public.project_qa_append_only();

create or replace function public.project_qa_is_active(p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from auth.users u where u.id = p_user_id
    and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
    and coalesce(u.raw_user_meta_data->>'staff_directory_active','true') <> 'false'
    and lower(u.email) like '%@ecologyconsulting.au' limit 1);
$$;
create or replace function public.project_qa_is_admin(p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.project_qa_is_active(p_user_id) and exists(select 1 from auth.users u where u.id = p_user_id
    and (lower(u.email) in ('aaron.dooley@ecologyconsulting.au','tony.webster@ecologyconsulting.au')
      or exists(select 1 from public.admin_emails a where lower(a.email) = lower(u.email) limit 1)) limit 1);
$$;
create or replace function public.project_qa_is_member(p_project_id uuid, p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.project_qa_is_active(p_user_id) and exists (
    select 1 from public.projects p where p.id = p_project_id and p.deleted_at is null and (
      p.project_lead_user_id = p_user_id or p.overseeing_senior_ecologist_user_id = p_user_id
      or exists(select 1 from public.project_allocations a where a.project_id = p.id and a.staff_user_id = p_user_id and a.active = true limit 1)
      or exists(select 1 from public.project_activities a join public.project_activity_assignees s on s.activity_id = a.id
        where a.project_id = p.id and a.is_active = true and s.staff_user_id = p_user_id and s.removed_at is null and s.acceptance_status in ('accepted','actioned') limit 1)
      or exists(select 1 from public.project_activities a where a.project_id = p.id and a.is_active = true and a.staff_user_id = p_user_id
        and a.acceptance_status in ('accepted','actioned') and not exists(select 1 from public.project_activity_assignees s where s.activity_id = a.id limit 1) limit 1)
    ) limit 1);
$$;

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
  t timestamptz := clock_timestamp();
begin
  claimed_role := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role');
  if claimed_role is distinct from 'service_role' then raise exception 'QA_FORBIDDEN: Service-only QA transaction.'; end if;
  if p_expected_version is null or p_expected_version < 0 or p_expected_version > 2147483646 then raise exception 'QA_STALE_VERSION: Supply a current expected version.'; end if;
  if p_actor_is_admin is null or p_actor_id is null then raise exception 'QA_FORBIDDEN: Verified actor context required.'; end if;
  -- Serialize new and existing workspace writers on the project, then workspace.
  select id,status,deleted_at into p from public.projects where id = p_project_id limit 1 for update;
  if not found or p.deleted_at is not null then raise exception 'QA_FORBIDDEN: An existing non-deleted project is required.'; end if;
  perform u.id from auth.users u where u.id = p_actor_id for share;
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
  if action_name is null or action_name not in ('set_governance','add_control','remove_controls','assign_task','assign_gate','grant_delegation','accept_delegation','revoke_delegation','start_task','add_evidence','submit_task','review_task','approve_task','close_task','propose_na','approve_na','add_comment','resolve_comment','verify_comment','create_plan','revise_plan','submit_plan','review_plan','approve_plan','set_plan_requirements','verify_readiness','acknowledge_plan','submit_gate','review_gate','approve_gate','raise_issue','resolve_issue','verify_issue','reopen_issue','certify_release','submit_release','archive_release') then raise exception 'QA_STATE_CONFLICT: Unsupported audited action.'; end if;
  if coalesce(old_state.workspace->'release'->>'status','draft') = 'archived' then raise exception 'QA_STATE_CONFLICT: Archived workspace is immutable.'; end if;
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
        or (authority_record->>'effectiveFrom')::timestamptz > t or (authority_record->>'expiresAt')::timestamptz <= t then raise exception 'QA_FORBIDDEN: Current personally accepted delegation required at commit.'; end if;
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
revoke all on function public.project_qa_append_only(), public.project_qa_is_active(uuid), public.project_qa_is_admin(uuid), public.project_qa_is_member(uuid,uuid), public.project_qa_commit(uuid,integer,uuid,boolean,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.project_qa_is_active(uuid), public.project_qa_is_admin(uuid), public.project_qa_is_member(uuid,uuid), public.project_qa_commit(uuid,integer,uuid,boolean,jsonb,jsonb,jsonb) to service_role;

commit;
