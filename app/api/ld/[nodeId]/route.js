import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { getModuleReadiness, normaliseModuleContent } from "../../../../lib/learningModule";
import { guardLearningWrite, hasLearningVersion, nextLearningTimestamp } from "../../../../lib/learningWorkflow";
import { resolveLearningFile } from "../../../../lib/learningFiles";
import { auditFeedback, recordAudit } from "../../../../lib/auditLog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COLUMNS = "id, parent_id, node_type, title, description, sort_order, visibility, approval_status, reviewed_by, reviewed_at, review_note, storage_path, file_name, file_kind, content_type, module_content, version_label, review_date, locked, archived_at, created_at, updated_at";

export async function GET(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    const staffAudience = new URL(request.url).searchParams.get("audience") === "staff" || !access.isAdmin;
    const denied = await requirePortalResource(access, staffAudience ? "staff.learning" : "admin.learning");
    if (denied) return denied;

    let query = access.admin.from("ld_nodes").select(COLUMNS).eq("id", params.nodeId).is("archived_at", null);
    if (staffAudience) query = query.eq("visibility", "staff").eq("approval_status", "approved");
    const { data, error } = await query.maybeSingle();
    if (error) return Response.json({ error: error.message }, { status: 400 });
    if (!data) return Response.json({ error: "Learning module not found." }, { status: 404 });
    return Response.json({ node: { ...data, module_content: normaliseModuleContent(data.module_content) } });
  } catch (error) {
    return serverError(error);
  }
}

export async function PATCH(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Administrators only." }, { status: 403 });
    const denied = await requirePortalResource(access, "admin.learning");
    if (denied) return denied;
    const body = await request.json();

    const { data: current, error: currentError } = await access.admin.from("ld_nodes")
      .select(COLUMNS).eq("id", params.nodeId).maybeSingle();
    if (currentError) return Response.json({ error: currentError.message }, { status: 400 });
    if (!current) return Response.json({ error: "Learning module not found." }, { status: 404 });

    if (current.archived_at || current.approval_status === "archived") return Response.json({ error: "Archived learning content is read-only." }, { status: 409 });
    if (!hasLearningVersion(body, current)) return Response.json({ error: "This learning content changed. Reload and review it before continuing; unsaved edits have not been saved." }, { status: 409 });
    const now = nextLearningTimestamp(current);
    const commit = async (values) => {
      const update = guardLearningWrite(access.admin.from("ld_nodes").update({ ...values, updated_at: now }).eq("id", current.id), current, "approval_status");
      const { data, error } = await update.select(COLUMNS).maybeSingle();
      if (error) return Response.json({ error: error.message }, { status: 400 });
      if (!data) return Response.json({ error: "This learning content changed or was locked/archived. Reload before continuing; unsaved edits have not been saved." }, { status: 409 });
      return Response.json({ node: data });
    };
    if (body.action && current.locked !== false) return Response.json({ error: "Locked learning content cannot change workflow state." }, { status: 409 });
    if (body.action === "submit_review") {
      if (current.approval_status !== "draft" || current.locked !== false) return Response.json({ error: "Only unlocked draft content can be submitted for review." }, { status: 409 });
      if (current.content_type === "learning_module") {
        const readiness = getModuleReadiness(current.module_content);
        if (!readiness.ready) return Response.json({ error: `Complete the module before review: ${readiness.missing.join(", ")}.` }, { status: 409 });
      }
      return await commit({ approval_status: "pending_review" });
    }
    if (body.action === "approve") {
      if (current.approval_status !== "pending_review") return Response.json({ error: "Submit this content for review before approving it." }, { status: 409 });
      if (current.content_type === "learning_module") {
        const readiness = getModuleReadiness(current.module_content);
        if (!readiness.ready) return Response.json({ error: `Complete the module before approval: ${readiness.missing.join(", ")}.` }, { status: 409 });
      }
      return await commit({ approval_status: "approved", reviewed_by: access.user.id, reviewed_at: now, review_note: String(body.review_note || "").trim() || null });
    }
    if (body.action === "archive") {
      return await commit({ approval_status: "archived", archived_at: now });
    }

    if (body.action) return Response.json({ error: "Choose a valid learning module action." }, { status: 400 });
    if (current.approval_status !== "draft" || current.locked !== false) {
      return Response.json({ error: "Only an explicitly unlocked draft can be edited. Keep the approved version and its assignment evidence unchanged; create a separate draft for revisions." }, { status: 409 });
    }
    const patch = {};
    if ("title" in body) patch.title = String(body.title || "").trim();
    if ("description" in body) patch.description = String(body.description || "").trim() || null;
    if ("visibility" in body) patch.visibility = body.visibility === "admin" ? "admin" : "staff";
    if (Number.isFinite(body.sort_order)) patch.sort_order = body.sort_order;
    if ("module_content" in body) {
      if (current.content_type !== "learning_module") return Response.json({ error: "Only structured learning modules can store module content." }, { status: 409 });
      patch.module_content = normaliseModuleContent(body.module_content);
    }
    if (!Object.keys(patch).length) return Response.json({ error: "Choose a learning module change." }, { status: 400 });
    if ("title" in patch && !patch.title) return Response.json({ error: "A title is required." }, { status: 400 });

    return await commit(patch);
  } catch (error) {
    return serverError(error);
  }
}

