import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { buildProjectMiniOverview } from "../../../../lib/projectTrackerMiniOverview";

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
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await query().order("id", { ascending: true }).range(offset, offset + PAGE_SIZE - 1);
    if (result.error || !Array.isArray(result.data)) return { data: [], available: false };
    rows.push(...result.data);
    if (result.data.length < PAGE_SIZE) return { data: rows, available: true };
  }
}

async function projectRows(admin, table, columns, ids, activeOnly = false) {
  const all = [];
  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const batch = ids.slice(start, start + BATCH_SIZE);
    const result = await pages(() => {
      let query = admin.from(table).select(columns).in("project_id", batch);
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
    const denied = await requirePortalResource(access, "admin.projects.tracker");
    if (denied) return privateResponse(denied);

    // Match the tracker portfolio: non-deleted active projects only.
    const projects = await pages(() => access.admin.from("projects")
      .select("id, name, client_name, default_hourly_rate")
      .is("deleted_at", null).eq("status", "active"));
    if (!projects.available) return json({ error: "Could not load active projects." }, 503);
    const ids = projects.data.map((project) => project.id);
    const [activities, sources, allocations, entries, staffAllocations] = await Promise.all([
      projectRows(access.admin, "project_activities", "id, project_id, title, status, sort_order, created_at", ids, true),
      projectRows(access.admin, "project_budget_sources", "id, project_id, source_type, approval_status", ids),
      projectRows(access.admin, "project_budget_allocations", "id, project_id, budget_source_id, status, charge_out_spend", ids),
      projectRows(access.admin, "project_tracker_entries", "id, project_id, staff_user_id, budget_source_id, budget_allocation_id, hours, custom_data", ids),
      projectRows(access.admin, "project_allocations", "id, project_id, staff_user_id, hourly_rate", ids),
    ]);
    const overview = buildProjectMiniOverview({
      projects: projects.data, activities: activities.data, sources: sources.data,
      allocations: allocations.data, entries: entries.data, staffAllocations: staffAllocations.data,
      availability: { activities: activities.available, sources: sources.available, allocations: allocations.available, entries: entries.available, staffAllocations: staffAllocations.available },
    });
    return json({ projects: overview });
  } catch (error) {
    return privateResponse(serverError(error));
  }
}
