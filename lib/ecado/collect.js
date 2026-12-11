/** SELECT-only business reads. Missing access or fields are explicit, never clean registers. */
import { readerClient } from "./supabase-server";
import { SOURCES, SAFETY_CRITICAL_FEEDS } from "./sources";
import { DEFAULT_THRESHOLDS } from "./thresholds";
import { listDirectoryUsers, directoryById } from "../staffDirectory";
import { selectPages, errorGap, latestTimestamp } from "./read";
import { currentProject } from "./scope";

const PERSON_FIELDS = new Set(["manager", "assignedTo", "staffEmail", "owner"]);

function selectList(spec) {
  const columns = Object.values(spec.fields).filter(Boolean);
  if (spec.updatedAtColumn) columns.push(spec.updatedAtColumn);
  return { columns: [...new Set(columns)], missing: Object.entries(spec.fields).filter(([, column]) => !column).map(([field]) => field) };
}

function normalise(spec, rows, emailById) {
  return rows.map((row) => {
    const out = { _raw: row, _updatedAt: row[spec.updatedAtColumn] ?? null };
    for (const [logical, real] of Object.entries(spec.fields)) {
      const value = real ? row[real] ?? null : null;
      out[logical] = PERSON_FIELDS.has(logical) && emailById.has(value) ? emailById.get(value) : value;
    }
    return out;
  });
}

function markStale(feed, thresholds, now) {
  if (!feed.gap && feed.dataCurrentTo) {
    const hours = (now.getTime() - Date.parse(feed.dataCurrentTo)) / 3_600_000;
    if (hours > thresholds.feed_staleness.warnAfterHours) feed.gap = { reason: "stale", detail: `${feed.table}'s latest recorded update is ${Math.round(hours)} hours old. The source was read now; update age does not prove it is out of date. Treat findings with caution.`, requiredFor: SOURCES[feed.feed]?.requiredFor || [] };
  }
  return feed;
}

async function readFeed(supabase, name, spec, emailById) {
  if (!spec.enabled) return { feed: name, table: spec.table, rows: [], dataCurrentTo: null, gap: { reason: "missing_table", detail: `Feed "${name}" is not connected.${SAFETY_CRITICAL_FEEDS.includes(name) ? " Its absence masks safety or compliance risk." : " Ecado cannot assess the related items."}`, requiredFor: spec.requiredFor } };
  const { columns, missing } = selectList(spec);
  const read = await selectPages(() => {
    let query = supabase.from(spec.table).select(columns.join(", "), { count: "exact" });
    for (const [column, value] of Object.entries(spec.filter || {})) query = query.eq(column, value);
    if (name === "projects") query = query.eq("status", "active").is("deleted_at", null);
    if (name === "activities") query = query.eq("is_active", true);
    if (name === "allocations") query = query.neq("active", false);
    return query;
  });
  if (read.error) return { feed: name, table: spec.table, rows: [], dataCurrentTo: null, gap: errorGap(read.error, spec.table, spec.requiredFor) };
  const rows = normalise(spec, read.data, emailById);
  if (name === "activities") for (const row of rows) row.deadlineKind = "activity";
  return { feed: name, table: spec.table, rows, dataCurrentTo: latestTimestamp(rows), tablesRead: [spec.table], ...(missing.length ? { partial: true, gap: { reason: "missing_columns", detail: `${spec.table} has no mapped ${missing.join(", ")}; those values are unknown. Available dates/status are still reported.`, requiredFor: spec.requiredFor } } : {}) };
}

// Dynamic loading keeps the pure rule engine independent of portal I/O helpers.
// The actual workload calculator reuses the shared workday and TBC policies.
async function readCapacityFeed(...args) {
  const derived = await import("./derived");
  return derived.readCapacityFeed(...args);
}

export async function collectSnapshot(adminClient, thresholds = DEFAULT_THRESHOLDS, only = null, now = new Date()) {
  const supabase = readerClient(); // Fails closed; never substitutes the service key.
  const names = only ?? Object.keys(SOURCES);
  let directory = [];
  let directoryGap = null;
  try { directory = await listDirectoryUsers(adminClient, { activeOnly: true }); }
  catch { directoryGap = { reason: "query_error", detail: "Staff directory could not be read. Unresolved staff references are IDs, not guessed names; directory-only staff may be omitted from capacity.", requiredFor: ["staff reference resolution", "capacity directory coverage"] }; }
  const byId = directoryById(directory);
  const emailById = new Map([...byId.entries()].map(([id, record]) => [id, record.email]));
  const regularNames = names.filter((name) => !SOURCES[name]?.derived);
  const results = await Promise.all(regularNames.map((name) => readFeed(supabase, name, SOURCES[name], emailById)));
  const derivedNames = names.filter((name) => SOURCES[name]?.derived);
  if (derivedNames.length) {
    const derived = await import("./derived");
    const leave = await derived.readLeaveFeed(supabase, emailById);
    if (names.includes("leave")) results.push(leave);
    const projects = (results.find((feed) => feed.feed === "projects")?.rows || []).filter(currentProject);
    if (names.includes("capacity")) results.push(await readCapacityFeed(supabase, thresholds, directory, emailById, leave, now));
    if (names.includes("finances")) {
      const projectFeed = results.find((feed) => feed.feed === "projects");
      results.push(projectFeed && !projectFeed.gap ? await derived.readFinanceFeed(supabase, projects) : { feed: "finances", table: SOURCES.finances.table, rows: [], dataCurrentTo: null, gap: { reason: "query_error", detail: "Current project register unavailable; financial project totals are unknown.", requiredFor: SOURCES.finances.requiredFor } });
    }
  }
  const feeds = {};
  const gaps = directoryGap ? [directoryGap] : [];
  const dataCurrentTo = {};
  for (const raw of results) {
    const feed = markStale(raw, thresholds, now);
    feeds[feed.feed] = feed;
    dataCurrentTo[feed.feed] = feed.dataCurrentTo;
    if (feed.gap) gaps.push(feed.gap);
  }
  return { generatedAt: now.toISOString(), feeds, gaps, dataCurrentTo };
}

export function rowsOf(snapshot, feed) { return snapshot.feeds[feed]?.rows ?? []; }
export function feedAvailable(snapshot, feed) {
  const source = snapshot.feeds[feed];
  return !!source && !!source.rows && (!source.gap || source.gap.reason === "stale" || source.partial && source.gap.reason === "missing_columns" && feed === "deliverables");
}
export function sourcesRead(snapshot) {
  return [...new Set(Object.values(snapshot.feeds).flatMap((feed) => feed.tablesRead || (!feed.gap || feed.gap.reason === "stale" ? [feed.table] : [])))];
}
