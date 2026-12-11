-- Ecado's existing private server-minted reader JWT already has SELECT grants,
-- but authenticated-only (or absent) RLS policies make populated sources appear
-- empty. Give that role SELECT visibility on its fourteen mapped sources only.
-- No staff/anon policy, table grant, role membership or operational row changes.
-- The existing requireEcadoViewerApi guard remains required before minting.

begin;

do $$
declare
  v_table text;
  v_relation regclass;
  v_rls boolean;
begin
  if not exists (
    select 1 from pg_roles
    where rolname = 'ecado_reader'
      and not rolcanlogin and not rolsuper and not rolbypassrls
    limit 1
  ) then
    raise exception 'Ecado requires the existing NOLOGIN, NOSUPERUSER, NOBYPASSRLS reader role';
  end if;

  foreach v_table in array array[
    'projects', 'project_activities', 'project_deliverables',
    'project_allocations', 'project_activity_assignees',
    'project_budget_sources', 'project_tracker_entries', 'project_charge_rates',
    'service_requests', 'staff_capacity_profiles', 'incident_reports',
    'regulatory_updates', 'staff_certifications', 'quote_drafts'
  ] loop
    v_relation := to_regclass(format('public.%I', v_table));
    if v_relation is null then
      raise exception 'Required Ecado source public.% is missing', v_table;
    end if;
    select c.relrowsecurity into v_rls from pg_class c
      where c.oid = v_relation limit 1;
    if not v_rls then
      raise exception 'Required Ecado source public.% must retain RLS', v_table;
    end if;
    if not has_table_privilege('ecado_reader', v_relation, 'SELECT') then
      raise exception 'Ecado reader has no approved SELECT grant on public.%', v_table;
    end if;
    if has_table_privilege('ecado_reader', v_relation,
      'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'Ecado reader must have no mutation privileges on public.%', v_table;
    end if;

    execute format('drop policy if exists ecado_reader_select on public.%I', v_table);
    execute format(
      'create policy ecado_reader_select on public.%I for select to ecado_reader using (true)',
      v_table
    );
    execute format(
      'comment on policy ecado_reader_select on public.%I is %L',
      v_table,
      'SELECT-only source visibility for the private server-minted Ecado reader. No operational writes or staff/anonymous access changes.'
    );
  end loop;
end
$$;

commit;
