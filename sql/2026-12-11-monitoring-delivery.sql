-- PREPARED / NOT APPLIED. Requires separate approval, isolated-schema acceptance
-- and deployed-schema parity. No schedules, retention, QA controls or roles change.
begin;

-- Only one OPEN alert per source; resolved history remains unrestricted.
-- If a deployment used a custom constraint name, review it before activation.
alter table public.regulatory_source_health_alerts
  drop constraint if exists regulatory_source_health_alerts_source_id_status_key;
create unique index if not exists regulatory_source_health_alerts_one_open
  on public.regulatory_source_health_alerts(source_id) where status = 'open';

-- Service-only durable identities. Receipts survive deliberate row deletion so
-- scheduled retries do not undo an administrator's deletion/dismissal decision.
create table if not exists public.monitoring_delivery_receipts (
  identity_key text primary key,
  destination text not null,
  entity_id uuid not null,
  created_at timestamptz not null default now()
);
alter table public.monitoring_delivery_receipts enable row level security;
revoke all on public.monitoring_delivery_receipts from public, anon, authenticated;
grant select, insert on public.monitoring_delivery_receipts to service_role;

create or replace function public.monitoring_deliver_events(p_events jsonb)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare item jsonb; identity text; existing_id uuid; delivered integer := 0; matches integer;
begin
  if p_events is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 1000 then raise exception 'MONITORING_EVENT_INPUT_INVALID'; end if;
  -- Consistent lock order prevents two recipient batches deadlocking.
  for item in select value from jsonb_array_elements(p_events) order by value->>'source_table', value->>'source_id', value->>'event_type', value->>'recipient_id' loop
    if not ((item->>'source_table' = 'regulatory_updates' and item->>'event_type' = 'regulatory_update')
      or (item->>'source_table' = 'bionet_watch_events' and item->>'event_type' = 'bionet_watch_change')
      or (item->>'source_table' = 'regulatory_source_health_alerts' and item->>'event_type' = 'regulatory_source_health'))
      or item->>'source_table' is null or item->>'event_type' is null or item->>'title' is null or item->>'recipient_id' is null or item->>'source_id' is null then raise exception 'MONITORING_EVENT_INPUT_INVALID'; end if;
    identity := concat_ws(':', 'event', item->>'source_table', item->>'source_id', item->>'event_type', item->>'recipient_id');
    perform pg_advisory_xact_lock(hashtextextended(identity, 0));
    if exists (select 1 from monitoring_delivery_receipts where identity_key = identity) then continue; end if;
    select count(*), (array_agg(id))[1] into matches, existing_id from portal_events
      where source_table = item->>'source_table' and source_id = (item->>'source_id')::uuid
        and event_type = item->>'event_type' and recipient_id = (item->>'recipient_id')::uuid;
    if matches > 1 then raise exception 'MONITORING_LEGACY_DUPLICATES'; end if;
    if existing_id is null then
      insert into portal_events(recipient_id, event_type, severity, title, body, href, source_table, source_id)
      values ((item->>'recipient_id')::uuid, item->>'event_type', item->>'severity', item->>'title', item->>'body', item->>'href', item->>'source_table', (item->>'source_id')::uuid) returning id into existing_id;
      delivered := delivered + 1;
    end if;
    insert into monitoring_delivery_receipts(identity_key, destination, entity_id) values(identity, 'portal_events', existing_id);
  end loop;
  return delivered;
end $$;

