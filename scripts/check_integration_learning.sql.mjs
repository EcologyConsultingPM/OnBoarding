import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

// Disposable, in-memory Postgres only. Never reads an environment connection URL.
const database = new PGlite();
const uuid = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const timestamp = "2026-01-01T00:00:00Z";
let checks = 0;
try {
  await database.exec(`create role service_role;
    create role anon; create role authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create table public.ld_nodes (id uuid primary key, parent_id uuid references public.ld_nodes(id) on delete cascade,
      superseded_by uuid references public.ld_nodes(id), approval_status text, locked boolean, archived_at timestamptz,
      updated_at timestamptz, title text);
    create table public.learning_assignments (id uuid primary key, node_id uuid references public.ld_nodes(id) on delete restrict,
      user_id uuid, submission_note text, competency_scope text, unique(node_id,user_id));
    create table public.ld_quiz_attempts (id uuid primary key, quiz_node_id uuid references public.ld_nodes(id) on delete cascade,
      answers jsonb);`);
  await database.exec(fs.readFileSync(fileURLToPath(new URL("../sql/2026-12-11-learning-safe-draft-delete.sql", import.meta.url)), "utf8"));
  const insert = async (n, status = "draft", locked = false, archived = null) => database.query("insert into ld_nodes(id,approval_status,locked,archived_at,updated_at,title) values($1,$2,$3,$4,$5,$6)", [uuid(n), status, locked, archived, timestamp, `Node ${n}`]);
  const remove = async (n, time = timestamp) => database.query("select public.learning_delete_unused_draft($1,$2) as deleted", [uuid(n), time]);
  for (const [n, status, locked, archived] of [[1, "approved", false, null], [2, "draft", true, null], [3, "draft", false, timestamp], [4, "draft", null, null], [5, "pending_review", false, null]]) {
    await insert(n, status, locked, archived); await assert.rejects(remove(n), /LEARNING_CONFLICT/); checks++;
  }
  await insert(10); await assert.rejects(remove(10, "2026-01-02T00:00:00Z"), /LEARNING_CONFLICT/); checks++;
  await insert(11); await insert(12, "approved"); await database.query("update ld_nodes set parent_id=$1 where id=$2", [uuid(11), uuid(12)]);
  await assert.rejects(remove(11), /LEARNING_REFERENCED/); assert.equal((await database.query("select id from ld_nodes where id=$1", [uuid(12)])).rows.length, 1); checks++;
  await insert(20); await database.query("insert into learning_assignments(id,node_id,user_id,submission_note,competency_scope) values($1,$2,$3,'Evidence','Scope')", [uuid(21), uuid(20), uuid(100)]);
  await assert.rejects(remove(20), /LEARNING_REFERENCED/); assert.equal((await database.query("select submission_note from learning_assignments where id=$1", [uuid(21)])).rows[0].submission_note, "Evidence"); checks++;
  await insert(30); await database.query("insert into ld_quiz_attempts(id,quiz_node_id,answers) values($1,$2,'{\"one\":\"A\"}')", [uuid(31), uuid(30)]);
  await assert.rejects(remove(30), /LEARNING_REFERENCED/); assert.equal((await database.query("select id from ld_quiz_attempts where id=$1", [uuid(31)])).rows.length, 1); checks++;
  await insert(40); await insert(41); await database.query("update ld_nodes set superseded_by=$1 where id=$2", [uuid(40), uuid(41)]);
  await assert.rejects(remove(40), /LEARNING_REFERENCED/); checks++;
  await insert(50); const result = await remove(50); assert.equal(result.rows[0].deleted.title, "Node 50"); assert.equal((await database.query("select id from ld_nodes where id=$1", [uuid(50)])).rows.length, 0); checks++;
  await database.exec("create role isolated_staff; set role isolated_staff;");
  await assert.rejects(remove(10), /permission denied/); await database.exec("reset role;"); checks++;
  await insert(60);
  for (const role of ["anon", "authenticated"]) {
    await database.exec(`set role ${role};`);
    await assert.rejects(remove(60), /permission denied/);
    await database.exec("reset role;");
    assert.equal((await database.query("select id from ld_nodes where id=$1", [uuid(60)])).rows.length, 1);
    const privilege = await database.query("select has_function_privilege($1, 'public.learning_delete_unused_draft(uuid,timestamptz)', 'EXECUTE') as allowed", [role]);
    assert.equal(privilege.rows[0].allowed, false); checks++;
  }
  assert.equal((await database.query("select has_function_privilege('service_role', 'public.learning_delete_unused_draft(uuid,timestamptz)', 'EXECUTE') as allowed")).rows[0].allowed, true); checks++;
  console.log(`Learning deletion SQL passed: ${checks} offline checks, including Supabase default function grants. No live service called by this test.`);
} finally { await database.close(); }
