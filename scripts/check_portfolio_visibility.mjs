import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";

const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const require = createRequire(import.meta.url);
const { PGlite } = require("@electric-sql/pglite");
const migration = await read("sql/2026-12-03-portfolio-visibility.sql");
const visibilitySource = await read("lib/portalVisibility.js");
const workbook = await read("components/OnboardingWorkbook.js");
const route = await read("app/api/admin/project-tracker/route.js");

// A miniature database retains an unrelated future key and existing overrides;
// the migration must be repeatable and must not loosen the allow-list.
const db = new PGlite();
try {
  await db.exec(`CREATE TABLE public.portal_visibility_overrides (
    user_id text NOT NULL, resource_key text NOT NULL, is_visible boolean NOT NULL,
    CONSTRAINT portal_visibility_overrides_resource_key_check CHECK (resource_key IN ('admin.projects','admin.projects.health','other.future.key'))
  ); INSERT INTO public.portal_visibility_overrides VALUES ('a','admin.projects',false), ('b','other.future.key',true);`);
  await db.exec(migration);
  await db.exec(migration);
  const before = await db.query("SELECT user_id, resource_key, is_visible FROM public.portal_visibility_overrides ORDER BY user_id LIMIT 10");
  assert.deepEqual(before.rows, [{ user_id: "a", resource_key: "admin.projects", is_visible: false }, { user_id: "b", resource_key: "other.future.key", is_visible: true }]);
  await db.query("INSERT INTO public.portal_visibility_overrides VALUES ($1,$2,$3)", ["c", "admin.projects.portfolio", false]);
  await assert.rejects(db.query("INSERT INTO public.portal_visibility_overrides VALUES ($1,$2,$3)", ["d", "not.allowed", true]));
} finally { await db.close(); }

const compiledVisibility = visibilitySource.replace('import { normaliseStaffEmail } from "./staffDirectory";', 'const normaliseStaffEmail = (s) => String(s || "").trim().toLowerCase();');
const visibility = await import(`data:text/javascript;base64,${Buffer.from(compiledVisibility).toString("base64")}`);
const key = "admin.projects.portfolio";
assert.equal(visibility.resourceDefinition(key).parent, "admin.projects");
assert.equal(visibility.resourceDefinition(key).portal, "admin");
assert.equal(visibility.resourceDefinition(key).defaultVisible, true);
const access = (rows = [], options = {}) => ({
  isAdmin: options.admin !== false,
  user: { id: "fixture", email: options.primary ? "aaron.dooley@ecologyconsulting.au" : "person@ecologyconsulting.au" },
  admin: { from() { return { select() { return { eq() { return { in: async () => ({ data: rows, error: null }) }; } }; } }; } },
});
assert.equal((await visibility.visibilityForUser(access(), [key]))[key], true, "The new tab defaults to visible for admins with parent access");
assert.equal((await visibility.visibilityForUser(access([{ resource_key: key, is_visible: false }]), [key]))[key], false, "Explicit user locks are respected");
assert.equal((await visibility.visibilityForUser(access([{ resource_key: "admin.projects", is_visible: false }, { resource_key: key, is_visible: true }]), [key]))[key], false, "The parent lock is inherited");
assert.equal((await visibility.visibilityForUser(access([{ resource_key: key, is_visible: false }], { primary: true }), [key]))[key], true, "Protected primary admins remain visible");
assert.equal(await visibility.canAccessPortalResource(access([], { admin: false }), key), false, "Staff cannot access the admin resource");
assert.match(workbook, /portfolioVisibility === "visible" && <button/, "The menu hides a disabled portfolio tab");
assert.match(workbook, /projectsSubview === "portfolio" && portfolioVisibility !== "visible"/, "Direct links do not bypass the visibility gate");

// Run the actual GET handler with mocked authentication and tracker loading.
const getCode = route.slice(route.indexOf("export async function GET"), route.indexOf("export async function POST")).replace("export async function GET", "async function GET") + "\nthis.GET = GET;";
async function run({ query = "?view=portfolio", deniedResources = [], unauthenticated = false } = {}) {
  const calls = [];
  const admin = { from(table) { calls.push(`from:${table}`); return { update() { return { eq() { return { eq() { return { is: async () => ({}) }; } }; } }; } }; } };
  const context = vm.createContext({ Response, URL, Date,
    requireAdmin: async () => unauthenticated ? { error: Response.json({ error: "Not authenticated" }, { status: 401 }) } : { access: { isAdmin: true, user: { id: "fixture" }, admin } },
    requirePortalResource: async (_access, resource) => { calls.push(resource); return deniedResources.includes(resource) ? Response.json({ error: "Not allowed" }, { status: 403 }) : null; },
    validId: () => true, jsonError: (error, status = 400) => Response.json({ error }, { status }),
    privatePortfolioResponse: (response) => { response.headers.set("Cache-Control", "private, no-store"); response.headers.append("Vary", "Authorization"); return response; },
    trackerData: async () => { calls.push("trackerData"); return { projects: [], financialReady: true }; },
    serverError: () => Response.json({ error: "error" }, { status: 500 }),
  });
  vm.runInContext(getCode, context);
  return { response: await context.GET(new Request(`https://example.test/api/admin/project-tracker${query}`)), calls };
}
let result = await run({ unauthenticated: true });
assert.equal(result.response.status, 401); assert.deepEqual(result.calls, []);
assert.match(result.response.headers.get("cache-control"), /private, no-store/);
result = await run({ deniedResources: [key] });
assert.equal(result.response.status, 403); assert.deepEqual(result.calls, [key]);
assert.match(result.response.headers.get("cache-control"), /private, no-store/);
result = await run();
assert.equal(result.response.status, 200); assert.deepEqual(result.calls, [key, "trackerData"]);
assert.match(result.response.headers.get("cache-control"), /private, no-store/);
assert.match(result.response.headers.get("vary"), /Authorization/);
const trackerKey = "admin.projects.tracker";
result = await run({ query: "", deniedResources: [trackerKey] });
assert.equal(result.response.status, 403); assert.deepEqual(result.calls, [trackerKey], "A tracker lock denies nonportfolio reads before loading data or writing events");
result = await run({ query: "" });
assert.equal(result.response.status, 200); assert.deepEqual(result.calls, [trackerKey, "trackerData", "from:portal_events"], "Nonportfolio reads require tracker permission and retain their event update");
result = await run({ deniedResources: [trackerKey] });
assert.equal(result.response.status, 200); assert.deepEqual(result.calls, [key, "trackerData"], "Portfolio reads require portfolio, not tracker, permission");
result = await run({ query: "", deniedResources: [key] });
assert.equal(result.response.status, 200); assert.deepEqual(result.calls, [trackerKey, "trackerData", "from:portal_events"], "Nonportfolio reads require tracker, not portfolio, permission");
console.log("Portfolio visibility PASS: additive/idempotent schema, inherited and per-user controls, admin access, distinct portfolio/tracker permissions, private portfolio API and tracker event behaviour.");
