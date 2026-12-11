import { currentProject } from "./scope";
import { validDate, addDays } from "./read";

const rows = (snapshot, feed) => snapshot.feeds[feed]?.rows ?? [];
const clean = (value) => String(value ?? "Unknown").replace(/[\r\n|]/g, " ").replace(/[*`<>]/g, "").trim() || "Unknown";
const hours = (value) => value == null ? "Unknown" : `${Number(value).toLocaleString("en-AU", { maximumFractionDigits: 2 })}h`;
const money = (value) => value == null ? "Unknown" : `$${Number(value).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} AUD`;
const open = (row) => !["completed", "complete", "closed", "cancelled", "archived", "submitted", "done"].includes(String(row.status || "").toLowerCase()) && !row.actualDate;
const table = (headers, records) => records.length ? [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...records.map((record) => `| ${record.map(clean).join(" | ")} |`)].join("\n") : "No records in the successfully read current scope.";
const missing = (snapshot, name) => !snapshot.feeds[name] || !!snapshot.feeds[name].gap && !snapshot.feeds[name].partial && snapshot.feeds[name].gap.reason !== "stale";

export function factualSummary(snapshot, now = new Date(), domains = ["portfolio", "deadlines", "budgets", "spend", "leave", "capacity"]) {
  const projects = rows(snapshot, "projects").filter(currentProject);
  const names = new Map(projects.map((project) => [String(project.id), project.name || project.id]));
  const projectIds = new Set(names.keys());
  const finances = new Map(rows(snapshot, "finances").map((row) => [String(row.projectId), row]));
  const today = validDate(now.toISOString());
  const horizon = addDays(today, 21);
  const parts = ["## Current factual position", "", "Requested now from available source records. Unknown is not zero, and no exception is not an assurance of health.", ""];
  if (domains.includes("portfolio")) {
    parts.push("### Current portfolio", "", missing(snapshot, "projects") ? "Unknown — the current project register could not be read." : table(["Project", "Client", "Manager", "Start", "End", "Status"], projects.map((project) => [project.name || project.id, project.client, project.manager, project.startDate, project.endDate, project.status])), "");
  }
  if (domains.includes("deadlines")) {
    const deadlines = [];
    for (const feed of ["activities", "deliverables"]) for (const row of rows(snapshot, feed)) {
      if (!projectIds.has(String(row.projectId)) || !open(row)) continue;
      const due = validDate(row.dueDate);
      if (due && due > horizon) continue;
      deadlines.push({ ...row, due, kind: feed === "activities" ? "Activity" : "Deliverable" });
    }
    for (const project of projects) { const due = validDate(project.endDate); if (!due || due <= horizon) deadlines.push({ projectId: project.id, name: "Project end date", due, kind: "Project" }); }
    deadlines.sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
    parts.push("### Deadlines — overdue and next 21 days", "", table(["Project", "Item", "Due", "Position"], deadlines.map((row) => [names.get(String(row.projectId)), `${row.kind}: ${row.name}`, row.due, !row.due ? "Unknown date" : row.due < today ? "Overdue" : row.due === today ? "Due today" : "Upcoming"])), "");
    if (["activities", "deliverables"].some((feed) => missing(snapshot, feed))) parts.push("One or more delivery feeds are unavailable. Deadline coverage is incomplete, not clear.", "");
  }
  if (domains.includes("budgets")) {
    parts.push("### Approved budgets", "", table(["Project", "Approved value", "Approved hours", "Original", "Variations"], projects.map((project) => {
      const row = finances.get(String(project.id));
      return [project.name || project.id, money(row?.approvedBudget), hours(row?.approvedHours), money(row?.originalBudget), money(row?.variationBudget)];
    })), "", "Budget basis: all approved original/variation sources only; no draft funding or invented contract value. Service-month totals are not a current-month forecast.", "");
    for (const project of projects) { const row = finances.get(String(project.id)); if (!row || row.approvedBudget == null || row.approvedHours == null) parts.push(`- ${clean(project.name || project.id)}: ${clean(row?.budgetBasis || "Approved funding unknown")} . Register reference only: ${money(row?.registerBudget ?? project.budgetDollars)}, ${hours(row?.registerHours ?? project.budgetHours)}; not assumed approved.`, ""); }
  }
  if (domains.includes("spend")) {
    parts.push("### Recorded spend and cost", "", table(["Project", "Recorded hours", "Charge-out spend", "Internal cost", "Budget less recorded spend"], projects.map((project) => {
      const row = finances.get(String(project.id));
      return [project.name || project.id, hours(row?.actualHours), money(row?.chargeOutSpend), money(row?.internalCost), money(row?.remainingBudget)];
    })), "", "Spend is all unique recorded timesheets (including historical/unassigned work), not invoices or cash payments. Internal cost uses the shared fixed-role and mileage policy. Cached manual allocation totals are excluded. Budget less lifetime recorded spend is a reference balance, not a like-for-like monthly forecast.", "");
    for (const project of projects) { const row = finances.get(String(project.id)); if (row?.chargeOutSpend == null && row?.knownChargeOutSpend != null) parts.push(`- ${clean(project.name || project.id)}: total charge-out spend unknown; known priced subtotal ${money(row.knownChargeOutSpend)}. Unpriced labour entries: ${row.unpricedLabourCount ?? "Unknown"}.`, ""); if (row?.currentRateFallbackCount) parts.push(`- ${clean(project.name || project.id)}: ${row.currentRateFallbackCount} entry/entries priced with confirmed current project role cards, not historical snapshots.`, ""); }
  }
  if (domains.includes("leave")) {
    const absence = rows(snapshot, "leave").filter((row) => !row.datesKnown || row.endDate >= today && row.startDate <= horizon);
    parts.push("### Staff leave and training — current and next 21 days", "", missing(snapshot, "leave") ? "Unknown — leave/training service requests could not be read. No absence deduction can be assured." : table(["Staff", "Type", "Start", "End", "Decision", "Capacity treatment"], absence.map((row) => [row.staffEmail, row.type, row.startDate, row.endDate, `${row.decisionStatus} (${row.status})`, !row.approved ? "Not deducted" : row.datesKnown ? "Approved absence" : "Unknown dates; impact unknown"])), "", "Only approved decisions reduce capacity. Pending/declined/cancelled requests are not approved absence; approval retained after archival is shown. Training uses preferred/start date and recorded end date (one day if no end). Overlapping approved absence days are counted once.", "");
  }
  if (domains.includes("capacity")) {
    parts.push("### Staff workload and capacity — three weeks", "", missing(snapshot, "capacity") ? "Unknown — weekly capacity sources could not be read." : table(["Staff / week", "Project workload", "Approved absence", "Weekly capacity", "Available", "Coverage"], rows(snapshot, "capacity").map((row) => [`${row.staffEmail || "Unknown"} / ${row.weekStarting}`, hours(row.allocatedHours), hours(row.absenceHours), hours(row.capacityHours), hours(row.availableHours), `${row.complete ? "Project/absence calculation complete" : "Incomplete"}${row.unknownAllocationCount ? `; ${row.unknownAllocationCount} unknown efforts` : ""}; ${row.capacityBasis || "Profile basis unknown"}`])), "", snapshot.scope?.capacityBasis || "Capacity uses staff members' total active-project workload and approved weekday absence. Work is prorated over the shared Monday–Friday scheduling policy; multi-assignee allocations are counted once per person. Default 38h is stated when no tailored profile exists. Task briefs, policy reviews and non-project work are excluded; available hours are a project-planning reference, not guaranteed spare capacity.", "");
  }
  if (!projects.length && domains.some((name) => ["budgets", "spend", "deadlines"].includes(name))) parts.push(missing(snapshot, "projects") ? "Project-based totals are unknown because the register is unavailable." : "No current active projects in this scope.", "");
  return parts.join("\n");
}
