import { approvedMonitoringRecipients, deliverMonitoringEvents, monitoringError, monitoringRpc, recordMonitoringJob, safeMonitoringCode } from "../../../../lib/monitoring.mjs";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const normalise = (value) => String(value || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 750000);
const checksum = (value) => createHash("sha256").update(value).digest("hex");
const authorised = (request) => Boolean(process.env.CRON_SECRET) && request.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
const adminClient = () => { if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("BioNet watch requires Supabase server credentials."); return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }); };
export async function GET(request) {
  if (!authorised(request)) return Response.json({ error: "Unauthorised scheduler." }, { status: 401 });
  let admin;
  try {
    admin = adminClient();
    const start = await recordMonitoringJob(admin, "bionet-watch", { phase: "running" });
    const { data: watchlists, error } = await admin.from("bionet_watchlists").select("id, scientific_name, common_name, profile_url, locked, last_observed_checksum").eq("active", true).order("scientific_name").limit(500);
    if (error || watchlists?.length >= 500) throw monitoringError("BIONET_WATCHLIST_QUERY_FAILED");
    const results = [];
    for (const item of watchlists || []) {
      const checkedAt = new Date().toISOString();
      let changed = false;
      let deliveryPending = false;
      try {
        const response = await fetch(item.profile_url, { headers: { "User-Agent": "EcologyConsulting-BioNetWatch/1.0 (ecology review monitor)" }, redirect: "follow", signal: AbortSignal.timeout(20000) });
        const raw = await response.text();
        if (!response.ok) throw monitoringError("BIONET_SOURCE_FETCH_FAILED");
        const observed = checksum(normalise(raw));
        changed = Boolean(item.last_observed_checksum && item.last_observed_checksum !== observed);
        // Existing detections are reconciled even if an older job acknowledged delivery prematurely.
        const existing = await admin.from("bionet_watch_events").select("id").eq("watchlist_id", item.id).eq("snapshot_hash", observed).limit(1).maybeSingle();
        if (existing.error) throw monitoringError("BIONET_DETECTION_QUERY_FAILED");
        let eventId = existing.data?.id;
        if (changed || eventId) {
          eventId = await monitoringRpc(admin, "monitoring_bionet_detection", { p_watchlist_id: item.id, p_source_url: item.profile_url, p_snapshot_hash: observed }, "BIONET_DETECTION_WRITE_FAILED");
          if (!eventId) throw monitoringError("BIONET_DETECTION_WRITE_FAILED");
        }
        // Reconcile older retained detections too, even if the profile changes
        // again or returns to its previous checksum before delivery can recover.
        deliveryPending = true;
        const pending = await admin.from("bionet_watch_events").select("id").eq("watchlist_id", item.id).eq("assessment_status", "detected").order("detected_at").limit(150);
        if (pending.error || pending.data?.length >= 150) throw monitoringError("BIONET_PENDING_DELIVERY_QUERY_FAILED");
        const retained = new Set((pending.data || []).map((event) => event.id));
        if (eventId) retained.add(eventId);
        if (retained.size) {
          const recipients = await approvedMonitoringRecipients(admin);
          for (const id of retained) await deliverMonitoringEvents(admin, recipients, { event_type: "bionet_watch_change", severity: "review", title: `BioNet review required: ${item.scientific_name}`, body: "A curated BioNet profile changed. An authorised ecologist must assess its operational impact; requirements are never changed automatically.", href: "/?portal=admin&workspace=speciesprofiles", source_table: "bionet_watch_events", source_id: id });
        }
        deliveryPending = false;
        const { error: baselineError } = await admin.from("bionet_watchlists").update({ last_observed_checksum: observed, last_checked_at: checkedAt, last_successful_check_at: checkedAt, updated_at: checkedAt }).eq("id", item.id);
        if (baselineError) throw monitoringError("BIONET_BASELINE_WRITE_FAILED");
        results.push({ id: item.id, scientific_name: item.scientific_name, ok: true, changed });
      } catch (error) {
        const { error: stateError } = await admin.from("bionet_watchlists").update({ last_checked_at: checkedAt, updated_at: checkedAt }).eq("id", item.id);
        results.push({ id: item.id, scientific_name: item.scientific_name, ok: false, changed, delivery_pending: deliveryPending, error_code: safeMonitoringCode(error, "BIONET_CHECK_FAILED"), warnings: stateError ? ["BIONET_FAILURE_STATE_WRITE_FAILED"] : [] });
      }
    }
    const ok = results.every((result) => result.ok);
    const finished = await recordMonitoringJob(admin, "bionet-watch", { phase: "completed", ok: ok && start.ok, delivery_pending: results.some((result) => result.delivery_pending), error_code: !start.ok ? start.code : results.find((result) => !result.ok)?.error_code, checked: results.length });
    return Response.json({ ok: ok && start.ok && finished.ok, checked_at: new Date().toISOString(), results, warnings: [start, finished].filter((result) => !result.ok).map((result) => result.code) });
  } catch (error) {
    const code = safeMonitoringCode(error, "BIONET_SCAN_FAILED");
    if (admin) await recordMonitoringJob(admin, "bionet-watch", { phase: "completed", error_code: code });
    return Response.json({ ok: false, error: "BioNet watch needs attention.", code }, { status: 500 });
  }
}
