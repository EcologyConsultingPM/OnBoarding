import { requireSession } from "../../../../lib/serverAuth";
import { visibilityForUser } from "../../../../lib/portalVisibility";
import { StaffProjectOverviewError, parseStaffProjectOverviewQuery, staffProjectOverviewDirectory, loadStaffProjectOverview } from "../../../../lib/staffProjectOverviewServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Authorization" } });
}
function error(code, message, status) { return json({ error: message, code }, status); }

// This endpoint is a directory, never a capability grant. Even an administrator
// receives the same staff allowlist; existing member-scoped mutation APIs remain
// the authority for any subsequent action. There are deliberately no mutations.
export async function GET(request) {
  if (!/^Bearer [^\s]+$/.test(request.headers.get("authorization") || "")) return error("UNAUTHENTICATED", "Authentication is required.", 401);
  try {
    const access = await requireSession(request);
    if (access.error) return error("UNAUTHENTICATED", "A valid authenticated session is required.", 401);
    const now = new Date().toISOString();
    const directory = await staffProjectOverviewDirectory(access, now);
    const resources = await visibilityForUser(access, ["staff.projects", "staff.projects.activities", "staff.projects.tracker", "staff.qa"]);
    if (resources["staff.projects"] !== true) return error("RESOURCE_DENIED", "The staff projects area is not available to this account.", 403);
    const visibility = { activities: resources["staff.projects.activities"] === true, tracker: resources["staff.projects.tracker"] === true, qa: resources["staff.qa"] === true };
    const query = parseStaffProjectOverviewQuery(new URL(request.url).searchParams);
    return json(await loadStaffProjectOverview(access, query, visibility, directory, now));
  } catch (cause) {
    if (cause instanceof StaffProjectOverviewError) return error(cause.code, cause.message, cause.status);
    return error("PROJECT_OVERVIEW_UNAVAILABLE", "The project overview is temporarily unavailable.", 503);
  }
}
