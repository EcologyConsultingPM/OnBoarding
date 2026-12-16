import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import * as model from "../lib/firstAidKitChecks.mjs";

const root = process.cwd();
const read = relative => fs.readFile(path.join(root, relative), "utf8");
const id = () => randomUUID();
const SIGNATURE = `data:image/png;base64,${"A".repeat(110)}`;
const CHECK_DATE = "2026-12-16";
const DUE = model.firstAidDueDate(CHECK_DATE);
const checkDate = "2026-12-16";
const requiredNumber = value => Number.parseInt(value, 10);

// Calendar and physical-inventory rules, not implementation-string assertions.
for (const value of [null, "", "  ", 0, "0", "00012", " 25 "]) {
  assert.equal(model.firstAidQuantity(value), value === null ? null : Number(String(value).trim() || 0));
}
for (const value of [undefined, {}, [], true, false, -1, "-1", "1.5", "1e2", "2 lots", "1000001", "12345678"]) {
  assert.equal(model.firstAidQuantity(value), null);
}
assert.equal(model.firstAidQuantity(25), 25);
assert.equal(model.firstAidQuantity("1000000"), 1000000);
assert.equal(model.firstAidDueDate(""), "");
assert.equal(model.firstAidDueDate("2026-02-30"), "");
assert.equal(model.firstAidDueDate("1000-01-01"), "1000-06-30");
for (const [date, due] of [
  ["2024-02-29", "2024-08-27"], ["2025-02-28", "2025-08-27"],
  ["2026-03-01", "2026-08-28"], ["2026-09-30", "2027-03-29"],
  ["2026-12-31", "2027-06-29"], ["2027-02-28", "2027-08-27"],
  ["2026-03-28", "2026-09-24"], ["2026-03-29", "2026-09-25"],
  ["2026-10-04", "2027-04-02"], ["2026-10-05", "2027-04-03"],
]) {
  assert.equal(model.firstAidDueDate(date), due);
  assert.equal(model.displayFirstAidDate(due), due.slice(8, 10) + "/" + due.slice(5, 7) + "/" + due.slice(0, 4));
}
for (const [expiry, expired] of [["11/2026", true], ["12/2026", false], ["01/2027", false], ["01/0000", false], ["12/9999", false], ["13/2026", false], ["00/2026", false], ["", false], ["12/26", false]]) {
  assert.equal(model.firstAidExpired(expiry, CHECK_DATE), expired);
}
assert.equal(model.firstAidExpired("11/2026", "2026-02-30"), false);

