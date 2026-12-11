import { readFile } from "node:fs/promises";
import path from "node:path";
import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const reply = (body, status) => Response.json(body, { status, headers });

export async function GET(request) {
  try {
    if (!/^Bearer\s+\S+$/i.test(request.headers.get("authorization") || "")) return reply({ error: "Not authenticated.", code: "QA_UNAUTHENTICATED" }, 401);
    if (![process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY].every(Boolean)) return reply({ error: "The existing Supabase server credentials are not configured in this preview.", code: "QA_CONFIG_REQUIRED" }, 503);
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (access.user.user_metadata?.staff_directory_active === false || !access.user.email.toLowerCase().endsWith("@ecologyconsulting.au")) return reply({ error: "Active internal staff access is required.", code: "QA_INACTIVE_ACTOR" }, 403);
    const audience = new URL(request.url).searchParams.get("audience");
    const scoped = audience === "staff" ? { ...access, isAdmin: false } : access;
    const resource = scoped.isAdmin ? "admin.projects.qa" : "staff.qa";
    const denied = await requirePortalResource(scoped, resource);
    if (denied) return denied;
    const file = await readFile(path.join(process.cwd(), "docs", "qa", "EC_Ecological_Project_QA_Procedure_Draft.docx"));
    return new Response(file, { headers: {
      ...headers,
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": 'attachment; filename="EC_Ecological_Project_QA_Procedure_Draft.docx"',
    } });
  } catch (error) { return serverError(error); }
}
