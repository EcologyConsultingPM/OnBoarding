import { timesheetCanonicalTaskKey } from "./projectTimesheetImport.js";

export function timesheetCoreKey(row) {
  return [row.workDate, row.staffUserId, row.projectId, timesheetCanonicalTaskKey(row.activityCategory)].join("::");
}

export function timesheetMatchingKey(row) {
  return JSON.stringify([row.workDate, row.staffUserId, row.projectId, timesheetCanonicalTaskKey(row.activityCategory), Math.round(Number(row.hours) * 100) / 100]);
}

function hasResolvedIdentity(row) {
  // The API knows whether project, staff and category actually resolved. Other
  // errors (budget, mileage, rates, etc.) must not hide an identifiable match.
  if (row.duplicateIdentityResolved === false) return false;
  return Boolean(row.workDate && row.staffUserId && row.projectId && timesheetCanonicalTaskKey(row.activityCategory)
    && row.hours !== null && row.hours !== "" && Number.isFinite(Number(row.hours)) && Number(row.hours) > 0);
}

export function timesheetWeekStart(workDate) {
  const date = new Date(`${workDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

export function timesheetWeekEnd(workDate) {
  const start = timesheetWeekStart(workDate);
  if (!start) return "";
  const date = new Date(`${start}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 6);
  return date.toISOString().slice(0, 10);
}

export function trackerEntryAsImportRow(entry) {
  return {
    id: entry.id,
    workDate: entry.work_date,
    staffUserId: entry.staff_user_id,
    projectId: entry.project_id,
    activityCategory: entry.activity_category,
    hours: Number(entry.hours),
    km: entry.custom_data?.km ?? entry.custom_data?.kilometres ?? null,
    comments: entry.activity_information === "Imported weekly timesheet entry — no comments supplied." ? "" : entry.activity_information || "",
    updatedAt: entry.updated_at,
    enteredByAdmin: Boolean(entry.entered_by_admin_id),
    snapshot: {
      id: entry.id,
      updated_at: entry.updated_at,
      work_date: entry.work_date,
      hours: Number(entry.hours),
      activity_category: entry.activity_category,
      activity_information: entry.activity_information,
      km: entry.custom_data?.km ?? null,
      kilometres: entry.custom_data?.kilometres ?? null,
    },
  };
}

function cents(value) { return Math.round((Number(value) || 0) * 100); }

export function reconcileTimesheetRows(rows, existingEntries) {
  const existing = existingEntries.filter((entry) => Number(entry.hours) > 0).map(trackerEntryAsImportRow);
  const existingByMatch = new Map();
  for (const entry of existing) {
    if (!hasResolvedIdentity(entry)) continue;
    const key = timesheetMatchingKey(entry);
    if (!existingByMatch.has(key)) existingByMatch.set(key, []);
    existingByMatch.get(key).push(entry);
  }
  // Work in source order, not request order. Only an earlier row that will
  // actually be imported can make a later file row require review.
  const includedByMatch = new Map();
  for (const row of [...rows].sort((a, b) => a.sourceRow - b.sourceRow)) {
    row.possibleDuplicates = [];
    row.fileOverlaps = [];
    row.matchingDuplicates = [];
    row.matchingFileDuplicates = [];
    row.hasMatchingDuplicate = false;
    row.requiresDuplicateReview = false;
    row.reviewExpectedEntries = [];
    row.isSkipped = row.duplicateDecision === "skip";
    if (!hasResolvedIdentity(row)) {
      row.isImportable = false;
      continue;
    }
    const matchKey = timesheetMatchingKey(row);
    const matches = [...(existingByMatch.get(matchKey) || [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const priorIncluded = includedByMatch.get(matchKey) || [];
    row.matchingDuplicates = matches.map(({ snapshot, ...entry }) => ({ ...entry, staffLabel: row.staffLabel }));
    row.matchingFileDuplicates = priorIncluded.map((peer) => peer.sourceRow);
    row.hasMatchingDuplicate = matches.length > 0 || priorIncluded.length > 0;
    row.possibleDuplicates = row.matchingDuplicates;
    row.fileOverlaps = priorIncluded.map((peer) => ({ sourceRow: peer.sourceRow, hours: peer.hours, comments: peer.comments, km: peer.km, activityCategory: peer.activityCategory }));
    row.duplicateReviewToken = "";
    row.duplicateReason = "";
    if (row.hasMatchingDuplicate) {
      row.requiresDuplicateReview = true;
      row.issues.push({ code: matches.length ? "duplicate_existing" : "duplicate_file", message: matches.length ? "A matching tracker entry already exists; this row is excluded." : "A matching earlier file row is included; this copy is excluded." });
      row.isSkipped = true;
      row.isImportable = false;
      row.duplicateDecision = "skip";
      continue;
    }
    if (row.duplicateDecision === "separate") row.duplicateDecision = "";
    row.isImportable = !row.isSkipped && row.issues.length === 0;
    if (!row.isSkipped) {
      if (!includedByMatch.has(matchKey)) includedByMatch.set(matchKey, []);
      includedByMatch.get(matchKey).push(row);
    }
  }

  const groups = new Map();
  for (const row of rows) {
    if (!row.projectId || !row.staffUserId || !row.workDate) continue;
    const weekStart = timesheetWeekStart(row.workDate);
    const key = [row.staffUserId, row.projectId, weekStart].join("::");
    const group = groups.get(key) || { staffUserId: row.staffUserId, projectId: row.projectId, staffLabel: row.staffLabel, projectLabel: row.projectLabel, weekStart, existingHours: 0, uploadHours: 0, newHours: 0, excludedHours: 0, unresolvedHours: 0, labourCharge: 0 };
    group.uploadHours += cents(row.hours);
    if (row.isImportable) {
      group.newHours += cents(row.hours);
      group.labourCharge += cents(row.chargeAmount);
    } else if (row.isSkipped) group.excludedHours += cents(row.hours);
    else group.unresolvedHours += cents(row.hours);
    groups.set(key, group);
  }
  for (const entry of existing) {
    const key = [entry.staffUserId, entry.projectId, timesheetWeekStart(entry.workDate)].join("::");
    if (groups.has(key)) groups.get(key).existingHours += cents(entry.hours);
  }
  const reconciliation = [...groups.values()].map((group) => ({
    ...group,
    existingHours: group.existingHours / 100,
    uploadHours: group.uploadHours / 100,
    newHours: group.newHours / 100,
    excludedHours: group.excludedHours / 100,
    unresolvedHours: group.unresolvedHours / 100,
    labourCharge: group.labourCharge / 100,
    resultingHours: (group.existingHours + group.newHours) / 100,
  })).sort((a, b) => a.weekStart.localeCompare(b.weekStart) || a.staffLabel.localeCompare(b.staffLabel) || a.projectLabel.localeCompare(b.projectLabel));
  return { rows, reconciliation };
}
