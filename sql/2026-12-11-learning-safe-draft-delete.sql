-- PREPARED ONLY: tested with a disposable in-memory database; NOT APPLIED.
-- Requires authorised review of deployed ld_nodes and its foreign keys before activation.
-- No storage objects, descendant records, assignments or quiz attempts are deleted.
begin;
create or replace function public.learning_delete_unused_draft(p_node_id uuid, p_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  current_node public.ld_nodes%rowtype;
  reference record;
  referenced boolean;
begin
  select * into current_node from public.ld_nodes where id = p_node_id for update;
  if not found or current_node.approval_status is distinct from 'draft'
    or current_node.locked is distinct from false or current_node.archived_at is not null
    or current_node.updated_at is distinct from p_updated_at then
    raise exception 'LEARNING_CONFLICT: draft changed or is protected';
  end if;
  -- FOR UPDATE conflicts with concurrent FK key-share locks. Inspect every
  -- incoming FK, not just assignment references, so cascades cannot erase evidence.
  for reference in
    select ns.nspname as schema_name, rel.relname as table_name,
      attr.attname as column_name, target.attname as target_name,
      cardinality(con.conkey) as key_count
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    join pg_attribute attr on attr.attrelid = con.conrelid and attr.attnum = con.conkey[1]
    join pg_attribute target on target.attrelid = con.confrelid and target.attnum = con.confkey[1]
    where con.contype = 'f' and con.confrelid = 'public.ld_nodes'::regclass
  loop
    if reference.key_count <> 1 or reference.target_name <> 'id' then
      raise exception 'LEARNING_REFERENCED: unsupported reference requires manual review';
    end if;
    execute format('select exists(select 1 from %I.%I where %I = $1)',
      reference.schema_name, reference.table_name, reference.column_name)
      into referenced using p_node_id;
    if referenced then raise exception 'LEARNING_REFERENCED: draft has retained references or children'; end if;
  end loop;
  delete from public.ld_nodes where id = p_node_id;
  return to_jsonb(current_node);
end; $$;
revoke all on function public.learning_delete_unused_draft(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.learning_delete_unused_draft(uuid, timestamptz) to service_role;
commit;
