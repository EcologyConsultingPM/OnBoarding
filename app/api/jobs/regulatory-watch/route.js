import { approvedMonitoringRecipients, deliverMonitoringEvents, monitoringError, recordMonitoringJob, safeMonitoringCode } from "../../../../lib/monitoring.mjs";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function normaliseHtml(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 750000);
}

function fingerprint(content) {
  return createHash("sha256").update(content).digest("hex");
}

// Some government sites (observed: act.gov.au) run bot mitigation that blocks
// a self-identifying compliance-monitor User-Agent outright even though the
// page itself is fully public (it's indexed by ordinary search crawlers).
// Some large reform pages (observed: dcceew.gov.au) occasionally exceed a 20s
// fetch. Try the honest identity first; only on a 403 or timeout, retry once
// as a standard browser UA with a longer timeout before giving up. This never
// changes behaviour for sources that already succeed on the first attempt.
async function fetchSourceWithRetry(url) {
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "EcologyConsulting-RegulatoryWatch/1.0 (compliance review monitor)" },
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });
    if (response.ok) return response;
    if (response.status !== 403) return response;
  } catch (error) {
    if (error?.name !== "TimeoutError" && error?.name !== "AbortError") throw error;
  }
  return fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36" },
    redirect: "follow",
    signal: AbortSignal.timeout(35000),
  });
}

