import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { FORM_SCHEMAS } from "../../../../lib/formSchemas";
import { CARD_META } from "../../../../lib/formCardMeta";
import { buildWhsMasterCatalogue } from "../../../../lib/whsMasterCatalogue";

export const dynamic = "force-dynamic";

function privateResponse(response) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store, max-age=0");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export async function GET(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return privateResponse(access.error);
    // The portal's existing admin register and visibility policy are both
    // required; a client-side portal choice is never an authorization check.
    if (!access.isAdmin) return privateResponse(Response.json({ error: "Administrators only." }, { status: 403 }));
    const user = access.user;
    if (user.deleted_at || String(user.user_metadata?.staff_directory_active) === "false" ||
        (user.banned_until && Date.parse(user.banned_until) > Date.now())) {
      return privateResponse(Response.json({ error: "This account is not active." }, { status: 403 }));
    }
    const denied = await requirePortalResource(access, "admin.whs");
    if (denied) return privateResponse(denied);
    return privateResponse(Response.json({ templates: buildWhsMasterCatalogue(FORM_SCHEMAS, CARD_META) }));
  } catch (error) {
    return privateResponse(serverError(error));
  }
}