function kit(code = "A", outcome = "Pass — no action") {
  return {
    kit: code, outcome,
    items: model.FIRST_AID_INVENTORY[code].map(row => ({
      ref: row.ref, qty_in_kit: String(requiredNumber(row.required)),
      batch_no: "LOT-01", batch_not_applicable: false, expiry_date: "12/2030", ok: true,
    })),
  };
}
function summary(value) {
  value.items_need_replacing = model.firstAidKitNeedsReplacing(value, CHECK_DATE);
  value.defect_count = model.firstAidKitDefects(value, CHECK_DATE).length;
  value.not_used_since_last_check = false;
  return value;
}
const passing = summary(kit());
assert.deepEqual(model.firstAidKitDefects(passing, CHECK_DATE), []);
assert.equal(model.firstAidKitNeedsReplacing(passing, CHECK_DATE), false);
const shortage = summary(kit()); shortage.items[0].qty_in_kit = "";
const shortageDefects = model.firstAidKitDefects(shortage, CHECK_DATE);
assert.deepEqual(shortageDefects.map(row => [row.ref, row.qty, row.issues]), [["A1", 0, ["missing"]]]);
assert.equal(model.firstAidKitNeedsReplacing(shortage, CHECK_DATE), true);
const failed = summary(kit()); failed.items[1].ok = false;
assert.deepEqual(model.firstAidKitDefects(failed, CHECK_DATE).map(row => row.ref), ["A2"]);
const expired = summary(kit()); expired.items[2].expiry_date = "11/2026";
assert.deepEqual(model.firstAidKitDefects(expired, CHECK_DATE).map(row => row.ref), ["A3"]);
const combined = summary(kit()); Object.assign(combined.items[3], { qty_in_kit: "1", ok: false, expiry_date: "11/2026" });
assert.deepEqual(model.firstAidKitDefects(combined, CHECK_DATE)[0].issues, ["missing", "failed", "expired"]);
assert.equal(model.firstAidKitDefects(combined, CHECK_DATE).length, 1);
const removed = summary(kit("C", "Failed — kit removed from service"));
assert.deepEqual(model.firstAidKitDefects(removed, CHECK_DATE), []);
assert.equal(model.firstAidKitNeedsReplacing(removed, CHECK_DATE), true, "A kit removed from service must be red even when its contents passed.");
const unused = summary(kit()); unused.not_used_since_last_check = true;
assert.equal(model.firstAidKitDefects(unused, CHECK_DATE).length, 0, "Reporting no usage does not skip physical inspection.");
assert(model.firstAidKitClassLabel("C").includes("FastAid Compact Snake Bite Kit"));
assert.equal(model.FIRST_AID_INVENTORY.A.length, 54);
assert.equal(model.FIRST_AID_INVENTORY.B.length, 23);
assert.equal(model.FIRST_AID_INVENTORY.C.length, 5);
console.log("PASS  pure First Aid quantities, 180-day calendar, expiry, missing/condition/used variances and no-use flag");

