-- Apply AFTER 2026-11-24-tracker-role-mileage-costs.sql. Function definition only:
-- no historical entries, provenance, rates, balances or policies are rewritten.
-- Existing fingerprint uniqueness and the legacy wrapper remain in force.
begin;

-- Match the import-only approved Task mappings on both sides without changing
-- stored tracker categories. Keep the SQL aliases aligned with the JS mapper.
create or replace function public.ec_timesheet_import_task_key(p_task text)
returns text language sql immutable set search_path = '' as $fn$
  select case public.ec_timesheet_import_text(p_task)
    when 'external consultation' then 'general project management'
    when 'travel' then 'fieldwork travel'
    when 'gis mapping' then 'gis mapping'
    when 'review' then 'qa review'
    when 'desktop field plan' then 'desktop assessment'
    when 'internal consultation' then 'internal meeting'
    when 'quotes and tenders' then 'other'
    when 'qoutes and tenders' then 'other'
    else public.ec_timesheet_import_text(p_task)
  end;
$fn$;
revoke all on function public.ec_timesheet_import_task_key(text) from public,anon,authenticated;
grant execute on function public.ec_timesheet_import_task_key(text) to service_role;

create or replace function public.ec_import_weekly_timesheets_reviewed(
  p_actor_id uuid, p_batch_id uuid, p_entries jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  item jsonb;
  target record;
  allocation record;
  recipient record;
  review jsonb;
  entry_id uuid;
  v_project_id uuid;
  v_source_id uuid;
  v_allocation_id uuid;
  v_staff_id uuid;
  work_day date;
  amount numeric;
  km numeric;
  category text;
  info text;
  fingerprint text;
  current_rate numeric;
  current_mileage numeric;
  total_mileage_charge numeric := 0;
  total_internal_cost numeric := 0;
  unassigned_mileage_charge numeric := 0;
  unassigned_internal_cost numeric := 0;
  is_unassigned boolean;
  metadata jsonb;
  prior_import_context text := current_setting('ec.timesheet_import_context', true);
  request_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role');
  session_role text := nullif(current_setting('role', true), 'none');
  row_count integer := 0;
  allocation_count integer := 0;
  notification_count integer := 0;
  unassigned_count integer := 0;
  unassigned_hours numeric := 0;
  unassigned_charge numeric := 0;
  total_hours numeric := 0;
  total_km numeric := 0;
  total_charge numeric := 0;
  consumed numeric;
  spent numeric;
  internal_spent numeric;
begin
  -- Check the original request/session, not current_user (which is the
  -- SECURITY DEFINER owner). Function EXECUTE stays service-only as well.
  if (request_role is not null and request_role <> 'service_role')
    or not coalesce(session_role = 'service_role' or (session_role is null and
      (session_user = 'service_role' or exists(select 1 from pg_catalog.pg_roles r where r.rolname = session_user and r.rolsuper))), false) then
    raise exception 'A service-authorized administrator import is required.' using errcode='42501';
  end if;
  if not exists(select 1 from auth.users u where u.id=p_actor_id and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now())
    and public.project_closeout_can_manage(p_actor_id) limit 1) then
    raise exception 'Only an active administrator can import timesheets.' using errcode='42501';
  end if;
  if exists(select 1 from auth.users u where u.id=p_actor_id
    and lower(u.email) not in ('aaron.dooley@ecologyconsulting.au','tony.webster@ecologyconsulting.au')
    and exists(select 1 from public.portal_visibility_overrides v where v.user_id=u.id
      and v.resource_key in ('admin.projects','admin.projects.tracker') and v.is_visible=false limit 1) limit 1) then
    raise exception 'Project Tracker import access is disabled for this administrator.' using errcode='42501';
  end if;
  if p_batch_id is null or jsonb_typeof(p_entries) is distinct from 'array'
    or jsonb_array_length(p_entries) not between 1 and 1000 then
    raise exception 'Import requires between 1 and 1000 reviewed entries.';
  end if;
  perform pg_advisory_xact_lock(20261119,1);
  -- Match ordinary staff writes: entry-table BEFORE project/rate/source locks.
  lock table public.project_tracker_entries in share row exclusive mode;
  perform p.id from public.projects p where p.id in (
    select (e->>'project_id')::uuid from jsonb_array_elements(p_entries) e
  ) order by p.id for update;
  perform r.project_id from public.project_charge_rates r where r.project_id in (
    select (e->>'project_id')::uuid from jsonb_array_elements(p_entries) e
  ) order by r.project_id for share;
  perform s.id from public.project_budget_sources s where s.project_id in (
    select (e->>'project_id')::uuid from jsonb_array_elements(p_entries) e
  ) order by s.id for update;
  perform a.id from public.project_budget_allocations a where a.id in (
    select (e->>'budget_allocation_id')::uuid from jsonb_array_elements(p_entries) e
  ) order by a.id for update;

  for item in select value from jsonb_array_elements(p_entries) loop
    v_project_id := (item->>'project_id')::uuid;
    v_source_id := (item->>'budget_source_id')::uuid;
    v_allocation_id := (item->>'budget_allocation_id')::uuid;
    v_staff_id := (item->>'staff_user_id')::uuid;
    work_day := (item->>'work_date')::date;
    amount := (item->>'hours')::numeric;
    metadata := item->'custom_data';
    km := (metadata->>'km')::numeric;
    category := trim(item->>'activity_category');
    info := trim(item->>'activity_information');
    fingerprint := metadata->>'import_fingerprint';
    review := metadata->'import_duplicate_review';
    is_unassigned := coalesce(metadata->>'budget_assignment'='unassigned', false);
    if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(metadata) is distinct from 'object'
      or amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<=0 or amount>24
      or amount<>round(amount,2) or work_day is null or work_day<'1900-01-01' or work_day>'2200-12-31'
      or category is null or char_length(category) not between 1 and 120
      or info is null or char_length(info) not between 1 and 5000
      or fingerprint is null or fingerprint !~ '^[a-f0-9]{64}$'
      or (km is not null and (km::text in ('NaN','Infinity','-Infinity') or km<0 or km>100000)) then
      raise exception 'Invalid values in reviewed timesheet row.';
    end if;
    -- Omission/stale refs never silently opt out. Legacy allocated callers may
    -- omit budget_assignment; both refs must still resolve normally below.
    if (is_unassigned and (not (item ?& array['budget_source_id','budget_allocation_id'])
        or item->'budget_source_id' is distinct from 'null'::jsonb
        or item->'budget_allocation_id' is distinct from 'null'::jsonb))
      or (not is_unassigned and (v_source_id is null or v_allocation_id is null)) then
      raise exception 'Choose both budget references or explicitly choose unassigned with both references SQL NULL.' using errcode='23514';
    end if;
    -- Retain the existing API payload shape, but differing hours are distinct
    -- work and require no overlap decision, reason, token or snapshot comparison.
    if jsonb_typeof(review) is distinct from 'object' or coalesce(review->>'decision','') not in ('new','separate')
      or jsonb_typeof(review->'expected_entries') is distinct from 'array' then
      raise exception 'A current duplicate-review decision is required.' using errcode='40001';
    end if;
    if not exists(select 1 from auth.users u where u.id=v_staff_id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=now()) limit 1) then
      raise exception 'Staff account changed. Refresh the preview.' using errcode='40001';
    end if;
    if is_unassigned then
      select p.name into target from public.projects p
        where p.id=v_project_id and p.status='active' and p.deleted_at is null limit 1;
      if not found then raise exception 'Project changed. Refresh the preview.' using errcode='40001'; end if;
    else
      select p.name,s.service_period_start,s.service_period_end,a.allocation_name,a.allocation_code
        into target from public.projects p
        join public.project_budget_sources s on s.project_id=p.id and s.id=v_source_id
        join public.project_budget_allocations a on a.project_id=p.id and a.budget_source_id=s.id and a.id=v_allocation_id
        where p.id=v_project_id and p.status='active' and p.deleted_at is null
          and s.approval_status='approved' and s.source_type in ('original','variation')
          and a.status='active' and a.staff_visible=true limit 1;
      if not found then raise exception 'Project or budget allocation changed. Refresh the preview.' using errcode='40001'; end if;
      -- Approved import targets cannot silently consume a different legacy
      -- single allocation merely because it is the only available budget.
      if public.ec_timesheet_import_text(category) in ('general project management','fieldwork travel','gis mapping','qa review','desktop assessment','internal meeting','other')
        and public.ec_timesheet_import_text(category)<>public.ec_timesheet_import_text(target.allocation_name)
        and left(public.ec_timesheet_import_text(category),40)<>public.ec_timesheet_import_text(target.allocation_code) then
        raise exception 'Budget allocation no longer matches the mapped import category.' using errcode='40001';
      end if;
      if target.service_period_start is not null or target.service_period_end is not null then
        if target.service_period_start is null or target.service_period_end is null
          or work_day not between target.service_period_start and target.service_period_end then
          raise exception 'Work date falls outside the approved source period.' using errcode='40001';
        end if;
        if public.ec_timesheet_import_text(category)<>public.ec_timesheet_import_text(target.allocation_name)
          and left(public.ec_timesheet_import_text(category),40)<>public.ec_timesheet_import_text(target.allocation_code) then
          raise exception 'Monthly allocation no longer matches the category.' using errcode='40001';
        end if;
      elsif exists(select 1 from public.project_budget_sources s where s.project_id=v_project_id
        and s.approval_status='approved' and s.source_type in ('original','variation')
        and (s.service_period_start is not null or s.service_period_end is not null) limit 1) then
        raise exception 'Select the approved period-specific budget for this project.' using errcode='40001';
      end if;
    end if;
    if not exists(select 1 from public.project_charge_rates r where r.project_id=v_project_id
      and r.confirmed_by is not null and r.confirmed_at is not null limit 1) then
      raise exception 'Confirm the job-specific charge-out rates before importing.' using errcode='40001';
    end if;
    current_rate := public.ec_tracker_current_charge_rate(v_project_id,v_staff_id);
    if (metadata->>'import_expected_charge_rate')::numeric is distinct from current_rate
      or metadata->>'import_charge_role' is distinct from public.ec_tracker_charge_role(v_staff_id) then
      raise exception 'The job charge rate changed since review. Refresh the preview.' using errcode='40001';
    end if;
    select r.mileage_rate into current_mileage from public.project_charge_rates r where r.project_id=v_project_id;
    if coalesce(km,0)>0 and (current_mileage is null
      or jsonb_typeof(metadata->'import_expected_mileage_rate') is distinct from 'number'
      or (metadata->>'import_expected_mileage_rate')::numeric is distinct from current_mileage) then
      raise exception 'The job Mileage charge rate is missing or changed since review. Refresh the preview.' using errcode='40001';
    end if;
    -- Duplicate identity: same project, date, staff, normalized task/category
    -- and hours rounded to two decimals, regardless of notes, km or allocation.
    -- The entry table lock also makes earlier inserts in this batch visible here
    -- and serializes this check against other importers and ordinary DML.
    if exists(select 1 from public.project_tracker_entries e
      where e.project_id=v_project_id and e.staff_user_id=v_staff_id and e.work_date=work_day
        and round(e.hours,2)=amount
        and public.ec_timesheet_import_task_key(e.activity_category)=public.ec_timesheet_import_task_key(category)
      limit 1) then
      raise exception 'An identical entry already exists; this batch was not imported.' using errcode='23505';
    end if;
    perform set_config('ec.timesheet_import_context', jsonb_build_object('actor_id',p_actor_id,
      'batch_id',p_batch_id,'fingerprint',fingerprint,'project_id',v_project_id,'staff_id',v_staff_id)::text, true);
    insert into public.project_tracker_entries(project_id,budget_source_id,budget_allocation_id,staff_user_id,entered_by_admin_id,
      work_date,activity_category,activity_information,hours,status,notable_issues,custom_data)
    values(v_project_id,v_source_id,v_allocation_id,v_staff_id,p_actor_id,work_day,category,info,amount,'completed',null,
      metadata||jsonb_build_object('import_batch_id',p_batch_id)) returning id into entry_id;
    perform set_config('ec.timesheet_import_context', coalesce(prior_import_context,''), true);
    row_count:=row_count+1;
    total_hours:=total_hours+amount;
    total_km:=total_km+coalesce(km,0);
    total_charge:=total_charge+amount*current_rate;
    total_mileage_charge:=total_mileage_charge+coalesce(km,0)*coalesce(current_mileage,0);
    total_internal_cost:=total_internal_cost+amount*public.ec_tracker_internal_hourly_rate(v_staff_id)+coalesce(km,0)*0.90;
    if is_unassigned then
      unassigned_count:=unassigned_count+1;
      unassigned_hours:=unassigned_hours+amount;
      unassigned_charge:=unassigned_charge+amount*current_rate;
      unassigned_mileage_charge:=unassigned_mileage_charge+coalesce(km,0)*coalesce(current_mileage,0);
      unassigned_internal_cost:=unassigned_internal_cost+amount*public.ec_tracker_internal_hourly_rate(v_staff_id)+coalesce(km,0)*0.90;
    end if;
  end loop;

  -- NULL is NOT an allocation. Unassigned actuals are summed independently by
  -- the project API, exactly once, without mutating any funded allocation.
  for allocation in select distinct e.project_id,e.budget_allocation_id from public.project_tracker_entries e
    where e.custom_data->>'import_batch_id'=p_batch_id::text and e.budget_allocation_id is not null loop
    select coalesce(sum(e.hours),0),coalesce(sum(public.ec_tracker_entry_charge_total(e.project_id,e.staff_user_id,e.hours,e.custom_data)),0),
        coalesce(sum(public.ec_tracker_entry_internal_cost(e.staff_user_id,e.hours,e.custom_data)),0)
      into consumed,spent,internal_spent from public.project_tracker_entries e
      where e.budget_allocation_id=allocation.budget_allocation_id and e.project_id=allocation.project_id;
    update public.project_budget_allocations set hours_consumed=round(consumed,2),charge_out_spend=round(spent,2),
      internal_cost=round(internal_spent,2),updated_by=p_actor_id,updated_at=now()
      where id=allocation.budget_allocation_id and project_id=allocation.project_id;
    allocation_count:=allocation_count+1;
  end loop;
  for recipient in select e.staff_user_id,e.project_id,p.name,count(*) as entries,sum(e.hours) as hours,
      min(e.work_date) as first_day,max(e.work_date) as last_day,(array_agg(e.id order by e.created_at,e.id))[1] as first_entry_id
    from public.project_tracker_entries e join public.projects p on p.id=e.project_id
    where e.custom_data->>'import_batch_id'=p_batch_id::text group by e.staff_user_id,e.project_id,p.name loop
    insert into public.portal_events(recipient_id,event_type,severity,title,body,href,source_table,source_id)
    values(recipient.staff_user_id,'project_tracker_entry_on_behalf','information','Weekly timesheet imported: '||recipient.name,
      'An administrator imported '||recipient.entries::text||' entries totalling '||recipient.hours::text||' hours for '
      ||recipient.first_day::text||' to '||recipient.last_day::text||'.','/staff/project-tracker','project_tracker_entries',recipient.first_entry_id);
    notification_count:=notification_count+1;
  end loop;
  insert into public.admin_audit_log(actor_id,action,entity_type,entity_id,resource_key,after_data,reason)
    values(p_actor_id,'weekly_timesheets_imported','timesheet_import',p_batch_id,'admin.projects.tracker',
      jsonb_build_object('batchId',p_batch_id,'entries',row_count,'hours',total_hours,'km',total_km,'labourCharge',round(total_charge,2),'mileageCharge',round(total_mileage_charge,2),'totalCharge',round(total_charge+total_mileage_charge,2),'internalCost',round(total_internal_cost,2),
        'allocationsRecalculated',allocation_count,'unassignedCount',unassigned_count,'unassignedHours',unassigned_hours,'unassignedCharge',round(unassigned_charge+unassigned_mileage_charge,2),'unassignedLabourCharge',round(unassigned_charge,2),'unassignedMileageCharge',round(unassigned_mileage_charge,2),'unassignedInternalCost',round(unassigned_internal_cost,2)),
      'Reviewed weekly import; matching project, date, staff, category and hours blocked regardless of notes, kilometres or budget assignment; confirmed job rates snapshotted; explicit unassigned time remains project-level actuals.');
  return jsonb_build_object('success',true,'importedCount',row_count,'totalHours',total_hours,'totalKilometres',total_km,
    'labourCharge',round(total_charge,2),'mileageCharge',round(total_mileage_charge,2),'totalCharge',round(total_charge+total_mileage_charge,2),'internalCost',round(total_internal_cost,2),'batchId',p_batch_id,'allocationsRecalculated',allocation_count,'notificationsCreated',notification_count,
    'unassignedCount',unassigned_count,'unassignedHours',unassigned_hours,'unassignedCharge',round(unassigned_charge+unassigned_mileage_charge,2),'unassignedLabourCharge',round(unassigned_charge,2),'unassignedMileageCharge',round(unassigned_mileage_charge,2),'unassignedInternalCost',round(unassigned_internal_cost,2));
end;
$fn$;
revoke all on function public.ec_import_weekly_timesheets_reviewed(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ec_import_weekly_timesheets_reviewed(uuid,uuid,jsonb) to service_role;


notify pgrst,'reload schema';
commit;
