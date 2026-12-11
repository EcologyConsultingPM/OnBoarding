import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

// Disposable PostgreSQL only: no live connection, JWT, password or source data.
const db = new PGlite();
const tables = ["projects", "project_activities", "project_deliverables", "project_allocations", "project_activity_assignees", "project_budget_sources", "project_tracker_entries", "project_charge_rates", "service_requests", "staff_capacity_profiles", "incident_reports", "regulatory_updates", "staff_certifications", "quote_drafts"];
const migration = fs.readFileSync(new URL("../sql/2026-12-11-ecado-reader-source-policies.sql", import.meta.url), "utf8");
let checks = 0;
const count = async (table) => Number((await db.query(`select count(*) as n from public.${table}`)).rows[0].n);
const asRole = async (role, work) => {
  await db.exec(`set role ${role}`);
  try { return await work(); } finally { await db.exec("reset role"); }
};
try {
  await db.exec("create role ecado_reader nologin nosuperuser nobypassrls; create role anon; create role authenticated;");
  for (const table of tables) {
    await db.exec(`create table public.${table}(id integer primary key, name text);
      insert into public.${table} values(1,'Owned'),(2,'Other'),(3,'Retained');
      alter table public.${table} enable row level security;
      grant select on public.${table} to ecado_reader, anon, authenticated;
      create policy staff_existing_select on public.${table} for select to authenticated using(id=1);`);
    assert.equal(await asRole("ecado_reader", () => count(table)), 0); checks++;
  }
  await db.exec("create table public.staff_induction_checklists(id integer); alter table public.staff_induction_checklists enable row level security;");
  await db.exec(migration);
  await db.exec(migration); // Re-running changes neither data nor other policies.
  for (const table of tables) {
    assert.equal(await asRole("ecado_reader", () => count(table)), 3); checks++;
    assert.equal(await asRole("authenticated", () => count(table)), 1); checks++;
    assert.equal(await asRole("anon", () => count(table)), 0); checks++;
    await asRole("ecado_reader", async () => {
      for (const statement of [`insert into public.${table} values(4,'No')`, `update public.${table} set name='No' where id=1`, `delete from public.${table} where id=1`, `truncate public.${table}`]) {
        await assert.rejects(db.exec(statement), /permission denied/); checks++;
      }
    });
    assert.equal(await count(table), 3); checks++;
    const policies = (await db.query("select policyname,cmd,roles::text as roles from pg_policies where schemaname='public' and tablename=$1 order by policyname", [table])).rows;
    assert.deepEqual(policies.find((policy) => policy.policyname === "ecado_reader_select"), { policyname: "ecado_reader_select", cmd: "SELECT", roles: "{ecado_reader}" }); checks++;
    assert.equal(policies.length, 2); checks++;
  }
  await asRole("ecado_reader", () => assert.rejects(db.query("select id from public.staff_induction_checklists"), /permission denied/)); checks++;
  const role = (await db.query("select rolcanlogin,rolsuper,rolbypassrls from pg_roles where rolname='ecado_reader'")).rows[0];
  assert.deepEqual(role, { rolcanlogin: false, rolsuper: false, rolbypassrls: false }); checks++;
  await db.exec("grant update on public.projects to ecado_reader");
  await assert.rejects(db.exec(migration), /must have no mutation privileges/); await db.exec("rollback"); checks++;
  await db.exec("revoke update on public.projects from ecado_reader; alter table public.projects disable row level security");
  await assert.rejects(db.exec(migration), /must retain RLS/); await db.exec("rollback"); checks++;
  console.log(`Ecado reader policies passed: ${checks} real PostgreSQL checks. False-zero regression, all14sources, unchanged staff/anon scope, denied writes, private induction exclusion, idempotency and fail-closed prerequisites. No live service called.`);
} finally { await db.close(); }
