import { requireSession } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { summarizeTrackerRoleCosts, TRACKER_INTERNAL_MILEAGE_RATE } from "../../../../lib/projectTrackerRoleCosts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const ENTRY_COLUMNS = "id, project_id, staff_user_id, budget_source_id, budget_allocation_id, hours, custom_data";
const SOURCE_COLUMNS = "id, project_id, source_type, approval_status";
const ALLOCATION_COLUMNS = "id, project_id, budget_source_id, status, hours_consumed, charge_out_spend";

function privateResponse(response) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  const vary = (headers.get("Vary") || "").split(",").map((value) => value.trim()).filter(Boolean);
  if (!vary.some((value) => value.toLowerCase() === "authorization")) vary.push("Authorization");
  headers.set("Vary", vary.join(", "));
  return new Response(response.body, { status: response.status, headers });
}

function json(body, status = 200) {
  return privateResponse(Response.json(body, { status }));
}

async function readProjectPages(admin, table, columns, projectId) {
  const rows = [], seen = new Set();
  let expected = null;
  for (;;) {
    const { data, error, count } = await admin.from(table).select(columns, { count: "exact" }).eq("project_id", projectId)
      .order("id", { ascending: true }).range(rows.length, rows.length + 999);
    if (error) throw new Error(`Unable to load ${table}: ${error.message}`);
    if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0 || (expected !== null && count !== expected) ||
      (!data.length && rows.length < count) || rows.length + data.length > count) throw new Error(`Incomplete ${table} read.`);
    expected = count;
    for (const row of data) {
      if (row.id == null || seen.has(row.id)) throw new Error(`Duplicate or missing ${table} paging key.`);
      seen.add(row.id);
    }
    rows.push(...data);
    if (rows.length === count) return rows;
  }
}

// A missing, ambiguous, unconfirmed or partially invalid card never supplies a
// guessed rate. Keep valid individual role rates; unpriced roles remain null.
async function readProjectRates(admin, projectId) {
  const base = "project_id, senior_ecologist_rate, ecologist_rate, project_manager_rate, confirmed_by, confirmed_at";
  const query = (columns) => admin.from("project_charge_rates").select(columns).eq("project_id", projectId).limit(2);
  let { data, error } = await query(`${base}, mileage_rate`);
  // Older schemas may not yet have the optional mileage column.
  if (error && /mileage_rate/i.test(String(error.message || "")) &&
    ["42703", "PGRST204"].includes(String(error.code || ""))) ({ data, error } = await query(base));
  if (error) {
    const code = String(error.code || ""), message = String(error.message || "").toLowerCase();
    if (["42P01", "42703", "PGRST205"].includes(code) || message.includes("does not exist") || message.includes("schema cache")) return new Map();
    throw new Error(`Unable to load project charge rates: ${error.message}`);
  }
  if (!data || data.length !== 1 || !data[0].confirmed_by || !data[0].confirmed_at) return new Map();
  const card = data[0], rates = new Map();
  const rate = (value, allowZero = false) => {
    const n = typeof value === "number" || typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
    return Number.isFinite(n) && n <= 1000000 && (allowZero ? n >= 0 : n > 0) ? n : null;
  };
  for (const [role, column] of [["Senior Ecologist", "senior_ecologist_rate"], ["Ecologist", "ecologist_rate"], ["Project Manager", "project_manager_rate"]]) {
    const value = rate(card[column]);
    if (value !== null) rates.set(role, value);
  }
  const mileage = rate(card.mileage_rate, true);
  if (mileage !== null) rates.set("Mileage", mileage);
  return new Map([[projectId, rates]]);
}

export async function GET(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return privateResponse(access.error);
    // Deny staff before visibility checks or any financial table reads.
    if (access.isAdmin !== true) return json({ error: "Administrator access is required." }, 403);
    const denied = await requirePortalResource(access, "admin.projects.tracker");
    if (denied) return privateResponse(denied);
    const { searchParams } = new URL(request.url);
    const projectId = String(searchParams.get("projectId") || "").trim();
    if (searchParams.getAll("projectId").length !== 1 || [...searchParams.keys()].some((key) => key !== "projectId") ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(projectId)) {
      return json({ error: "A valid project is required." }, 400);
    }
    const { data: project, error: projectError } = await access.admin.from("projects")
      .select("id, name").eq("id", projectId).is("deleted_at", null)
      .neq("status", "archived").limit(1).maybeSingle();
    if (projectError) throw new Error(projectError.message);
    if (!project) return json({ error: "Project not found." }, 404);
    const [entries, sources, allocations, ratesByProject] = await Promise.all([
      readProjectPages(access.admin, "project_tracker_entries", ENTRY_COLUMNS, project.id),
      readProjectPages(access.admin, "project_budget_sources", SOURCE_COLUMNS, project.id),
      readProjectPages(access.admin, "project_budget_allocations", ALLOCATION_COLUMNS, project.id),
      readProjectRates(access.admin, project.id),
    ]);
    // Confirmed internal mileage is 0.90/km. Current project mileage pricing
    // comes only from ratesByProject.get(project.id).get("Mileage").
    // No UI query overrides or company defaults.
    // Historical mileage spend uses trusted snapshots, never today's card.
    const overview = summarizeTrackerRoleCosts({
      projectId: project.id, entries, sources, allocations, ratesByProject,
      mileageInternalRate: TRACKER_INTERNAL_MILEAGE_RATE,
    });
    return json({ projectId: project.id, projectName: project.name, overview });
  } catch (error) {
    // Never return SQL, custom_data snapshots, rate cards or configuration in
    // failures. Success returns aggregate fields only, not raw staff entries.
    console.error("Project tracker role cost overview failed:", error);
    return json({ error: "The role cost overview could not be loaded. Please refresh or contact an administrator." }, 500);
  }
}
