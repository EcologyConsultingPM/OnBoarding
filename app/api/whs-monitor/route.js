import { requireSession, serverError } from "../../../lib/serverAuth";
import { requirePortalResource } from "../../../lib/portalVisibility";
import { countWhsStatusGroups, firstAidHasActions, normaliseWhsForm, whsStatusGroup } from "../../../lib/whsMonitoringStatus.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin-only WHS monitoring rollup. Aggregates the real WHS records that exist
// today: saved field forms, controlled drafts, toolbox talks, incidents and
// First Aid checks. Forms use their real submission/review statuses; First Aid
// checks retain clear versus action-required outcomes without inventing review.
export async function GET(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Administrators only." }, { status: 403 });
    const denied = await requirePortalResource(access, "admin.whs_monitoring");
    if (denied) return denied;

    const recordLimit = 1000;
    const [draftResult, talkResult, incidentResult, formResult, firstAidResult, usersResult] = await Promise.all([
      access.admin.from("whs_drafts").select("id, title, document_type, status, created_by, review_date, updated_at", { count: "exact" }).order("updated_at", { ascending: false }).limit(recordLimit),
      access.admin.from("toolbox_talk_records").select("id, status, created_by, updated_at", { count: "exact" }).order("updated_at", { ascending: false }).limit(recordLimit),
      access.admin.from("incident_reports").select("id, status, created_by, incident_types, updated_at", { count: "exact" }).order("updated_at", { ascending: false }).limit(recordLimit),
      access.admin.from("whs_forms").select("id, form_type, title, status, created_by, created_at, updated_at", { count: "exact" }).order("created_at", { ascending: false }).limit(recordLimit),
      access.admin.from("first_aid_kit_checks").select("id, checked_by, checked_by_name, check_date, selected_kits, restock_register, created_at, updated_at", { count: "exact" }).order("created_at", { ascending: false }).limit(recordLimit),
      access.admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    ]);
    const sources = [["Controlled drafts", draftResult, recordLimit], ["Toolbox talks", talkResult, recordLimit], ["Incident reports", incidentResult, recordLimit], ["Submitted forms", formResult, recordLimit], ["First aid checks", firstAidResult, recordLimit]];
    const unavailableSources = sources.filter(([, result]) => result.error).map(([name]) => name);
    if (usersResult.error) unavailableSources.push("Team directory");
    if (unavailableSources.length) {
      return Response.json({ error: "Could not load all WHS monitoring records. Please retry.", unavailableSources }, { status: 503 });
    }
    const drafts = draftResult.data || [];
    const talks = talkResult.data || [];
    const incidents = incidentResult.data || [];
    const forms = formResult.data || [];
    const firstAidChecks = firstAidResult.data || [];
    const formCounts = countWhsStatusGroups(forms);
    const firstAidActionCount = firstAidChecks.filter(firstAidHasActions).length;
    const firstAidClearCount = firstAidChecks.length - firstAidActionCount;
    const usersData = usersResult.data;
    // Count metadata detects both our explicit caps and a lower server row cap.
    const partialSources = sources.filter(([, result, limit]) => result.count != null ? result.count > (result.data || []).length : (result.data || []).length >= limit).map(([name]) => name);
    if (usersData?.total != null ? usersData.total > (usersData.users || []).length : (usersData?.users || []).length >= 1000) partialSources.push("Team directory");

    const emailById = new Map((usersData?.users || []).map((u) => [u.id, u.email]));
    const nameFrom = (id) => emailById.get(id) || "Unknown";

    const countBy = (rows, field = "status") => {
      const out = { draft: 0, ready_for_review: 0, approved: 0 };
      for (const r of rows || []) out[r[field]] = (out[r[field]] || 0) + 1;
      return out;
    };

    const draftCounts = countBy(drafts);
    const talkCounts = countBy(talks);
    const incidentCounts = countBy(incidents);

    // Awaiting-review queue across all WHS record types.
    const awaiting = [
      ...drafts.filter((d) => d.status === "ready_for_review").map((d) => ({ id: d.id, kind: d.document_type === "psychosocial" ? "Psychosocial RA" : "SWMS draft", title: d.title, author: nameFrom(d.created_by), updated_at: d.updated_at, recordKind: "draft" })),
      ...incidents.filter((i) => i.status === "ready_for_review").map((i) => ({ id: i.id, kind: "Incident report", title: (i.incident_types || []).join(", ") || "Incident", author: nameFrom(i.created_by), updated_at: i.updated_at, recordKind: "incident" })),
      ...talks.filter((t) => t.status === "ready_for_review").map((t) => ({ id: t.id, kind: "Toolbox talk", title: "Toolbox talk", author: nameFrom(t.created_by), updated_at: t.updated_at })),
      ...forms.filter((form) => whsStatusGroup(form.status) === "in_review").map((form) => normaliseWhsForm(form, nameFrom(form.created_by))),
      ...firstAidChecks.filter(firstAidHasActions).map((check) => ({ id: check.id, kind: "First aid kit check", title: (check.selected_kits || []).some((kit) => kit?.outcome === "Failed — kit removed from service") ? "Kit removed from service" : `${(check.restock_register || []).length} restock / corrective action${(check.restock_register || []).length === 1 ? "" : "s"}`, author: check.checked_by_name || nameFrom(check.checked_by), updated_at: check.updated_at || check.created_at, recordKind: "first_aid" })),
    ].sort((a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0));

    // Per-person counts follow the same source statuses as the breakdown.
    // A clear First Aid check is not falsely counted as a reviewed/approved form.
    const people = new Map();
    const bump = (id, key, { inReview = false, reviewed = false } = {}) => {
      if (!id) return;
      if (!people.has(id)) people.set(id, { email: nameFrom(id), drafts: 0, talks: 0, incidents: 0, forms: 0, firstAid: 0, inReview: 0, reviewed: 0 });
      const p = people.get(id);
      p[key] += 1;
      if (inReview) p.inReview += 1;
      if (reviewed) p.reviewed += 1;
    };
    const legacyReviewCounts = (status) => ({ inReview: whsStatusGroup(status) === "in_review", reviewed: whsStatusGroup(status) === "reviewed" });
    for (const d of drafts) bump(d.created_by, "drafts", legacyReviewCounts(d.status));
    for (const t of talks) bump(t.created_by, "talks", legacyReviewCounts(t.status));
    for (const i of incidents) bump(i.created_by, "incidents", legacyReviewCounts(i.status));
    for (const form of forms) bump(form.created_by, "forms", legacyReviewCounts(form.status));
    for (const check of firstAidChecks) bump(check.checked_by, "firstAid", { inReview: firstAidHasActions(check) });

    return Response.json({
      summary: {
        totalDrafts: (drafts || []).length,
        totalTalks: (talks || []).length,
        totalIncidents: (incidents || []).length,
        totalFirstAid: firstAidChecks.length,
        totalForms: forms.length,
        totalFirstAidClear: firstAidClearCount,
        totalFirstAidActions: firstAidActionCount,
        totalReviewedForms: formCounts.reviewed,
        awaitingReview: awaiting.length,
      },
      byStatus: { drafts: draftCounts, talks: talkCounts, incidents: incidentCounts, forms: formCounts, firstAid: { draft: firstAidClearCount, in_review: firstAidActionCount, reviewed: 0 } },
      awaiting,
      people: Array.from(people.values()).sort((a, b) => (b.drafts + b.talks + b.incidents + b.forms + b.firstAid) - (a.drafts + a.talks + a.incidents + a.forms + a.firstAid)),
      firstAid: firstAidChecks.map((check) => ({ id: check.id, check_date: check.check_date, checked_by_name: check.checked_by_name || nameFrom(check.checked_by) })),
      firstAidUnavailable: Boolean(firstAidResult.error),
      partial: partialSources.length > 0,
      partialSources,
      recordLimit,
    });
  } catch (error) {
    return serverError(error);
  }
}
