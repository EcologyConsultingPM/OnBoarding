/** POST only: viewer guard -> SELECT-only snapshot -> factual review -> Ecado-only persistence. */
import { requireEcadoViewerApi, auditEcado } from "../../../../lib/ecado/access";
import { writerClient, assertWritable } from "../../../../lib/ecado/supabase-server";
import { loadThresholds } from "../../../../lib/ecado/thresholds";
import { collectSnapshot, sourcesRead } from "../../../../lib/ecado/collect";
import { classify, filterToProject, filterToCompliance, filterToCapacity } from "../../../../lib/ecado/classify";
import { resolveProject, scopeSnapshot } from "../../../../lib/ecado/scope";
import { persistEscalations, staleOpenEscalations } from "../../../../lib/ecado/escalations";
import { render } from "../../../../lib/ecado/render";
import { ECADO_SYSTEM_PROMPT, buildNarrationPrompt, validateNarration, NARRATION_FALLBACK } from "../../../../lib/ecado/prompt";
import { countByRating } from "../../../../lib/ecado/types";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";
const VALID_KINDS = ["daily", "weekly", "project", "capacity", "compliance", "program"];

function sourceSummary(snapshot) {
  return Object.values(snapshot.feeds).map((feed) => ({ feed: feed.feed, table: feed.table,
    rowCount: feed.rows?.length || 0, dataCurrentTo: feed.dataCurrentTo,
    state: feed.gap?.reason === "stale" ? "stale" : feed.gap ? "attention" : feed.rows?.length ? "current" : "no_records",
    detail: feed.gap?.detail || (feed.rows?.length ? "Read successfully; recorded update time is not freshness assurance." : "Read successfully; no records in this scope."),
    requiredFor: feed.gap?.requiredFor || [], partial: feed.partial === true }));
}

function privateJson(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
}

async function narrate(kind, findings, snapshot, subjectRef) {
  const model = process.env.ECADO_MODEL || "claude-sonnet-5";
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { text: null, model, error: "ANTHROPIC_API_KEY not configured." };
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: 1200, system: ECADO_SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildNarrationPrompt(kind, findings, snapshot, subjectRef) }] }),
    });
    if (!response.ok) return { text: null, model, error: `Narration service returned ${response.status}.` };
    const data = await response.json();
    const text = (data.content || []).filter((block) => block.type === "text").map((block) => block.text).join("\n").trim();
    const problems = validateNarration(text, findings);
    if (!text || problems.length) return { text: null, model, error: problems.length ? `Narration rejected: ${problems.join("; ")}` : "Narration returned no text." };
    return { text, model };
  } catch (error) { return { text: null, model, error: error.message }; }
}

export async function POST(request) {
  const guard = await requireEcadoViewerApi(request);
  if (!guard.ok) return guard.response;
  const { viewer } = guard;
  let body;
  try { body = await request.json(); } catch { return privateJson({ error: "Provide a valid JSON briefing request." }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return privateJson({ error: "Provide a briefing request object." }, 400);
  const kind = body.kind ?? "daily";
  if (!VALID_KINDS.includes(kind)) return privateJson({ error: "Choose one of the six on-request briefing commands." }, 400);
  if (kind === "project" && (typeof body.projectRef !== "string" || !body.projectRef.trim() || body.projectRef.length > 280)) return privateJson({ error: "An exact current project ID or full name is required for a project review." }, 400);
  const narrateRequested = body.narrate !== false;
  try {
    const writer = writerClient();
    const thresholds = await loadThresholds(writer);
    let snapshot = await collectSnapshot(writer, thresholds);
    const now = new Date();
    let findings = classify(snapshot, thresholds, now);
    let subjectRef = null;
    if (kind === "project") {
      const selection = resolveProject(snapshot, body.projectRef);
      if (!selection.project) return privateJson({ error: selection.error }, selection.status);
      subjectRef = selection.project.id;
      findings = filterToProject(findings, snapshot, subjectRef);
      snapshot = scopeSnapshot(snapshot, selection.project);
    } else if (kind === "compliance") findings = filterToCompliance(findings);
    else if (kind === "capacity") findings = filterToCapacity(findings);

    const persistenceWarnings = [];
    const { opened, updated, failures: escalationFailures = [] } = await persistEscalations(findings);
    if (escalationFailures.length) persistenceWarnings.push({ area: "escalations", message: `${escalationFailures.length} escalation operation(s) failed; the register may be incomplete.` });
    let stale = [];
    if (["daily", "weekly", "program"].includes(kind)) {
      try { stale = await staleOpenEscalations(findings.map((finding) => finding.fingerprint)); }
      catch { persistenceWarnings.push({ area: "escalation_register", message: "The open escalation register could not be read. Undetected open escalations are unknown, not clear." }); }
    }
    let markdown = render(kind, findings, snapshot, stale, subjectRef ?? null, now);
    let narrated = false;
    let model = null;
    let narrationNote = null;
    if (narrateRequested && process.env.ANTHROPIC_API_KEY && findings.length) {
      const narration = await narrate(kind, findings, snapshot, subjectRef);
      if (narration.text) { markdown = `${narration.text}\n\n---\n\n${markdown}`; narrated = true; model = narration.model; }
      else { markdown = `${NARRATION_FALLBACK}\n\n---\n\n${markdown}`; narrationNote = narration.error; }
    }
    const counts = countByRating(findings);
    const refreshedSources = sourceSummary(snapshot);
    let briefSaved = false;
    try {
      assertWritable("ecado_briefs");
      const saved = await writer.from("ecado_briefs").insert({ kind, subject_ref: subjectRef, generated_by: viewer.email,
        data_current_to: snapshot.dataCurrentTo, counts, findings, markdown, model, narrated }).select("id");
      if (saved.error) throw saved.error;
      if (!saved.data?.length) throw new Error("No brief record was saved.");
      briefSaved = true;
    } catch { persistenceWarnings.push({ area: "brief", message: "The generated brief was not saved. It is available in this response only; copy it before leaving." }); }
    const audit = await auditEcado(viewer.email, "brief.generate", { kind, subjectRef, counts, gaps: snapshot.gaps.length,
      sources: refreshedSources.map((source) => ({ feed: source.feed, state: source.state, rowCount: source.rowCount })),
      escalations: { opened, updated, failed: escalationFailures.length }, escalationFailures, narrationNote, briefSaved,
      persistenceWarnings, emailSent: false, emailReason: "on_request_only" }, sourcesRead(snapshot));
    if (!audit.saved) persistenceWarnings.push({ area: "audit", message: audit.warning });
    return privateJson({ kind, subjectRef, generatedAt: now.toISOString(), counts, findings, gaps: snapshot.gaps,
      dataCurrentTo: snapshot.dataCurrentTo, sources: refreshedSources, staleEscalations: stale,
      escalationFailures: escalationFailures.length ? escalationFailures : undefined,
      persistenceWarnings, briefSaved, auditSaved: audit.saved, markdown, narrated, model, narrationNote,
      emailSent: false, emailReason: "on_request_only" });
  } catch (error) {
    console.error("[ecado] brief generation failed", error);
    const audit = await auditEcado(viewer.email, "brief.error", { message: error.message });
    return privateJson({ error: "Brief generation failed. Operational source records were not modified.",
      auditSaved: audit.saved, persistenceWarnings: audit.saved ? [] : [{ area: "audit", message: audit.warning }] }, 500);
  }
}