function payload(code = "A", outcome = "Pass — no action") {
  return {
    inventory_revision: 2, check_date: CHECK_DATE, next_check_due: DUE,
    check_type: "Scheduled monthly check", checked_by_name: "Isolated Checker", checked_by_position: "Field Ecologist",
    selected_kits: [{ ...summary(kit(code, outcome)), kit_number: `${code}-001` }],
    restock_register: [], usage_notes: "", signature: SIGNATURE,
  };
}
function action(code = "A", ref = "A1") {
  return { kit: code, item_ref: ref, item: "Controlled replacement item", issue: "missing", action: "restocked_on_spot", qty_needed: "1", action_owner: "Isolated Owner", date_required: "2026-12-31" };
}
function clone(value) { return structuredClone(value); }
function database(role = "staff") {
  const tables = new Map([["first_aid_kit_checks", []], ["portal_events", []]]);
  const actor = id();
  let adminFlag = false;
  let session = true;
  let rpcAllowed = true;
  const access = () => session ? { user: { id: actor }, isAdmin: adminFlag, admin: client } : { error: Response.json({ error: "Not authenticated." }, { status: 401 }) };
  const permission = (_access, key) => {
    const allowed = adminFlag ? ["admin.whs", "admin.internal_registers", "admin.internal_registers.training"].includes(key) : key === "staff.forms";
    return allowed ? null : Response.json({ error: "Denied" }, { status: 403 });
  };
  class Query {
    constructor(table, write = null) { this.table = table; this.write = write; this.filters = []; this.orders = []; this.count = false; this.mode = null; }
    insert(row) { this.write = { action: "insert", row }; return this; }
    select(columns, options) { this.columns = columns; this.count = options?.count === "exact"; return this; }
    eq(key, value) { this.filters.push([key, value]); return this; }
    order(key, options) { this.orders.push([key, options]); return this; }
    limit(value) { this.bound = value; return this; }
    range(start, end) { this.rangeBounds = [start, end]; return this; }
    is(key, value) { this.filters.push([key, value]); return this; }
    maybeSingle() { this.mode = "maybeSingle"; return this; }
    single() { this.mode = "single"; return this; }
    then(resolve, reject) {
      return Promise.resolve().then(() => {
        let rows = tables.get(this.table);
        if (!rows) throw new Error("Unexpected isolated table: " + this.table);
        if (this.write) {
          if (this.write.action === "insert") {
            const inserted = Array.isArray(this.write.row) ? this.write.row : [this.write.row];
            const stored = inserted.map(row => ({ ...row, id: row.id || id(), created_at: "2026-12-16T01:00:00Z" }));
            rows.push(...stored);
            return { data: this.mode === "single" ? stored[0] : stored, error: null };
          }
        }
        let found = rows.filter(row => this.filters.every(([key, value]) => row[key] === value));
        const count = found.length;
        if (this.rangeBounds) found = found.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
        else if (this.bound) found = found.slice(0, this.bound);
        const projected = found.map(row => this.columns ? Object.fromEntries(this.columns.split(",").map(key => key.trim()).filter(Boolean).map(key => [key, row[key]])) : { ...row });
        if (this.mode) return { data: projected[0] || null, error: null };
        return { data: projected, count: this.count ? count : null, error: null };
      }).then(resolve, reject);
    }
  }
  adminFlag = role === "admin";
  const client = {
    from(table) { return new Query(table); },
    async rpc() { return { data: rpcAllowed, error: null }; },
    auth: { admin: { async listUsers() { return { data: { users: [] }, error: null }; } } },
  };
  return {
    actor, access, permission, tables, client, setSession(value) { session = value; }, setRpc(value) { rpcAllowed = value; },
    setRole(value) { adminFlag = value === "admin"; },
    insert(table, value) { const q = new Query(table, { action: "insert", row: value }); q.select("", {}); return q; },
  };
}
async function handlers() {
  const firstAidSource = (await read("app/api/first-aid-kit-checks/route.js")).replace(/import \{ FIRST_AID_INVENTORY[^\n]+/, "const { FIRST_AID_INVENTORY, firstAidDueDate, firstAidQuantity, firstAidKitDefects, firstAidKitNeedsReplacing } = globalThis.__fakModel;")
    .replace(/import \{ requireSession, serverError \} from "[^"]+";/, "const requireSession = (...args) => globalThis.__fakTest.access(...args); const serverError = globalThis.__fakServerError;")
    .replace(/import \{ requirePortalResource \} from "[^"]+";/, "const requirePortalResource = (...args) => globalThis.__fakTest.permission(...args);");
  const registerSource = (await read("app/api/internal-registers/route.js"))
    .replace(/import \{ requireSession \} from "[^"]+";/, "const requireSession = (...args) => globalThis.__fakTest.access(...args);")
    .replace(/import \{ requirePortalResource \} from "[^"]+";/, "const requirePortalResource = (...args) => globalThis.__fakTest.permission(...args);")
    .replace(/import \{ isEcologyStaffEmail, staffDirectoryRecord \} from "[^"]+";/, "const isEcologyStaffEmail = () => false; const staffDirectoryRecord = () => ({ id: null, name: '' });")
    .replace(/import \{ REGISTER_UUID, normaliseRegisterStaff, normaliseTrainingRecord, normaliseRegisterText \} from "[^"]+";/, "const REGISTER_UUID = /^[0-9a-f-]{36}$/i; const normaliseRegisterStaff = () => ({ errors: { test: true }, value: {} }); const normaliseTrainingRecord = normaliseRegisterStaff; const normaliseRegisterText = () => null;");
  globalThis.__fakModel = model;
  globalThis.__fakServerError = (error) => { if (process.env.FAK_TEST_DEBUG) console.error(error); return Response.json({ error: "The server could not complete that request." }, { status: 500 }); };
  const firstAid = await import("data:text/javascript," + encodeURIComponent(firstAidSource));
  const register = await import("data:text/javascript," + encodeURIComponent(registerSource));
  return { firstAid, register };
}
const api = await handlers();
const request = (url = "https://isolated.test/api/first-aid-kit-checks", body, options = {}) => new Request(url || "https://isolated.test/api/first-aid-kit-checks", {
  method: "POST", headers: { Authorization: "Bearer isolated-test-session", "Content-Type": "application/json", "Idempotency-Key": id(), ...options.headers },
  body: JSON.stringify(body),
  ...options,
});
let db = database();
globalThis.__fakTest = db;
let response;
db.setSession(false);
response = await api.firstAid.GET(request("https://isolated.test/api/first-aid-kit-checks", undefined, { method: "GET", headers: { Authorization: "" } }));
assert.equal(response.status, 401);
db.setSession(true);
response = await api.firstAid.GET(request("https://isolated.test/api/first-aid-kit-checks", undefined, { method: "GET" }));
assert.equal(response.status, 200);
assert.deepEqual((await response.json()).checks, []);
const good = payload();
response = await api.firstAid.POST(request("", good));
assert.equal(response.status, 201);
const firstRecord = (await response.json()).check;
assert.equal(firstRecord.inventory_revision, 2);
assert.equal(firstRecord.selected_kits[0].items[0].qty_in_kit, "25");
assert.equal(db.tables.get("first_aid_kit_checks").length, 1);
assert.equal((await api.firstAid.POST(request("", {})).then(r => r.status)), 400);
for (const body of [null, [], "text"]) {
  response = await api.firstAid.POST(request("", body)); assert.equal(response.status, 400);
}
// Checker identity is always taken from the authenticated session, never body.
db = database(); globalThis.__fakTest = db;
const body = payload();
const staffKey = id();
response = await api.firstAid.POST(request("", { ...body, checked_by: id(), idempotency_key: id() }, { headers: { "Idempotency-Key": staffKey } }));
assert.equal(response.status, 400, "Unknown fields must not be silently ignored.");
response = await api.firstAid.POST(request("", body, { headers: { "Idempotency-Key": staffKey } }));
assert.equal(response.status, 201);
const retry = await api.firstAid.POST(request("", body, { headers: { "Idempotency-Key": staffKey } }));
assert.equal(retry.status, 200); assert.equal((await retry.json()).idempotent, true);
assert.equal(db.tables.get("first_aid_kit_checks").length, 1);
assert.equal(db.tables.get("first_aid_kit_checks")[0].checked_by, db.actor);
db.setRole("admin");
response = await api.firstAid.POST(request("", payload("B"))); assert.equal(response.status, 201);
db.setRole("staff");
const history = await (await api.firstAid.GET(request("https://isolated.test/api/first-aid-kit-checks?scope=mine", undefined, { method: "GET" }))).json();
assert.equal(history.checks.length, 2);
assert(history.checks.every(row => row.checked_by === db.actor));
// Exercise every required resource through the real route's permission adapter.
const allowedPermission = db.permission;
globalThis.__fakTest.permission = () => Response.json({ error: "Denied" }, { status: 403 });
assert.equal((await api.firstAid.POST(request("", body))).status, 403);
globalThis.__fakTest.permission = allowedPermission;
response = await api.firstAid.POST(request("", body, { headers: { "Idempotency-Key": "bad" } })); assert.equal(response.status, 400);
response = await api.firstAid.POST(request("", body, { headers: { "Content-Length": "524289" } })); assert.equal(response.status, 413);

const badPayloads = [
  ["wrong due date", () => { const value = payload(); value.next_check_due = "2027-06-15"; return value; }],
  ["invalid calendar date", () => ({ ...payload(), check_date: "2026-02-30" })],
  ["unsupported revision", () => ({ ...payload(), inventory_revision: 3 })],
  ["false red summary", () => { const value = payload(); value.selected_kits[0].items[0].qty_in_kit = ""; value.selected_kits[0].items_need_replacing = false; return value; }],
  ["false defect count", () => { const value = payload(); value.selected_kits[0].defect_count = 1; return value; }],
  ["missing condition tick", () => { const value = payload(); value.selected_kits[0].items[0].ok = false; return value; }],
  ["shortage without action", () => { const value = payload(); value.selected_kits[0] = summary(kit()); value.selected_kits[0].items[0].qty_in_kit = ""; return value; }],
  ["fractional quantity", () => { const value = payload(); value.selected_kits[0].items[0].qty_in_kit = "1.5"; return value; }],
  ["negative quantity", () => { const value = payload(); value.selected_kits[0].items[0].qty_in_kit = "-1"; return value; }],
  ["batch conflicting with N/A", () => { const value = payload(); value.selected_kits[0].items[0].batch_not_applicable = true; return value; }],
  ["use flag on B", () => { const value = payload("B"); value.selected_kits[0].not_used_since_last_check = true; return value; }],
  ["unknown inventory ref", () => { const value = payload(); value.selected_kits[0].items[0].ref = "FAKE"; return value; }],
  ["missing inventory row", () => { const value = payload(); value.selected_kits[0].items.pop(); return value; }],
  ["duplicate kit", () => { const value = payload(); value.selected_kits.push(clone(value.selected_kits[0])); return value; }],
  ["null item", () => { const value = payload(); value.selected_kits[0].items[0] = null; return value; }],
  ["unknown item field", () => { const value = payload(); value.selected_kits[0].items[0].stock_level = 100; return value; }],
  ["unknown kit", () => { const value = payload(); value.selected_kits[0].kit = "D"; return value; }],
  ["null action", () => { const value = payload(); value.restock_register = [null]; return value; }],
  ["action for full good stock", () => { const value = payload(); value.restock_register = [action()]; return value; }],
  ["zero replacement quantity", () => { const value = payload(); value.selected_kits[0].items[0].qty_in_kit = ""; value.restock_register = [{ ...action(), qty_needed: "0" }]; return value; }],
  ["missing action owner", () => { const value = payload(); value.selected_kits[0].items[0].ok = false; value.restock_register = [{ ...action(), action_owner: "" }]; return value; }],
  ["invalid action date", () => { const value = payload(); value.selected_kits[0].items[0].ok = false; value.restock_register = [{ ...action(), date_required: "2026-02-30" }]; return value; }],
  ["duplicate action", () => { const value = payload(); value.selected_kits[0].items[0].ok = false; value.restock_register = [action(), action()]; return value; }],
  ["failed kit without removal action", () => payload("A", "Failed — kit removed from service")],
];
for (const [label, make] of badPayloads) {
  const before = db.tables.get("first_aid_kit_checks").length;
  response = await api.firstAid.POST(request("", make()));
  assert.equal(response.status, 400, label);
  assert.equal(db.tables.get("first_aid_kit_checks").length, before, `${label} must not persist`);
}
const blank = payload(); blank.selected_kits[0].items[0].qty_in_kit = ""; blank.selected_kits[0].items[0].batch_not_applicable = true; blank.selected_kits[0].items[0].batch_no = "";
blank.selected_kits[0] = summary(blank.selected_kits[0]); blank.restock_register = [{ ...action(), issue: "used" }];
response = await api.firstAid.POST(request("", blank)); assert.equal(response.status, 201);
const savedBlank = (await response.json()).check;
assert.equal(savedBlank.selected_kits[0].items[0].qty_in_kit, "0");
assert.equal(savedBlank.selected_kits[0].items[0].batch_not_applicable, true);
assert.equal(savedBlank.restock_register[0].issue, "used");
const failedKit = payload("C", "Failed — kit removed from service");
failedKit.selected_kits[0].not_used_since_last_check = false;
failedKit.restock_register = [{ ...action("C", "KIT"), action: "removed_from_service", issue: "failed", qty_needed: "1" }];
response = await api.firstAid.POST(request("", failedKit)); assert.equal(response.status, 201);
assert.equal((await response.json()).check.selected_kits[0].items_need_replacing, true);
const legacy = {
  check_date: CHECK_DATE, next_check_due: "2027-06-15", check_type: "Scheduled monthly check",
  checked_by_name: "Legacy Checker", checked_by_position: "Ecologist",
  selected_kits: [{ kit: "A", kit_number: "A-01", outcome: "Pass — no action", items: model.FIRST_AID_INVENTORY.A.map(row => ({ ref: row.ref, qty_in_kit: String(requiredNumber(row.required)), batch_no: "", expiry_date: "", ok: true })) }],
  restock_register: [], usage_notes: "", signature: SIGNATURE,
};
response = await api.firstAid.POST(request("", legacy)); assert.equal(response.status, 201, "Revision 1 must accept an empty expiry as before.");
assert.equal((await response.json()).check.inventory_revision, 1);
console.log("PASS  real First Aid API: resource gates, canonical quantities/batches, computed red/green summaries, defects-only actions, session identity, retries and legacy records");

// The admin register reads the derived view, never a writable manual kit list.
db = database("admin"); globalThis.__fakTest = db;
globalThis.__fakTest.permission = db.permission;
const adminPermission = db.permission;
const registerRequest = (query = "") => new Request("https://isolated.test/api/internal-registers?entity=fak_checks" + query);
const viewRow = { id: "check:A", check_id: id(), kit_class: "A", checked_by: db.actor, checked_by_name: "Isolated Checker", check_date: CHECK_DATE, next_check_due: DUE, kit_number: "A-001", items_need_replacing: true, defect_count: 2, not_used_since_last_check: false, inventory_revision: 2, created_at: "2026-12-16T01:00:00Z", signature: "PRIVATE" };
db.tables.set("first_aid_kit_check_register", [{ ...viewRow, id: "red", kit_class: "A" }, { ...viewRow, id: "green", kit_class: "B", items_need_replacing: false, defect_count: 0 }, { ...viewRow, id: "red-c", kit_class: "C" }]);
for (const query of ["&needsReplacing=yes", "&needsReplacing=no", "&needsReplacing=all"]) {
  const res = await api.register.GET(registerRequest(query)); assert.equal(res.status, 200);
  const result = await res.json();
  assert(result.rows.every(row => query === "&needsReplacing=all" || row.items_need_replacing === (query.endsWith("yes"))));
  assert(!JSON.stringify(result).includes("PRIVATE"));
}
let result = await (await api.register.GET(registerRequest("&limit=1&offset=1&needsReplacing=yes"))).json();
assert.equal(result.rows.length, 1); assert.equal(result.total, 2); assert.equal(result.hasMore, false);
for (const query of ["&limit=101", "&limit=0", "&offset=-1", "&offset=1000001", "&includeArchived=true", "&staff_id=bad", "&needsReplacing=maybe", "&category=PRIVATE"]) {
  assert.equal((await api.register.GET(registerRequest(query))).status, 400, query);
}
db.setRole("staff"); assert.equal((await api.register.GET(registerRequest())).status, 403);
db.setRole("admin"); globalThis.__fakTest.permission = (_access, key) => key === "admin.internal_registers" ? null : Response.json({ error: "Denied" }, { status: 403 });
assert.equal((await api.register.GET(registerRequest())).status, 403);
globalThis.__fakTest.permission = adminPermission;
db.setRole("admin");
globalThis.__fakTest.permission = db.permission;
const writes = await api.register.POST(new Request("https://isolated.test/api/internal-registers", { method: "POST", body: JSON.stringify({ entity: "fak_checks", action: "create", values: {}, mutation_key: id() }) }));
assert.equal(writes.status, 400, "The signed check register is read-only in the admin UI.");
console.log("PASS  real Admin register API: internal-register/WHS gates, read-only projection, red/green filters, bounded pagination and no signature disclosure");

// Real SQL engine, isolated database. No production connection or data seeding.
const require = createRequire(import.meta.url);
const { PGlite } = require("@electric-sql/pglite");
const sql = new PGlite();
await sql.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key);
  create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.uid', true), '')::uuid
  $$;
  create or replace function public.is_admin() returns boolean language sql stable security definer
  set search_path = '' as $$ select auth.uid() = '${db.actor}'::uuid $$;
  create or replace function public.set_updated_at() returns trigger language plpgsql as $$
    begin new.updated_at = now(); return new; end;
  $$;
