import assert from "node:assert/strict";
import { readFile, access as fileAccess } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");
const load = source => import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const { FORM_SCHEMAS } = await load(await read("lib/formSchemas.js"));
const { CARD_META } = await load(await read("lib/formCardMeta.js"));
const { buildWhsMasterCatalogue } = await load(await read("lib/whsMasterCatalogue.js"));
const expected = ["daily_risk_assessment", "psychosocial_self_risk_assessment", "journey_plan", "pre_mobilisation", "site_erp", "injury_incident", "office_risk_assessment", "job_safety_analysis", "first_aid_kit", "ecological_field_swms", "biological_hazard_register"];
const entries = buildWhsMasterCatalogue(FORM_SCHEMAS, CARD_META);
assert.deepEqual(entries.map(x => x.key).sort(), [...expected].sort());
assert.equal(entries.length, 11);
for (const entry of entries) {
  assert.equal(entry.label, FORM_SCHEMAS[entry.key].label);
  assert.equal(entry.cardCode, CARD_META[entry.key].code);
  assert.equal(entry.cardRevision, CARD_META[entry.key].rev);
  assert.equal(entry.printable, true, entry.key);
  assert(entry.sources.length > 0);
  for (const path of entry.sources) await fileAccess(new URL(path, root));
}
assert.match(entries.find(x => x.key === "biological_hazard_register").note, /DRAFT/);
assert.match(entries.find(x => x.key === "pre_mobilisation").note, /legacy reference/);
assert.match(entries.find(x => x.key === "job_safety_analysis").note, /separate reference/);
const future = buildWhsMasterCatalogue({ ...FORM_SCHEMAS, future_form: { kind: "whs", label: "Future", group: "Test" }, request_form: { kind: "request" } }, CARD_META);
assert.equal(future.find(x => x.key === "future_form").printable, false);
assert(!future.some(x => x.key === "request_form"));

let account = { user: { id: "fixture", email: "admin@example.test", user_metadata: {} }, isAdmin: true };
let denial = null, calls = [];
globalThis.__whsMasterFixture = {
  account: () => account,
  gate: async (_access, key) => { calls.push(key); return denial; },
  FORM_SCHEMAS, CARD_META, buildWhsMasterCatalogue,
};
let source = await read("app/api/admin/whs-master-catalogue/route.js");
source = source.replace(/import \{ requireSession, serverError \} from "[^"]+";/, "const requireSession = async () => globalThis.__whsMasterFixture.account(); const serverError = () => Response.json({error: 'server error'}, {status: 500});")
  .replace(/import \{ requirePortalResource \} from "[^"]+";/, "const requirePortalResource = globalThis.__whsMasterFixture.gate;")
  .replace(/import \{ FORM_SCHEMAS \} from "[^"]+";/, "const FORM_SCHEMAS = globalThis.__whsMasterFixture.FORM_SCHEMAS;")
  .replace(/import \{ CARD_META \} from "[^"]+";/, "const CARD_META = globalThis.__whsMasterFixture.CARD_META;")
  .replace(/import \{ buildWhsMasterCatalogue \} from "[^"]+";/, "const buildWhsMasterCatalogue = globalThis.__whsMasterFixture.buildWhsMasterCatalogue;");
const route = await load(source);
const request = () => new Request("https://fixture.invalid/api/admin/whs-master-catalogue");
async function checked(status) {
  const response = await route.GET(request());
  assert.equal(response.status, status);
  assert.match(response.headers.get("cache-control"), /no-store/);
  return response.json();
}
account = { error: Response.json({ error: "Invalid session" }, { status: 401 }) };
assert.equal((await checked(401)).templates, undefined);
account = { user: { id: "staff", user_metadata: {} }, isAdmin: false };
assert.equal((await checked(403)).templates, undefined);
assert.deepEqual(calls, []);
account = { user: { id: "admin", user_metadata: { staff_directory_active: false } }, isAdmin: true };
assert.equal((await checked(403)).templates, undefined);
account.user.user_metadata.staff_directory_active = "false";
assert.equal((await checked(403)).templates, undefined);
account.user.user_metadata = {};
account.user.banned_until = "2999-01-01T00:00:00Z";
assert.equal((await checked(403)).templates, undefined);
account.user.banned_until = null; account.user.deleted_at = "2026-01-01T00:00:00Z";
assert.equal((await checked(403)).templates, undefined);
account.user.deleted_at = null;
denial = Response.json({ error: "Hidden" }, { status: 403 });
assert.equal((await checked(403)).templates, undefined);
assert.deepEqual(calls, ["admin.whs"]);
denial = null;
assert.deepEqual((await checked(200)).templates, entries);
assert.equal(route.POST, undefined); assert.equal(route.PATCH, undefined); assert.equal(route.DELETE, undefined);
const domain = await read("components/AdminWhsGovernance.js");
assert.match(domain, /subdomain === "induction" \? <><AdminWhsMasterCatalogue \/><AdminStaffInduction onDirtyChange=\{setInductionDirty\} \/><\/>/);
const ui = await read("components/AdminWhsMasterCatalogue.js");
assert.match(ui, /<BlankWhsFormPrint formKey=\{template\.key\} \/>/);
assert.match(ui, /editing and publishing are not available/i);
assert.match(ui, /would not change the online form/i);
delete globalThis.__whsMasterFixture;
console.log("PASS: 11 real WHS form mappings, unknown forms fail closed, admin and resource authorization, disabled/deleted accounts, no-store responses, read-only methods, and correct admin tab integration.");
