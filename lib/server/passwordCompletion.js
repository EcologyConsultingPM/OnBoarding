// Server-only authentication helper. The migration below is PREPARED, NOT APPLIED.
// Keep this SQL with its handler contract so offline tests exercise the exact
// backend operation required at release. Do not execute it from application code.
// Supabase Auth writes user_updated_password only within a successful user
// password-update transaction; admin password issuance does not emit that action.
export const PASSWORD_COMPLETION_MIGRATION_SQL = String.raw`
begin;

create schema if not exists portal_auth_private;
revoke all on schema portal_auth_private from public, anon, authenticated;

create table if not exists portal_auth_private.password_completion_evidence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  password_fingerprint text not null,
  password_change_verified boolean not null default false
);
alter table portal_auth_private.password_completion_evidence enable row level security;
revoke all on portal_auth_private.password_completion_evidence from public, anon, authenticated;
revoke insert, update, delete on auth.audit_log_entries from public, anon, authenticated;

create or replace function portal_auth_private.invalidate_password_completion()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if TG_OP = 'INSERT' then
    insert into portal_auth_private.password_completion_evidence
      (user_id, password_fingerprint, password_change_verified)
    values (NEW.id, pg_catalog.md5(coalesce(NEW.encrypted_password, '')), false)
    on conflict (user_id) do update set
      password_fingerprint = excluded.password_fingerprint,
      password_change_verified = false;
  elsif NEW.encrypted_password is distinct from OLD.encrypted_password
    or (coalesce(NEW.raw_app_meta_data->>'must_change_password', 'false') <> 'false'
      and coalesce(OLD.raw_app_meta_data->>'must_change_password', 'false') = 'false') then
    -- Includes re-issuance while the flag is already true. Never carry evidence
    -- across a different password, regardless of whether Auth audit is enabled.
    insert into portal_auth_private.password_completion_evidence
      (user_id, password_fingerprint, password_change_verified)
    values (NEW.id, pg_catalog.md5(coalesce(NEW.encrypted_password, '')), false)
    on conflict (user_id) do update set
      password_fingerprint = excluded.password_fingerprint,
      password_change_verified = false;
  end if;
  return NEW;
end;
$$;

create or replace function portal_auth_private.record_password_completion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  account_id uuid;
  current_password text;
begin
  -- Only Auth owns this table. Ordinary users must never receive insert/update
  -- permissions on auth.audit_log_entries or the private evidence table.
  if NEW.payload->>'action' is distinct from 'user_updated_password'
    or coalesce(NEW.payload->>'actor_id', '') !~
      '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    or NEW.payload->'traits'->>'user_id' is not null then
    return NEW;
  end if;
  account_id := (NEW.payload->>'actor_id')::uuid;
  -- The Auth password write already holds this user lock. Taking it here also
  -- serialises evidence with later administrator resets and completion retries.
  select u.encrypted_password into current_password
  from auth.users u where u.id = account_id for update;
  if not found or coalesce(current_password, '') = '' then return NEW; end if;

  insert into portal_auth_private.password_completion_evidence
    (user_id, password_fingerprint, password_change_verified)
  values (account_id, pg_catalog.md5(current_password), true)
  on conflict (user_id) do update set
    password_fingerprint = excluded.password_fingerprint,
    password_change_verified = true;
  return NEW;
end;
$$;

-- No historical password or flag is changed. Existing accounts begin without
-- proof: historical audit entries are deliberately NOT replayed/backfilled.
insert into portal_auth_private.password_completion_evidence
  (user_id, password_fingerprint, password_change_verified)
select id, pg_catalog.md5(coalesce(encrypted_password, '')), false from auth.users
on conflict (user_id) do nothing;

drop trigger if exists portal_password_completion_invalidate on auth.users;
create trigger portal_password_completion_invalidate
  after insert or update of encrypted_password, raw_app_meta_data on auth.users
  for each row execute function portal_auth_private.invalidate_password_completion();

drop trigger if exists portal_password_completion_record on auth.audit_log_entries;
create trigger portal_password_completion_record
  after insert on auth.audit_log_entries
  for each row execute function portal_auth_private.record_password_completion();

create or replace function public.portal_complete_password_change(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  account_metadata jsonb;
  current_password text;
  evidence portal_auth_private.password_completion_evidence%rowtype;
begin
  -- Service-role only; p_user_id is supplied by the verified bearer-token route,
  -- never by the request body. The row lock makes verification + clearing atomic.
  select u.raw_app_meta_data, u.encrypted_password into account_metadata, current_password
  from auth.users u where u.id = p_user_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'INVALID_SESSION'); end if;
  if coalesce(account_metadata->>'must_change_password', 'false') = 'false' then
    -- Older ordinary/recovery accounts may have no flag at all. Canonicalise
    -- only that non-mandatory state so the client's explicit false check works.
    if account_metadata->'must_change_password' is distinct from 'false'::jsonb then
      update auth.users set
        raw_app_meta_data = coalesce(account_metadata, '{}'::jsonb)
          || jsonb_build_object('must_change_password', false),
        updated_at = now()
      where id = p_user_id;
    end if;
    return jsonb_build_object('ok', true, 'alreadyComplete', true);
  end if;

  select e.* into evidence from portal_auth_private.password_completion_evidence e
  where e.user_id = p_user_id for update;
  if not found or not evidence.password_change_verified
    or coalesce(current_password, '') = ''
    or evidence.password_fingerprint <> pg_catalog.md5(current_password) then
    return jsonb_build_object('ok', false, 'code', 'PASSWORD_CHANGE_NOT_VERIFIED');
  end if;

  update auth.users set
    raw_app_meta_data = coalesce(account_metadata, '{}'::jsonb)
      || jsonb_build_object('must_change_password', false),
    updated_at = now()
  where id = p_user_id;
  return jsonb_build_object('ok', true, 'alreadyComplete', false);
end;
$$;

revoke all on function portal_auth_private.invalidate_password_completion() from public, anon, authenticated;
revoke all on function portal_auth_private.record_password_completion() from public, anon, authenticated;
revoke all on function public.portal_complete_password_change(uuid) from public, anon, authenticated;
grant execute on function public.portal_complete_password_change(uuid) to service_role;

commit;
`;

export async function completeVerifiedPasswordChange(admin, userId) {
  const { data, error } = await admin.rpc("portal_complete_password_change", { p_user_id: userId });
  if (error) {
    const unavailable = ["PGRST202", "42883", "42501", "42P01"].includes(error.code);
    return {
      status: unavailable ? 503 : 500,
      body: {
        ok: false,
        code: unavailable ? "PASSWORD_COMPLETION_SCHEMA_REQUIRED" : "PASSWORD_COMPLETION_FAILED",
        error: unavailable
          ? "Account completion is not available yet. Your saved password has not been changed again. Please contact an administrator."
          : "Could not complete your account. Retry completion without changing your password again.",
      },
    };
  }
  if (data?.ok === true) return { status: 200, body: { ok: true, alreadyComplete: data.alreadyComplete === true } };
  if (data?.code === "PASSWORD_CHANGE_NOT_VERIFIED") {
    return { status: 403, body: { ok: false, code: data.code, error: "A successful password change could not be verified. Set your new password before continuing." } };
  }
  if (data?.code === "INVALID_SESSION") {
    return { status: 401, body: { ok: false, code: data.code, error: "Invalid session." } };
  }
  // Unexpected/malformed RPC responses must not be interpreted as completion.
  return { status: 500, body: { ok: false, code: "PASSWORD_COMPLETION_FAILED", error: "Could not confirm account completion. Retry completion." } };
}
