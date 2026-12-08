-- Additive private operational induction checklists; does not read or change
-- staff_progress, L&D, or any existing table. Deploy before the matching API.
-- Requires the existing auth.users, admin_emails, and portal_visibility_overrides.
begin;

create table if not exists public.staff_induction_checklists (
  id uuid primary key default gen_random_uuid(),
  employee_name text not null check (char_length(employee_name) between 1 and 160),
  position text check (position is null or char_length(position) between 1 and 160),
  commencement_date date,
  -- Deliberately no FK to auth.users: historical/pre-account records must not
  -- block account deletion or lose their association if an account is removed.
  staff_user_id uuid,
  template_version text not null,
  template_item_ids text[] not null,
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 122880),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null
);
create index if not exists staff_induction_checklists_created_idx on public.staff_induction_checklists(created_at desc, id desc);
create index if not exists staff_induction_checklists_staff_idx on public.staff_induction_checklists(staff_user_id) where staff_user_id is not null;

create table if not exists public.staff_induction_checklist_audit (
  id bigint generated always as identity primary key,
  checklist_id uuid not null references public.staff_induction_checklists(id),
  version integer not null check (version >= 1),
  actor_id uuid not null,
  event text not null check (event in ('created', 'saved')),
  occurred_at timestamptz not null,
  unique (checklist_id, version)
);
create index if not exists staff_induction_checklist_audit_record_idx on public.staff_induction_checklist_audit(checklist_id, version desc);

alter table public.staff_induction_checklists enable row level security;
alter table public.staff_induction_checklist_audit enable row level security;
-- There are intentionally no direct browser policies. The service role may read
-- records; only the security-definer function can write either table or read
-- and write the audit table. No audit contents are exposed through the API.
revoke all on table public.staff_induction_checklists from public, anon, authenticated, service_role;
revoke all on table public.staff_induction_checklist_audit from public, anon, authenticated, service_role;
grant select on table public.staff_induction_checklists to service_role;
revoke all on sequence public.staff_induction_checklist_audit_id_seq from public, anon, authenticated, service_role;