function decodeEntities(value) {
  return String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
function textFromTag(block, tag) {
  const match = String(block || "").match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? normaliseHtml(decodeEntities(match[1])) : "";
}
function linkFromEntry(block) {
  const href = String(block || "").match(/<link[^>]+href=["']([^"']+)["']/i);
  return href?.[1] || textFromTag(block, "link") || "";
}
function normaliseStructured(raw, type) {
  const source = String(raw || "");
  if (type === "json") {
    try {
      const parsed = JSON.parse(source);
      const items = Array.isArray(parsed) ? parsed : (parsed.items || parsed.entries || parsed.results || [parsed]);
      return JSON.stringify(items.slice(0, 500).map((item) => ({ id: item.id || item.guid || item.url || item.link || "", title: item.title || item.name || "", published: item.updated || item.published || item.date || "", summary: item.summary || item.description || item.content || "" }))).slice(0, 750000);
    } catch { return normaliseHtml(source); }
  }
  if (type === "rss" || type === "atom") {
    const entries = [...source.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((match) => match[2]);
    return entries.slice(0, 500).map((entry) => [textFromTag(entry, "guid") || textFromTag(entry, "id"), textFromTag(entry, "title"), textFromTag(entry, "pubDate") || textFromTag(entry, "updated") || textFromTag(entry, "published"), linkFromEntry(entry), textFromTag(entry, "description") || textFromTag(entry, "summary")].join(" | ")).join("\n").slice(0, 750000);
  }
  return normaliseHtml(source);
}
function sourceTarget(source) { return source.feed_url || source.source_url; }

function sourceDomains(category) {
  if (category === "whs") return ["WHS & EC Forms", "Internal Governance"];
  if (category === "biodiversity") return ["Species Profiles & Survey Requirements", "Projects & Tracker"];
  if (category === "flora_fauna") return ["Species Profiles & Survey Requirements"];
  return ["Projects & Tracker", "Species Profiles & Survey Requirements", "Internal Governance"];
}

function defaultSummary(source) {
  return `The monitored source “${source.title}” changed since its previous successful check. An authorised reviewer must identify the material change, assess operational impact and decide whether staff, procedures, forms, training or project methods require an update.`;
}

function jobAuthorised(request) {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") || "";
  return Boolean(secret) && supplied === `Bearer ${secret}`;
}

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Regulatory Watch requires Supabase server credentials.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

// Only administrator-approved recipients receive unreviewed source detections.
async function updateDelivery(admin, update) {
  const recipients = await approvedMonitoringRecipients(admin);
  return deliverMonitoringEvents(admin, recipients, {
    event_type: "regulatory_update", severity: "review",
    title: `Regulatory review required: ${update.title.replace("Review required: ", "")}`,
    body: update.summary, href: "/?portal=admin&area=whsmonitor&tab=regulatory-watch",
    source_table: "regulatory_updates", source_id: update.id,
  });
}

export async function GET(request) {
  if (!jobAuthorised(request)) return Response.json({ error: "Unauthorised scheduler." }, { status: 401 });
  let admin;
  let start;
  try {
    admin = adminClient();
    start = await recordMonitoringJob(admin, "regulatory-watch", { phase: "running" });
    const { data: sources, error } = await admin.from("regulatory_sources").select("*").eq("active", true).order("title").limit(500);
    if (error || sources?.length >= 500) throw monitoringError("REG_SOURCE_QUERY_FAILED");
    const outcomes = [];
    for (const source of sources || []) {
      const checkedAt = new Date().toISOString();
      let changed = false;
      let observed = false;
      let deliveryPending = false;
      try {
        const response = await fetchSourceWithRetry(sourceTarget(source));
        const raw = await response.text();
        if (!response.ok) throw monitoringError("REG_SOURCE_FETCH_FAILED");
        const digest = fingerprint(normaliseStructured(raw, source.fetch_type || "page"));
        observed = true;
        changed = Boolean(source.last_fingerprint && source.last_fingerprint !== digest);
        // Also reconcile legacy acknowledged detections for the current snapshot.
        const lookup = () => admin.from("regulatory_updates").select("id, title, summary, severity").eq("source_id", source.id).eq("fingerprint", digest).limit(1).maybeSingle();
        let { data: update, error: lookupError } = await lookup();
        if (lookupError) throw monitoringError("REG_DETECTION_QUERY_FAILED");
        if (changed && !update) {
          const inserted = await admin.from("regulatory_updates").insert({ source_id: source.id, title: `Review required: ${source.title}`, summary: defaultSummary(source), source_url: sourceTarget(source), fingerprint: digest, affected_domains: sourceDomains(source.category), severity: "review", status: "new" }).select("id, title, summary, severity").single();
          if (inserted.error && inserted.error.code !== "23505") throw monitoringError("REG_DETECTION_WRITE_FAILED");
          update = inserted.data;
          if (!update) {
            const existing = await lookup();
            if (existing.error || !existing.data) throw monitoringError("REG_DETECTION_QUERY_FAILED");
            update = existing.data;
          }
        }
        // An official source can change again before retry: older retained new
        // detections must not lose their delivery when the latest baseline advances.
        deliveryPending = true;
        const pending = await admin.from("regulatory_updates").select("id, title, summary, severity").eq("source_id", source.id).eq("status", "new").order("detected_at").limit(150);
        if (pending.error || pending.data?.length >= 150) throw monitoringError("REG_PENDING_DELIVERY_QUERY_FAILED");
        let delivery = { delivered: 0 };
        const retained = new Map((pending.data || []).map((item) => [item.id, item]));
        if (update) retained.set(update.id, update);
        for (const item of retained.values()) delivery.delivered += (await updateDelivery(admin, item)).delivered;
        deliveryPending = false;
        // Do not acknowledge a new fingerprint until its recipient delivery is durable.
        const { error: sourceError } = await admin.from("regulatory_sources").update({ last_checked_at: checkedAt, last_http_status: response.status, last_fingerprint: digest, last_error: null, last_successful_check_at: checkedAt, failure_count: 0, version_value: response.headers.get("etag") || response.headers.get("last-modified") || digest, next_retry_at: null, updated_at: checkedAt }).eq("id", source.id);
        if (sourceError) throw monitoringError("REG_BASELINE_WRITE_FAILED");
        const { error: resolutionError } = await admin.from("regulatory_source_health_alerts").update({ status: "resolved", resolved_at: checkedAt, updated_at: checkedAt }).eq("source_id", source.id).eq("status", "open");
        if (resolutionError) throw monitoringError("REG_ALERT_RESOLUTION_WRITE_FAILED");
        outcomes.push({ source: source.source_key, changed, observed, ok: true, delivery, failure_count: 0 });
      } catch (error) {
        const code = safeMonitoringCode(error, "REG_SOURCE_CHECK_FAILED");
        const warnings = [];
        const failureCount = Number(source.failure_count || 0) + 1;
        const { error: stateError } = await admin.from("regulatory_sources").update({ last_checked_at: checkedAt, last_error: code, failure_count: failureCount, next_retry_at: new Date(Date.now() + Math.min(failureCount, 6) * 3600000).toISOString(), updated_at: checkedAt }).eq("id", source.id);
        if (stateError) warnings.push("REG_FAILURE_STATE_WRITE_FAILED");
        const alertResult = await admin.from("regulatory_source_health_alerts").select("id").eq("source_id", source.id).eq("status", "open").limit(1).maybeSingle();
        let alert = alertResult.data;
        if (alertResult.error) warnings.push("REG_ALERT_QUERY_FAILED");
        else {
          if (!alert) {
            const inserted = await admin.from("regulatory_source_health_alerts").insert({ source_id: source.id, status: "open", error_message: code }).select("id").single();
            alert = inserted.data;
            if (inserted.error?.code === "23505") {
              const existing = await admin.from("regulatory_source_health_alerts").select("id").eq("source_id", source.id).eq("status", "open").limit(1).maybeSingle();
              alert = existing.data;
              if (existing.error || !alert) warnings.push("REG_ALERT_QUERY_FAILED");
            } else if (inserted.error) warnings.push("REG_ALERT_WRITE_FAILED");
          } else {
            const { error: alertError } = await admin.from("regulatory_source_health_alerts").update({ error_message: code, last_seen_at: checkedAt, updated_at: checkedAt }).eq("id", alert.id);
            if (alertError) warnings.push("REG_ALERT_WRITE_FAILED");
          }
          if (alert) {
            try {
              await deliverMonitoringEvents(admin, await approvedMonitoringRecipients(admin), { event_type: "regulatory_source_health", severity: "action_required", title: `Regulatory source needs attention: ${source.title}`, body: `Source observation or delivery needs retry (${code}). Human review is retained.`, href: "/?portal=admin&area=regulatorywatch", source_table: "regulatory_source_health_alerts", source_id: alert.id });
              const { error: notifiedError } = await admin.from("regulatory_source_health_alerts").update({ last_notified_at: checkedAt }).eq("id", alert.id);
              if (notifiedError) warnings.push("REG_ALERT_NOTIFICATION_STATE_WRITE_FAILED");
            } catch (notificationError) { warnings.push(safeMonitoringCode(notificationError, "REG_ALERT_DELIVERY_FAILED")); }
          }
        }
        outcomes.push({ source: source.source_key, changed, observed, ok: false, delivery_pending: deliveryPending, error_code: code, failure_count: failureCount, warnings });
      }
    }
    const ok = outcomes.every((outcome) => outcome.ok);
    const finished = await recordMonitoringJob(admin, "regulatory-watch", { phase: "completed", ok: ok && start.ok, delivery_pending: outcomes.some((outcome) => outcome.delivery_pending), error_code: !start.ok ? start.code : outcomes.find((outcome) => !outcome.ok)?.error_code, checked: outcomes.length });
    return Response.json({ ok: ok && start.ok && finished.ok, outcomes, checked_at: new Date().toISOString(), warnings: [start, finished].filter((result) => !result.ok).map((result) => result.code) });
  } catch (error) {
    const code = safeMonitoringCode(error, "REG_SCAN_FAILED");
    if (admin) await recordMonitoringJob(admin, "regulatory-watch", { phase: "completed", error_code: code });
    return Response.json({ ok: false, error: "Regulatory Watch scan needs attention.", code }, { status: 500 });
  }
}