export async function DELETE(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Administrators only." }, { status: 403 });
    const denied = await requirePortalResource(access, "admin.learning");
    if (denied) return denied;
    const body = await request.json().catch(() => ({}));
    const { data: current, error: loadError } = await access.admin.from("ld_nodes").select(COLUMNS).eq("id", params.nodeId).maybeSingle();
    if (loadError) return Response.json({ error: loadError.message }, { status: 400 });
    if (!current) return Response.json({ error: "Learning item not found." }, { status: 404 });
    if (current.approval_status !== "draft" || current.locked !== false || current.archived_at) return Response.json({ error: "Only unused, unlocked and unarchived drafts can be permanently deleted. Archive retained content instead." }, { status: 409 });
    if (!hasLearningVersion(body, current)) return Response.json({ error: "This draft changed. Reload before deleting." }, { status: 409 });
    // Atomic locking/reference checks are prepared and tested offline, not applied.
    const { data, error } = await access.admin.rpc("learning_delete_unused_draft", { p_node_id: current.id, p_updated_at: current.updated_at ?? null });
    if (error) {
      if (["PGRST202", "42883"].includes(error.code)) return Response.json({ error: "Safe learning draft deletion is not activated. No record was deleted; archive retained content instead." }, { status: 503 });
      if (error.message?.includes("LEARNING_CONFLICT")) return Response.json({ error: "This draft changed or is protected. Reload before deleting." }, { status: 409 });
      if (error.message?.includes("LEARNING_REFERENCED")) return Response.json({ error: "This draft has child content or retained references and cannot be deleted." }, { status: 409 });
      return Response.json({ error: "The draft could not be deleted; retained records are unchanged." }, { status: 400 });
    }
    if (!data) return Response.json({ error: "No draft was deleted. Reload before continuing." }, { status: 409 });
    const auditOutcome = await recordAudit(access.admin, { actorId: access.user.id, action: "delete_unused_draft", entityType: "learning_node", entityId: current.id, resourceKey: "admin.learning", beforeData: data });
    return Response.json({ success: true, ...auditFeedback(auditOutcome) });
  } catch (error) {
    return serverError(error);
  }
}

// Resolve private objects only after the same staff visibility checks as GET.
export async function PUT(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    const staffAudience = new URL(request.url).searchParams.get("audience") === "staff" || !access.isAdmin;
    const denied = await requirePortalResource(access, staffAudience ? "staff.learning" : "admin.learning");
    if (denied) return denied;
    let query = access.admin.from("ld_nodes").select("id,node_type,content_type,storage_path,file_name,visibility,approval_status,archived_at")
      .eq("id", params.nodeId).eq("node_type", "item").is("archived_at", null);
    if (staffAudience) query = query.eq("visibility", "staff").eq("approval_status", "approved");
    const { data: node, error } = await query.maybeSingle();
    if (error) return Response.json({ error: "Could not check this learning file." }, { status: 400 });
    if (!node) return Response.json({ error: "Learning file not found or no longer available." }, { status: 404 });
    if (node.content_type === "learning_module") return Response.json({ error: "Open this structured learning module in the library." }, { status: 409 });
    const reference = resolveLearningFile(node.storage_path, { bucket: process.env.LD_STORAGE_BUCKET, supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL });
    if (reference.error) return Response.json({ error: reference.error }, { status: reference.status });
    const { data, error: signingError } = await access.admin.storage.from(reference.bucket).createSignedUrl(reference.path, 300, { download: node.file_name || true });
    if (signingError || !data?.signedUrl) return Response.json({ error: "The attached learning file could not be opened. It may be missing or unavailable; contact your administrator." }, { status: 404 });
    return Response.json({ signedUrl: data.signedUrl, expiresIn: 300 }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return serverError(error); }
}
