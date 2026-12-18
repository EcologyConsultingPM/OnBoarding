// Calendar dates are stored as ISO for filters and native date controls.
// Only presentation is Australian DD/MM/YYYY; never reformat the saved payload.
export function formatTrackerDate(value) {
  const source = String(value ?? "").trim();
  const match = source.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  if (!source) return "";
  const date = new Date(source);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-AU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Australia/Adelaide" })
    : source;
}

// Newest calendar date first, including future-dated records. The source array
// is never changed; immutable timestamps and IDs make ties deterministic.
export function sortTrackerEntriesNewestFirst(entries) {
  return [...entries].sort((a, b) => String(b.work_date || "").localeCompare(String(a.work_date || ""))
    || String(b.created_at || "").localeCompare(String(a.created_at || ""))
    || String(b.id || "").localeCompare(String(a.id || "")));
}