create or replace function public.ec_mutate_staff_induction_checklist(
  p_action text,
  p_actor_id uuid,
  p_id uuid,
  p_expected_version integer,
  p_employee_name text,
  p_position text,
  p_commencement_date date,
  p_staff_user_id uuid,
  p_template_version text,
  p_template_item_ids text[],
  p_answers jsonb,
  p_actor_is_primary boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor_email text;
  v_before public.staff_induction_checklists%rowtype;
  v_after public.staff_induction_checklists%rowtype;
  v_key text;
  v_item jsonb;
  v_date text;
  v_now timestamptz;
begin
  -- The API derives the primary-admin flag from the verified session, never
  -- from request data. Only the trusted service role can execute this function.
  -- Recheck actor and WHS visibility inside the transaction as defense in depth.
  select lower(btrim(u.email)) into v_actor_email from auth.users u
    where u.id = p_actor_id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
      and (coalesce(p_actor_is_primary, false)
        or exists (select 1 from public.admin_emails a where lower(btrim(a.email)) = lower(btrim(u.email))))
    limit 1;
  if v_actor_email is null or (not coalesce(p_actor_is_primary, false)
    and exists (select 1 from public.portal_visibility_overrides v where v.user_id = p_actor_id
      and v.resource_key = 'admin.whs' and v.is_visible = false limit 1)) then
    raise exception 'INDUCTION_FORBIDDEN' using errcode = '42501';
  end if;
  if p_action not in ('create', 'save') or p_action is null or p_employee_name is null
    or char_length(btrim(p_employee_name)) not between 1 and 160 or p_employee_name ~ '[[:cntrl:]]'
    or (p_position is not null and (char_length(btrim(p_position)) not between 1 and 160 or p_position ~ '[[:cntrl:]]'))
    or p_template_version is null or p_template_version <> 'staff-induction-2026-12-v1'
    or p_answers is null or jsonb_typeof(p_answers) is distinct from 'object'
    or octet_length(p_answers::text) > 122880 then
    raise exception 'INDUCTION_INVALID' using errcode = '22023';
  end if;

  if p_action = 'create' then
    if p_id is not null or p_expected_version is not null or p_answers <> '{}'::jsonb
      or p_template_item_ids is null or cardinality(p_template_item_ids) <> 54
      or (select count(distinct item) from unnest(p_template_item_ids) item) <> 54
      or exists (select 1 from unnest(p_template_item_ids) item where item is null or item !~ '^[a-z0-9-]{1,150}$') then
      raise exception 'INDUCTION_INVALID' using errcode = '22023';
    end if;
    if p_staff_user_id is not null and not exists (
      select 1 from auth.users u where u.id = p_staff_user_id and u.deleted_at is null
        and lower(btrim(u.email)) like '%@ecologyconsulting.au' limit 1
    ) then raise exception 'INDUCTION_INVALID_STAFF' using errcode = '22023'; end if;
    v_now := clock_timestamp();
    insert into public.staff_induction_checklists(employee_name, position, commencement_date, staff_user_id,
      template_version, template_item_ids, answers, version, created_at, created_by, updated_at, updated_by)
    values(btrim(p_employee_name), case when p_position is null then null else btrim(p_position) end,
      p_commencement_date, p_staff_user_id, p_template_version, p_template_item_ids, '{}'::jsonb,
      1, v_now, p_actor_id, v_now, p_actor_id) returning * into v_after;
  else
    if p_id is null or p_expected_version is null or p_expected_version < 1 or p_expected_version >= 2147483647
      or p_staff_user_id is not null or p_template_item_ids is not null then
      raise exception 'INDUCTION_INVALID' using errcode = '22023';
    end if;
    select c.* into v_before from public.staff_induction_checklists c where c.id = p_id for update;
    if not found then raise exception 'INDUCTION_NOT_FOUND' using errcode = 'P0002'; end if;
    if v_before.version <> p_expected_version then raise exception 'INDUCTION_VERSION_CONFLICT' using errcode = '40001'; end if;
    if v_before.template_version <> p_template_version then raise exception 'INDUCTION_TEMPLATE_MISMATCH' using errcode = 'P0001'; end if;
    -- Full snapshot: never silently erase previously supplied keys. To clear a
    -- row the client explicitly sends its empty/unchecked answer object instead.
    if not p_answers ?& array(select jsonb_object_keys(v_before.answers)) then
      raise exception 'INDUCTION_MISSING_SAVED_ANSWER' using errcode = '22023';
    end if;
    for v_key, v_item in select key, value from jsonb_each(p_answers) loop
      if not (v_key = any(v_before.template_item_ids)) or jsonb_typeof(v_item) is distinct from 'object'
        or not (v_item ?& array['done','date','notes','link'])
        or (select count(*) from jsonb_object_keys(v_item)) <> 4
        or jsonb_typeof(v_item -> 'done') is distinct from 'boolean'
        or jsonb_typeof(v_item -> 'notes') is distinct from 'string'
        or jsonb_typeof(v_item -> 'link') is distinct from 'string'
        or char_length(v_item ->> 'notes') > 2000
        or (v_item ->> 'notes') ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'
        or char_length(v_item ->> 'link') > 2048
        or ((v_item ->> 'link') <> '' and (v_item ->> 'link') !~* '^https://[^[:space:]/?#@]+([/?#][^[:space:]]*)?$') then
        raise exception 'INDUCTION_INVALID_ANSWER' using errcode = '22023';
      end if;
      if jsonb_typeof(v_item -> 'date') is distinct from 'null' then
        if jsonb_typeof(v_item -> 'date') is distinct from 'string' then raise exception 'INDUCTION_INVALID_DATE' using errcode = '22023'; end if;
        v_date := v_item ->> 'date';
        if v_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(v_date, 4) = '0000' then
          raise exception 'INDUCTION_INVALID_DATE' using errcode = '22023';
        end if;
        begin
          if to_char(v_date::date, 'YYYY-MM-DD') <> v_date then raise exception 'INDUCTION_INVALID_DATE' using errcode = '22023'; end if;
        exception when invalid_datetime_format or datetime_field_overflow then
          raise exception 'INDUCTION_INVALID_DATE' using errcode = '22023';
        end;
      end if;
    end loop;
    v_now := greatest(clock_timestamp(), v_before.updated_at + interval '1 microsecond');
    update public.staff_induction_checklists set employee_name = btrim(p_employee_name),
      position = case when p_position is null then null else btrim(p_position) end,
      commencement_date = p_commencement_date, answers = p_answers,
      version = v_before.version + 1, updated_at = v_now, updated_by = p_actor_id
    where id = p_id returning * into v_after;
  end if;
  insert into public.staff_induction_checklist_audit(checklist_id, version, actor_id, event, occurred_at)
    values(v_after.id, v_after.version, p_actor_id, case when p_action = 'create' then 'created' else 'saved' end, v_now);
  return to_jsonb(v_after) - 'template_item_ids';
end;
$$;
revoke all on function public.ec_mutate_staff_induction_checklist(text, uuid, uuid, integer, text, text, date, uuid, text, text[], jsonb, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ec_mutate_staff_induction_checklist(text, uuid, uuid, integer, text, text, date, uuid, text, text[], jsonb, boolean) to service_role;
comment on table public.staff_induction_checklists is 'Private per-record operational inductions; public-schema database backups include these records. No client access.';
comment on table public.staff_induction_checklist_audit is 'Private append-only checklist action/version/actor metadata; no answer content. Included in public-schema database backups.';
commit;