`);
const base = await read("sql/2026-09-16-first-aid-kit-checks.sql");
const forward = await read("sql/2026-12-16-first-aid-kit-check-register.sql");
await sql.exec(base);
await sql.exec("grant select,insert,update,delete on public.first_aid_kit_checks to authenticated; grant all on public.first_aid_kit_checks to service_role; grant usage on schema public,auth to anon,authenticated,service_role; grant execute on function auth.uid() to authenticated,service_role; grant execute on function public.is_admin() to authenticated,service_role;");
await sql.exec(forward); await sql.exec(forward); // Forward migration is safely repeatable.
const scalar = async (query, params = []) => (await sql.query(query, params)).rows[0];
assert.equal((await scalar("select count(*)::int n from first_aid_kit_checks limit 1")).n, 0);
assert.equal((await scalar("select count(*)::int n from first_aid_kit_check_register limit 1")).n, 0);
assert.equal((await scalar("select column_default from information_schema.columns where table_schema='public' and table_name='first_aid_kit_checks' and column_name='inventory_revision' limit 1")).column_default, "1");
assert.deepEqual((await scalar("select reloptions from pg_class where oid='public.first_aid_kit_check_register'::regclass limit 1")).reloptions, ["security_invoker=true"]);
const staffId = id(); const adminId = db.actor;
const insertCheck = (value, owner = staffId, key = id(), date = CHECK_DATE, due = DUE, revision = 2, contents = value.selected_kits, actions = value.restock_register) => sql.query(`insert into public.first_aid_kit_checks
  (checked_by,check_date,next_check_due,check_type,checked_by_name,checked_by_position,selected_kits,restock_register,usage_notes,signature,idempotency_key,inventory_revision)
  values ($1,$2,$3,'Scheduled monthly check','Isolated Checker','Ecologist',$4::jsonb,$5::jsonb,null,$6,$7,$8)`,
  [owner, date, due, JSON.stringify(contents), JSON.stringify(actions), SIGNATURE, key, revision]);
await sql.query(`insert into auth.users(id) values($1),($2)`, [staffId, adminId]);
// This legacy row has no new revision fields at all. It is synthetic, isolated.
await insertCheck({ selected_kits: [{ kit: "A", kit_number: "LEGACY-GREEN", outcome: "Pass — no action" }, { kit: "B", kit_number: "LEGACY-RED", outcome: "Pass — no action" }], restock_register: [{ kit: "B", item_ref: "B1", issue: "missing", action: "restock_ordered" }] }, staffId, "legacy-isolated-001", CHECK_DATE, "2027-06-15", 1);
assert.equal((await scalar("select inventory_revision from first_aid_kit_checks where idempotency_key='legacy-isolated-001' limit 1")).inventory_revision, 1);
await insertCheck(payload()); // Green
blank.selected_kits[0].kit_number = "A-SHORTAGE";
await insertCheck(blank); // Red: blank quantity and used shortage
await insertCheck(failedKit); // Red: removal even with good stock
const otherCheck = payload("B"); otherCheck.selected_kits[0].kit_number = "OTHER-OWNER-B";
await insertCheck(otherCheck, adminId);
const projection = await sql.query(`select kit_class,kit_number,items_need_replacing,defect_count,not_used_since_last_check from public.first_aid_kit_check_register order by created_at,id limit 100`);
assert.equal(projection.rows.length, 6, "One row for each physically checked kit, never one row per staff submission.");
assert.equal(projection.rows.filter(row => row.items_need_replacing).length, 3);
assert.equal(projection.rows.filter(row => !row.items_need_replacing).length, 3);
assert.equal(projection.rows.find(row => row.kit_number === "LEGACY-GREEN").items_need_replacing, false);
assert.equal(projection.rows.find(row => row.kit_number === "LEGACY-RED").items_need_replacing, true);
assert.equal(projection.rows.find(row => row.kit_class === "C").items_need_replacing, true);
assert.equal(projection.rows.find(row => row.kit_class === "C").defect_count, 0);
assert.equal(projection.rows.find(row => row.kit_number === "A-SHORTAGE").defect_count, 1);
assert.equal(projection.rows.find(row => row.kit_number === "A-SHORTAGE").items_need_replacing, true);
const columns = await sql.query("select column_name from information_schema.columns where table_schema='public' and table_name='first_aid_kit_check_register' limit 100");
const allowed = new Set(["id", "check_id", "kit_class", "checked_by", "checked_by_name", "check_date", "next_check_due", "kit_number", "items_need_replacing", "defect_count", "not_used_since_last_check", "inventory_revision", "created_at"]);
assert(columns.rows.every(row => allowed.has(row.column_name)));
for (const revision of [0, 3]) await assert.rejects(insertCheck(payload(), staffId, id(), CHECK_DATE, DUE, revision), /inventory_revision_check/);
await assert.rejects(insertCheck(payload(), staffId, id(), CHECK_DATE, DUE, null), /inventory_revision.*not-null/);
await assert.rejects(insertCheck(payload(), staffId, id(), CHECK_DATE, "2027-06-15"), /revision_due_check/);
await assert.rejects(insertCheck(payload(), staffId, "legacy-isolated-001", CHECK_DATE, DUE, 1), /duplicate key/);
assert.equal((await scalar("select relrowsecurity from pg_class where oid='public.first_aid_kit_checks'::regclass limit 1")).relrowsecurity, true);
assert.equal((await scalar("select relkind from pg_class where oid='public.first_aid_kit_check_register'::regclass limit 1")).relkind, "v");
await sql.exec(`set role authenticated; select set_config('request.uid', '${staffId}', false);`);
const own = await scalar("select count(*)::int n from first_aid_kit_checks limit 1");

assert.equal(own.n, 4, "Authenticated staff may read only their own four checks.");
await assert.rejects(sql.query("select count(*)::int n from first_aid_kit_check_register limit 1"), /permission denied/);
await sql.query("select set_config('request.uid', $1, false) limit 1", [adminId]);
assert.equal((await scalar("select count(*)::int n from first_aid_kit_checks limit 1")).n, 5, "An administrator can read every source check under the existing policy.");
await assert.rejects(sql.query("select count(*)::int n from public.first_aid_kit_check_register limit 1"), /permission denied/);
await sql.exec(`set role anon;`); await assert.rejects(sql.query("select * from public.first_aid_kit_check_register limit 1"), /permission denied/);
await sql.exec(`reset role; set role service_role;`);
assert.equal((await scalar("select count(*)::int n from first_aid_kit_check_register limit 1")).n, 6);
await assert.rejects(sql.query("insert into public.first_aid_kit_check_register(kit_class) values('A')"), /cannot insert into view|permission denied/);
assert.equal((await scalar("select has_table_privilege('service_role', 'public.first_aid_kit_check_register', 'INSERT') allowed limit 1")).allowed, false);
await sql.exec("reset role");
const legacyRLS = await scalar("select count(*)::int n from first_aid_kit_checks limit 1");
assert.equal(legacyRLS.n, 5);
await sql.close(); delete globalThis.__fakTest; delete globalThis.__fakServerError;
console.log("PASS  PGlite First Aid SQL: repeatable migration, revision constraints, exact180 due, one derived row per kit, legacy/new red/green, A-only unused, source RLS and service-only security-invoker view");
console.log("First Aid kit register regressions passed. No live database or production records were used.");
