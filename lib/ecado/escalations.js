/** Escalations remain open until a human records a closure; disappearance is not resolution. */
import { writerClient, assertWritable } from "./supabase-server";
import { RATING_WEIGHT } from "./types";
import { selectPages } from "./read";

const TABLE = "ecado_escalations";
export function shouldPersist(finding) { return finding.level >= 3; }

export async function persistEscalations(findings) {
  assertWritable(TABLE);
  const persistable = findings.filter(shouldPersist);
  if (!persistable.length) return { opened: 0, updated: 0, failures: [] };
  const supabase = writerClient();
  const fingerprints = persistable.map((finding) => finding.fingerprint);
  let existing;
  try {
    const read = await selectPages(() => supabase.from(TABLE).select("id, fingerprint, peak_rating, closed_at", { count: "exact" }).in("fingerprint", fingerprints));
    if (read.error) throw read.error;
    existing = read.data;
  } catch (error) {
    return { opened: 0, updated: 0, failures: [{ operation: "read", message: "Existing escalations could not be read; no escalation saves were attempted.", detail: error.message }] };
  }
  const byFingerprint = new Map(existing.map((row) => [row.fingerprint, row]));
  const now = new Date().toISOString();
  let opened = 0;
  let updated = 0;
  const failures = [];
  for (const finding of persistable) {
    const prior = byFingerprint.get(finding.fingerprint);
    const operation = prior && !prior.closed_at ? "update" : "insert";
    try {
      let saved;
      if (operation === "update") {
        const peak = RATING_WEIGHT[finding.rating] < RATING_WEIGHT[prior.peak_rating] ? finding.rating : prior.peak_rating;
        saved = await supabase.from(TABLE).update({ rating: finding.rating, level: finding.level, peak_rating: peak, last_seen_at: now,
          what_happened: finding.whatHappened, what_next: finding.whatNext, owner: finding.owner ?? null, detail: finding.detail ?? {} }).eq("id", prior.id).select("id");
      } else {
        saved = await supabase.from(TABLE).insert({ fingerprint: prior?.closed_at ? `${finding.fingerprint}:r${Date.parse(now)}` : finding.fingerprint,
          rule_id: finding.ruleId, source_type: finding.sourceType, source_id: finding.sourceId, source_ref: finding.sourceRef ?? null,
          level: finding.level, rating: finding.rating, peak_rating: finding.rating,
          title: prior?.closed_at ? `${finding.title} (recurrence)` : finding.title,
          what_happened: prior?.closed_at ? `${finding.whatHappened} This item was previously closed and has recurred.` : finding.whatHappened,
          why_it_matters: finding.whyItMatters, what_next: finding.whatNext, owner: finding.owner ?? null, detail: finding.detail ?? {} }).select("id");
      }
      if (saved.error) throw saved.error;
      if (!saved.data?.length) throw new Error("Save affected no escalation records.");
      if (operation === "insert") opened += 1;
      else updated += 1;
    } catch (error) { failures.push({ operation, fingerprint: finding.fingerprint, message: error.message || "Escalation was not saved." }); }
  }
  return { opened, updated, failures };
}

export async function openEscalations() {
  const read = await selectPages(() => writerClient().from(TABLE).select("*", { count: "exact" }).is("closed_at", null));
  if (read.error) throw new Error("The open escalation register could not be read.");
  return read.data.sort((left, right) => right.level - left.level || String(left.opened_at).localeCompare(String(right.opened_at)));
}

export async function staleOpenEscalations(currentFingerprints) {
  const current = new Set(currentFingerprints);
  return (await openEscalations()).filter((row) => !current.has(row.fingerprint) && !current.has(row.fingerprint.split(":r")[0]));
}

export async function closeEscalation(id, closedBy, reason) {
  if (!reason || reason.trim().length < 10) return { ok: false, error: "A closure reason of at least 10 characters is required." };
  assertWritable(TABLE);
  const { data, error } = await writerClient().from(TABLE).update({ closed_at: new Date().toISOString(), closed_by: closedBy, closure_reason: reason.trim() })
    .eq("id", id).is("closed_at", null).select("id");
  return error ? { ok: false, error: error.message } : !data?.length ? { ok: false, error: "No open escalation was closed. Refresh the register." } : { ok: true };
}
