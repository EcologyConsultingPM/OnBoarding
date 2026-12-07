import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { buildProjectMiniOverview } from "../../../../lib/projectTrackerMiniOverview";
import { loadCurrentTrackerRoleRates } from "../../../../lib/projectTrackerAllTimesheetTotals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const PAGE_SIZE = 1000;
const BATCH_SIZE = 500;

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

async function pages(query) {
  const rows = [];
  const seen = new Set();
  let expected = null;
  for (;;) {
    const { data, error, count } = await query().order("id", { ascending: true }).range(rows.length, rows.length + PAGE_SIZE - 1);
    if (error || !Array.isArray(data) || !Number.isSafeInteger(count) || count < 0 ||
        (expected !== null && count !== expected) || (!data.length && rows.length < count) || rows.length + data.length > count) return { data: [], available: false };
    expected = count;
    for (const row of data) {
      if (row.id == null || seen.has(row.id)) return { data: [], available: false };
      seen.add(row.id);
    }
    rows.push(...data);
    if (rows.length === count) return { data: rows, available: true };
  }
}

async function projectRows(admin, table, columns, ids, activeOnly = false) {
  const all = [];
  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const batch = ids.slice(start, start + BATCH_SIZE);
    const result = await pages(() => {
      let query = admin.from(table).select(columns, { count: "exact" }).in("project_id", batch);
      if (activeOnly) query = query.eq("is_active", true);
      return query;
    });
    if (!result.available) return { data: [], available: false };
    all.push(...result.data);
  }
  return { data: all, available: true };
}

export async function GET(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return privateResponse(access.error);
    if (access.isAdmin !== true) return json({ error: "Administrator access is required." }, 403);
    const portfolioView = new URL(request.url).searchParams.get("view") === "portfolio";
    const denied = await requirePortalResource(access, portfolioView ? "admin.projects.portfolio" : "admin.projects.tracker");
    if (denied) return privateResponse(denied);

    // Match the tracker portfolio: non-deleted active projects only.
    const projects = await pages(() => access.admin.from("projects")
      .select("id, name, client_name", { count: "exact" })
      .is("deleted_at", null).eq("status", "active"));
    if (!projects.available) return json({ error: "Could not load active projects." }, 503);
    const ids = projects.data.map((project) => project.id);
    const [activities, entries] = await Promise.all([
      projectRows(access.admin, "project_activities", "id, project_id, title, status, sort_order, created_at", ids, true),
      projectRows(access.admin, "project_tracker_entries", "id, project_id, staff_user_id, budget_source_id, budget_allocation_id, hours, custom_data", ids),
    ]);
    const rateProjectIds = entries.available ? entries.data
      .filter((entry) => Number(entry.hours) > 0 && entry.custom_data?.charge_rate_stamped !== true)
      .map((entry) => entry.project_id) : [];
    const ratesByProject = await loadCurrentTrackerRoleRates(access.admin, rateProjectIds);
    const overview = buildProjectMiniOverview({
      projects: projects.data, activities: activities.data, entries: entries.data, ratesByProject,
      availability: { activities: activities.available, entries: entries.available },
    });
    return json({ projects: overview });
  } catch (error) {
    return privateResponse(serverError(error));
  }
}
