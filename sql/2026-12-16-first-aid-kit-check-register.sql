-- EC-WHS-FAK-001: versioned inventory and an automatic Admin register.
-- Revision 1 retains the existing controlled records. New submissions use
-- revision 2: blank quantity = zero, batch N/A, physical condition and use flags.
-- The API remains the canonical validator for the complete controlled inventory.
begin;

alter table public.first_aid_kit_checks
  add column if not exists inventory_revision integer not null default 1;

alter table public.first_aid_kit_checks
  drop constraint if exists first_aid_kit_checks_inventory_revision_check,
  drop constraint if exists first_aid_kit_checks_revision_due_check,
  add constraint first_aid_kit_checks_inventory_revision_check
    check (inventory_revision in (1, 2)),
  add constraint first_aid_kit_checks_revision_due_check
    check (inventory_revision <> 2 or next_check_due = check_date + 180);

-- One register row per physically checked kit, derived from the durable signed
-- check. No mock register data, duplicate write or separate manual maintenance
-- is needed. Existing checks retain their red/green replacement assessment.
create or replace view public.first_aid_kit_check_register
with (security_invoker = true) as
select
  c.id::text || ':' || (contents.kit->>'kit') as id,
  c.id as check_id,
  contents.kit->>'kit' as kit_class,
  c.checked_by,
  c.checked_by_name as checked_by_name,
  c.check_date,
  c.next_check_due,
  coalesce(nullif(btrim(contents.kit->>'kit_number'), ''), 'Not recorded') as kit_number,
  case
    when c.inventory_revision = 2 and contents.kit->>'items_need_replacing' in ('true', 'false')
      then contents.kit->>'outcome' = 'Failed — kit removed from service'
        or (contents.kit->>'items_need_replacing')::boolean
    else contents.kit->>'outcome' = 'Failed — kit removed from service'
      or exists (
        select 1 from jsonb_array_elements(c.restock_register) as action(value)
        where action.value->>'kit' = contents.kit->>'kit'
        limit 1
      )
  end as items_need_replacing,
  case
    when c.inventory_revision = 2 and (contents.kit->>'defect_count') ~ '^[0-9]{1,3}$'
      then (contents.kit->>'defect_count')::integer
    else 0
  end as defect_count,
  coalesce(contents.kit->>'not_used_since_last_check' = 'true', false) as not_used_since_last_check,
  c.inventory_revision,
  c.created_at
from public.first_aid_kit_checks c
cross join lateral jsonb_array_elements(c.selected_kits) as contents(kit)
where contents.kit->>'kit' in ('A', 'B', 'C');

revoke all on public.first_aid_kit_check_register from public, anon, authenticated, service_role;
grant select on public.first_aid_kit_check_register to service_role;

comment on view public.first_aid_kit_check_register is
  'Automatic, service-only admin projection of signed First Aid kit checks; no signatures or stock detail exposed.';

commit;
