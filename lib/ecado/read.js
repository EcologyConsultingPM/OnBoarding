const PAGE_SIZE = 1000;
const MAX_PAGES = 100;

/** Narrow SELECTs only. Exact counts catch truncation and changing portfolios. */
export async function selectPages(makeQuery, key = "id") {
  const rows = [];
  const seen = new Set();
  let expected = null;
  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const { data, error, count } = await makeQuery().order(key, { ascending: true }).range(rows.length, rows.length + PAGE_SIZE - 1);
      if (error) return { data: null, error };
      if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0 || (expected !== null && count !== expected) || (!data.length && rows.length < count) || rows.length + data.length > count) {
        return { data: null, error: { code: "INCOMPLETE_READ", message: "Read was incomplete or changed while paging; totals are unknown." } };
      }
      expected = count;
      for (const row of data) {
        if (row[key] == null || seen.has(row[key])) return { data: null, error: { code: "INCOMPLETE_READ", message: "Read returned missing or duplicate paging keys; totals are unknown." } };
        seen.add(row[key]);
      }
      rows.push(...data);
      if (rows.length === count) return { data: rows, error: null };
    }
    return { data: null, error: { code: "INCOMPLETE_READ", message: "Read exceeded the bounded paging window; totals are unknown." } };
  } catch (error) {
    return { data: null, error };
  }
}

export function errorGap(error, table, requiredFor = []) {
  const code = String(error?.code || "");
  const reason = ["42501", "PGRST301", "PGRST302"].includes(code) || /permission denied|not permitted|unauthorized/i.test(error?.message || "") ? "permission_denied" : ["42P01", "PGRST205"].includes(code) ? "missing_table" : code === "42703" || code === "PGRST204" ? "missing_columns" : code === "INCOMPLETE_READ" ? "incomplete_read" : "query_error";
  return { reason, detail: `Could not read ${table}: ${error?.message || "unknown source error"}.${reason === "permission_denied" ? " The SELECT-only Ecado role may lack an approved grant. No elevated-key fallback or grant was applied." : ""}`, requiredFor };
}

export function validDate(value) {
  const date = typeof value === "string" ? value.slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

export function addDays(value, days) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function latestTimestamp(rows) {
  const times = rows.map((row) => Date.parse(row._updatedAt || row.updated_at || row.reviewed_at || "")).filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}