create or replace function public.monitoring_bionet_detection(p_watchlist_id uuid, p_source_url text, p_snapshot_hash text)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare identity text; existing_id uuid; matches integer;
begin
  if p_watchlist_id is null or p_snapshot_hash is null or p_snapshot_hash !~ '^[a-f0-9]{64}$' then raise exception 'MONITORING_DETECTION_INPUT_INVALID'; end if;
  identity := concat_ws(':', 'bionet', p_watchlist_id, p_snapshot_hash);
  perform pg_advisory_xact_lock(hashtextextended(identity, 0));
  select entity_id into existing_id from monitoring_delivery_receipts where identity_key = identity;
  if existing_id is not null then return existing_id; end if;
  select count(*), (array_agg(id))[1] into matches, existing_id from bionet_watch_events where watchlist_id = p_watchlist_id and snapshot_hash = p_snapshot_hash;
  if matches > 1 then raise exception 'MONITORING_LEGACY_DUPLICATES'; end if;
  if existing_id is null then
    insert into bionet_watch_events(watchlist_id, source_url, snapshot_hash, change_summary, assessment_status)
    values(p_watchlist_id, p_source_url, p_snapshot_hash, 'The selected official BioNet profile differs from its previous successful observation.', 'detected') returning id into existing_id;
  end if;
  insert into monitoring_delivery_receipts(identity_key, destination, entity_id) values(identity, 'bionet_watch_events', existing_id);
  return existing_id;
end $$;

create or replace function public.monitoring_legis_destination(p_brief_id uuid, p_destination text, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare item jsonb; identity text; existing_id uuid; matches integer; delivered integer := 0;
begin
  if p_brief_id is null or p_rows is null or p_destination is null or p_destination not in ('regulatory_updates', 'compliance_register_items') or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 100 then raise exception 'MONITORING_BRIDGE_INPUT_INVALID'; end if;
  for item in select value from jsonb_array_elements(p_rows) order by value->>'delivery_key' loop
    if item->>'delivery_key' is null then raise exception 'MONITORING_BRIDGE_INPUT_INVALID'; end if;
    identity := concat_ws(':', 'legis', p_brief_id, p_destination, item->>'delivery_key');
    perform pg_advisory_xact_lock(hashtextextended(identity, 0));
    if exists (select 1 from monitoring_delivery_receipts where identity_key = identity) then continue; end if;
    existing_id := null;
    if p_destination = 'regulatory_updates' then
      select count(*), (array_agg(id))[1] into matches, existing_id from regulatory_updates where source_id is null and fingerprint = item->>'fingerprint';
      if matches > 1 then raise exception 'MONITORING_LEGACY_DUPLICATES'; end if;
      if existing_id is null then
        insert into regulatory_updates(source_id, title, summary, source_url, fingerprint, affected_domains, severity, status)
        values(null, item->>'title', item->>'summary', item->>'source_url', item->>'fingerprint', array(select jsonb_array_elements_text(item->'affected_domains')), item->>'severity', 'new') returning id into existing_id;
        delivered := delivered + 1;
      end if;
    else
      select count(*), (array_agg(id))[1] into matches, existing_id from compliance_register_items where monday_brief_id = p_brief_id and development_title = item->>'development_title';
      if matches > 1 then raise exception 'MONITORING_LEGACY_DUPLICATES'; end if;
      if existing_id is null then
        insert into compliance_register_items(monday_brief_id, development_title, severity, jurisdiction, effective_date, legal_status, affected_templates_procedures, action_required, source_url)
        values(p_brief_id, item->>'development_title', item->>'severity', item->>'jurisdiction', nullif(item->>'effective_date', '')::date, item->>'legal_status', item->>'affected_templates_procedures', item->>'action_required', item->>'source_url') returning id into existing_id;
        delivered := delivered + 1;
      end if;
    end if;
    insert into monitoring_delivery_receipts(identity_key, destination, entity_id) values(identity, p_destination, existing_id);
  end loop;
  return delivered;
end $$;

revoke all on function public.monitoring_deliver_events(jsonb) from public, anon, authenticated;
revoke all on function public.monitoring_bionet_detection(uuid, text, text) from public, anon, authenticated;
revoke all on function public.monitoring_legis_destination(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.monitoring_deliver_events(jsonb) to service_role;
grant execute on function public.monitoring_bionet_detection(uuid, text, text) to service_role;
grant execute on function public.monitoring_legis_destination(uuid, text, jsonb) to service_role;
select pg_notify('pgrst', 'reload schema');
commit;
