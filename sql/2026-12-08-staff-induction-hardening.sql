-- Supabase may grant project-specific reporting roles default SELECT access on
-- newly created public tables. These checklists and their audit trail are
-- private; revoke those inherited grants on these new tables only. This does
-- not change any existing table, role membership, backup or default privileges.
begin;
do $$
declare
  v_role text;
begin
  foreach v_role in array array['ecado_reader', 'ecado_readonly'] loop
    if exists (select 1 from pg_roles where rolname = v_role) then
      execute format('revoke all on table public.staff_induction_checklists from %I', v_role);
      execute format('revoke all on table public.staff_induction_checklist_audit from %I', v_role);
      execute format('revoke all on sequence public.staff_induction_checklist_audit_id_seq from %I', v_role);
    end if;
  end loop;
end
$$;
commit;
