import assert from "node:assert/strict";
import { formatTrackerDate, sortTrackerEntriesNewestFirst } from "../lib/projectTrackerDates.mjs";

assert.equal(formatTrackerDate("2026-12-18"), "18/12/2026");
assert.equal(formatTrackerDate("2026-12-01T16:00:00Z"), "01/12/2026");
assert.equal(formatTrackerDate("2027-01-02"), "02/01/2027");
assert.equal(formatTrackerDate(""), "");
assert.equal(formatTrackerDate(null), "");
assert.equal(formatTrackerDate("not-a-date"), "not-a-date");

const original = [
  { id: "old", work_date: "2025-12-31", created_at: "2026-01-01T00:00:00Z" },
  { id: "future", work_date: "2027-01-02", created_at: "2026-12-18T00:00:00Z" },
  { id: "middle", work_date: "2026-12-18", created_at: "2026-12-18T02:00:00Z" },
  { id: "early", work_date: "2026-12-01", created_at: "2026-12-02T00:00:00Z" },
  { id: "older-create", work_date: "2026-12-18", created_at: "2026-12-18T01:00:00Z" },
  { id: "missing-date", created_at: "2027-01-01T00:00:00Z" },
];
const copy = structuredClone(original);
const sorted = sortTrackerEntriesNewestFirst(original);
assert.deepEqual(sorted.map((entry) => entry.id), ["future", "middle", "older-create", "early", "old", "missing-date"]);
assert.deepEqual(original, copy, "Sorting must not mutate the API-owned entry array");
assert.deepEqual(sortTrackerEntriesNewestFirst(sorted).map((entry) => entry.id), sorted.map((entry) => entry.id), "Sorting is deterministic");
console.log("Project Tracker dates passed: strict ISO DD/MM/YYYY, future records, newest-first sorting and retained source order.");
