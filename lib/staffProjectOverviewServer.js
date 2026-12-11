import { qaDirectory } from "./qa/server";
import { GATES, TEMPLATE_VERSION, taskDefinitions, summariseQA, gateBlockers, currentGateApproval } from "./qa/engine.mjs";
import { summarizeTrackerFinancialEntries, uniqueTrackerEntries, loadCurrentTrackerRoleRates } from "./projectTrackerAllTimesheetTotals";
import { loadTrackerEntryPages } from "./projectTrackerUnassignedActuals";

// Read-only projection. Never reuse the administrator response object: it contains
// commercial, personnel and QA evidence fields that are not part of this API.
const PROJECT_COLUMNS = "id,name,client_name,description,start_date,end_date,status,updated_at,project_lead_user_id,overseeing_senior_ecologist_user_id,budget_dollars,budget_hours";
const ACTIVITY_COLUMNS = "id,project_id,title,task_category,staff_user_id,status,acceptance_status,progress_percent,start_date,due_date,is_active,locked";
const PAGE = 200, MAX_PAGES = 50, BATCH = 100;
const ACCEPTED = new Set(["accepted", "actioned"]);
const QA_STATUSES = new Set(["not_started", "assigned", "in_progress", "submitted", "resubmitted", "amendments_required", "awaiting_approval", "approved", "closed", "na_proposed", "na_approved"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class StaffProjectOverviewError extends Error {
  constructor(code, message, status = 503) { super(message); this.code = code; this.status = status; }
}
const unavailable = () => new StaffProjectOverviewError("PROJECT_OVERVIEW_UNAVAILABLE", "The project overview is temporarily unavailable.");
function schemaMissing(error) { return ["42P01", "42703", "PGRST204", "PGRST205"].includes(error?.code); }
function collection(result) { if (result?.error) throw result.error; if (!Array.isArray(result?.data)) throw unavailable(); return result.data; }
function round(value) { return Math.round((value + Number.EPSILON) * 100) / 100; }
function amount(value) {
  if (value === null || value === undefined || typeof value === "string" && !value.trim()) return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const result = Number(value); return Number.isFinite(result) && result >= 0 ? result : null;
}
function percent(value) { const n = amount(value); return n === null ? null : Math.min(100, n); }
function text(value) { return typeof value === "string" ? value : null; }

export function parseStaffProjectOverviewQuery(params) {
  for (const key of ["projectId", "offset", "limit", "search"]) if (params.getAll(key).length > 1) throw new StaffProjectOverviewError("INVALID_INPUT", "Supply each query parameter once.", 400);
  const integer = (key, fallback, min, max) => {
    if (!params.has(key)) return fallback;
    const raw = params.get(key);
    if (!/^(0|[1-9]\d*)$/.test(raw)) throw new StaffProjectOverviewError("INVALID_INPUT", "Invalid pagination.", 400);
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new StaffProjectOverviewError("INVALID_INPUT", "Invalid pagination.", 400);
    return n;
  };
  const offset = integer("offset", 0, 0, 100000), limit = integer("limit", 25, 1, 25);
  const projectId = params.has("projectId") ? params.get("projectId") : null;
  if (projectId !== null && !UUID.test(projectId)) throw new StaffProjectOverviewError("INVALID_INPUT", "Supply a valid project UUID.", 400);
  const raw = params.get("search") || "";
  if (raw.length > 120 || /[\u0000-\u001f\u007f]/.test(raw)) throw new StaffProjectOverviewError("INVALID_INPUT", "Project-name search must be at most 120 characters without control characters.", 400);
  const search = raw.trim();
  // PostgREST treats '*' as a wildcard alias even inside an escaped pattern.
  // Reject that ambiguous alias; escape SQL LIKE wildcards and backslashes.
  if (search.includes("*")) throw new StaffProjectOverviewError("INVALID_INPUT", "Use a project name without asterisks.", 400);
  return { projectId, offset, limit, search, searchPattern: search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null };
}

async function pages(makeQuery, optionalSchema = false) {
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await makeQuery().limit(PAGE).range(page * PAGE, (page + 1) * PAGE - 1);
    if (optionalSchema && page === 0 && schemaMissing(result?.error)) return null;
    const data = collection(result);
    rows.push(...data); if (data.length < PAGE) return rows;
  }
  throw unavailable();
}
async function projectRows(admin, table, columns, projectIds, filter = q => q) {
  const rows = [];
  for (let start = 0; start < projectIds.length; start += BATCH) rows.push(...await pages(() => filter(admin.from(table).select(columns).in("project_id", projectIds.slice(start, start + BATCH))).order("id")));
  return rows;
}
function grouped(rows, key = "project_id") {
  const result = new Map();
  for (const row of rows) { if (!result.has(row[key])) result.set(row[key], []); result.get(row[key]).push(row); }
  return result;
}
async function attempt(work) { try { return { ready: true, value: await work() }; } catch { return { ready: false, value: null }; } }

export async function staffProjectOverviewDirectory(access, now) {
  const user = access.user;
  if (!user?.id || !String(user.email || "").toLowerCase().endsWith("@ecologyconsulting.au") || user.deleted_at || user.user_metadata?.staff_directory_active === false || Date.parse(user.banned_until || "") > Date.parse(now)) throw new StaffProjectOverviewError("STAFF_REQUIRED", "An active internal staff account is required.", 403);
  const directory = await qaDirectory({ auth: { admin: { async listUsers(options) {
    const result = await access.admin.auth.admin.listUsers(options);
    if (!result?.error && !Array.isArray(result?.data?.users)) throw unavailable();
    return result;
  } } } }, now);
  if (!directory.some(person => person.id === user.id)) throw new StaffProjectOverviewError("STAFF_REQUIRED", "An active internal staff account is required.", 403);
  // qaDirectory uses email as a last-resort label. This endpoint exposes names,
  // not auth contact data, so keep that fallback neutral in every projection.
  return directory.map(person => ({ id: person.id, name: person.name.includes("@") ? "Staff member" : person.name }));
}

async function readTeamInputs(admin, projectIds, includeActivityDetails) {
  const [allocationResult, activityResult] = await Promise.all([
    attempt(() => projectRows(admin, "project_allocations", "id,project_id,staff_user_id,role_on_project", projectIds, q => q.eq("active", true))),
    attempt(() => projectRows(admin, "project_activities", includeActivityDetails ? ACTIVITY_COLUMNS : "id,project_id,staff_user_id,acceptance_status", projectIds, q => q.eq("is_active", true))),
  ]);
  const assignments = await attempt(async () => {
    const rows = [], ids = (activityResult.value || []).map(row => row.id);
    for (let start = 0; start < ids.length; start += BATCH) {
      const batch = await pages(() => admin.from("project_activity_assignees").select("id,activity_id,staff_user_id,acceptance_status,removed_at,role").in("activity_id", ids.slice(start, start + BATCH)).order("id"), start === 0);
      if (batch === null) return []; // Optional relation absent on the first read.
      rows.push(...batch);
    }
    return rows;
  });
  // Never retain a successful prefix after a later failed assignment page.
  return { allocations: allocationResult.value || [], activities: activityResult.value || [], assignments: assignments.value || [], teamReady: allocationResult.ready && activityResult.ready && assignments.ready, activitiesReady: activityResult.ready && assignments.ready };
}
function assignmentRows(activity, byActivity) {
  // Any join record, including declined/removed, suppresses stale scalar state.
  return byActivity.has(activity.id) ? byActivity.get(activity.id) : activity.staff_user_id ? [{ staff_user_id: activity.staff_user_id, acceptance_status: activity.acceptance_status, role: "Project activity team" }] : [];
}
function currentAssignments(activity, byActivity, people) {
  return assignmentRows(activity, byActivity).filter(row => people.has(row.staff_user_id) && !row.removed_at && !["declined", "removed"].includes(row.acceptance_status));
}
function projectTeam(project, inputs, directory, actorId) {
  if (!inputs.teamReady) return null;
  const people = new Map(directory.map(person => [person.id, person])), roles = new Map();
  const add = (id, role) => { if (!people.has(id)) return; if (!roles.has(id)) roles.set(id, new Set()); roles.get(id).add(text(role)?.trim() || "Project team"); };
  add(project.project_lead_user_id, "Project Manager"); add(project.overseeing_senior_ecologist_user_id, "Overseeing Senior Ecologist");
  inputs.allocations.filter(row => row.project_id === project.id).forEach(row => add(row.staff_user_id, row.role_on_project));
  const byActivity = grouped(inputs.assignments, "activity_id");
  for (const activity of inputs.activities.filter(row => row.project_id === project.id)) for (const row of currentAssignments(activity, byActivity, people)) if (ACCEPTED.has(row.acceptance_status)) add(row.staff_user_id, row.role || "Project activity team");
  return [...roles].map(([id, values]) => ({ id, name: people.get(id).name, roles: [...values].sort(), isMe: id === actorId })).sort((a, b) => a.name.localeCompare(b.name, "en-AU") || a.id.localeCompare(b.id));
}
function projectActivities(projectId, inputs, directory, actorId) {
  if (!inputs.activitiesReady) return [];
  const people = new Map(directory.map(person => [person.id, person])), byActivity = grouped(inputs.assignments, "activity_id");
  return inputs.activities.filter(row => row.project_id === projectId).map(activity => {
    const rows = currentAssignments(activity, byActivity, people), byPerson = new Map();
    for (const row of rows) {
      const previous = byPerson.get(row.staff_user_id);
      if (!previous || ACCEPTED.has(row.acceptance_status)) byPerson.set(row.staff_user_id, row);
    }
    const own = rows.filter(row => row.staff_user_id === actorId);
    const locked = activity.locked === true;
    const canViewOwnWork = own.some(row => ACCEPTED.has(row.acceptance_status));
    return { id: activity.id, title: text(activity.title), category: text(activity.task_category), startDate: activity.start_date ?? null, dueDate: activity.due_date ?? null, status: text(activity.status), progressPercent: percent(activity.progress_percent), assignees: [...byPerson.values()].map(row => ({ id: row.staff_user_id, name: people.get(row.staff_user_id).name, acceptanceStatus: text(row.acceptance_status) || "awaiting_response" })), isMine: own.length > 0, locked, canViewOwnWork, canUpdate: canViewOwnWork && !locked };
  });
}

// This matches trackerBudgetPosition and the administrator's approved funding
// basis. Actuals deliberately ignore status/source/allocation and include ad hoc
// and historical rows once. Unknown prices stay null, never a guessed zero.
function financialPosition(project, sources, entries, rates) {
  const approved = sources.filter(row => String(row.approval_status || "draft").toLowerCase() === "approved" && ["original", "variation"].includes(row.source_type));
  const sum = key => { const values = approved.map(row => amount(row[key])); return values.some(value => value === null) ? null : values.reduce((total, value) => total + value, 0); };
  const rawBudget = sources.length ? sum("approved_value") : amount(project.budget_dollars), budget = rawBudget === null ? null : round(rawBudget);
  const budgetHours = sources.length ? sum("approved_hours") : amount(project.budget_hours);
  const actuals = summarizeTrackerFinancialEntries(uniqueTrackerEntries(entries), rates), actualSpend = actuals.chargeOutSpend;
  return { budget, actualSpend, remainingBudget: budget === null || actualSpend === null ? null : round(budget - actualSpend), budgetHours, usedHours: actuals.hours, remainingHours: budgetHours === null ? null : round(budgetHours - actuals.hours), budgetBasis: !sources.length ? "legacy_unverified" : budget === null || budgetHours === null ? "approved_sources_incomplete" : "approved_sources" };
}
function checkedQuery(query) {
  // The shared loaders intentionally tolerate missing optional rate schemas;
  // successful null/non-array responses are not evidence of an empty table.
  const then = query.then.bind(query);
  query.then = (resolve, reject) => then(result => { if (!result?.error) collection(result); return result; }).then(resolve, reject);
  return query;
}
async function readFinancials(admin, projects) {
  const ids = projects.map(project => project.id);
  const [sources, entries] = await Promise.all([
    projectRows(admin, "project_budget_sources", "id,project_id,source_type,approval_status,approved_value,approved_hours", ids),
    (async () => {
      let queries = 0;
      const result = await loadTrackerEntryPages(() => {
        if (++queries > MAX_PAGES) throw unavailable();
        // Reuse the canonical loader, but bound its otherwise open-ended loop.
        return checkedQuery(admin.from("project_tracker_entries").select("id,project_id,staff_user_id,hours,custom_data").in("project_id", ids));
      });
      if (result.error || !Array.isArray(result.data)) throw unavailable(); return uniqueTrackerEntries(result.data);
    })(),
  ]);
  const rateIds = [...new Set(entries.filter(entry => Number(entry.hours) > 0 && entry.custom_data?.charge_rate_stamped !== true).map(entry => entry.project_id))];
  let rateQueries = 0;
  const rates = rateIds.length ? await loadCurrentTrackerRoleRates({ from(table) {
    if (++rateQueries > MAX_PAGES) throw unavailable();
    return { select(columns) { return checkedQuery(admin.from(table).select(columns)); } };
  } }, rateIds) : new Map();
  const bySource = grouped(sources), byEntry = grouped(entries), result = new Map();
  for (const project of projects) {
    // A corrupt project must not make a neighbouring project's total appear 0.
    try { result.set(project.id, financialPosition(project, bySource.get(project.id) || [], byEntry.get(project.id) || [], rates.get(project.id) || new Map())); }
    catch { result.set(project.id, null); }
  }
  return result;
}
function emptyQA(state) { return { state, completionPercent: null, acceptedTasks: null, applicableTasks: null, naApprovedTasks: null, overdueTasks: null, openIssues: null, gates: [], stages: [] }; }
function validWorkspace(row) {
  const w = row?.workspace, object = value => value && typeof value === "object" && !Array.isArray(value);
  if (!object(w) || w.projectId !== row.project_id || w.version !== row.version || !Number.isSafeInteger(w.version) || w.version < 0 || w.templateVersion !== TEMPLATE_VERSION || !["BDAR", "NON_BAM"].includes(w.projectType)) return false;
  if (![w.tasks, w.gates, w.issues, w.plans, w.governance, w.release].every(object) || !Array.isArray(w.acknowledgements) || Object.keys(w.tasks).length !== taskDefinitions.length) return false;
  const item = (value, id) => object(value) && value.id === id && QA_STATUSES.has(value.status) && Number.isSafeInteger(value.version) && value.version > 0;
  return taskDefinitions.every(def => item(w.tasks[def.id], def.id)) && GATES.every(def => item(w.gates[def.id], def.id));
}
function projectQA(rows, now, actor) {
  if (rows.length > 1) return emptyQA("unavailable");
  const row = rows[0];
  if (!row) return emptyQA("not_configured");
  if (!validWorkspace(row)) return emptyQA("unavailable");
  try {
    const w = row.workspace, summary = summariseQA(w, now);
    return { state: "configured", completionPercent: summary.completionPercent, acceptedTasks: summary.acceptedTasks, applicableTasks: summary.applicableTasks, naApprovedTasks: summary.naApprovedTasks, overdueTasks: summary.overdueTasks, openIssues: Object.values(w.issues).filter(issue => !issue.verifiedAt).length,
      gates: GATES.map(def => { const gate = w.gates[def.id]; return { id: def.id, label: def.title, status: gate.status, current: actor !== null && currentGateApproval(w, def.id, now, actor) && gateBlockers(w, def.id, now, null, actor).length === 0 }; }),
      stages: summary.stages.map(stage => ({ id: stage.id, title: stage.title, completionPercent: Math.round(stage.accepted / Math.max(1, stage.applicable) * 100), accepted: stage.accepted, applicable: stage.applicable, total: stage.total, naApproved: stage.naApproved })) };
  } catch { return emptyQA("unavailable"); }
}
async function readQA(admin, ids) {
  // Workspace has project_id as its key, not an id column.
  const rows = await pages(() => admin.from("project_qa_workspaces").select("project_id,version,workspace").in("project_id", ids).order("project_id"));
  // Keep raw workspaces private until the independently loaded current team is known.
  return grouped(rows);
}

export async function loadStaffProjectOverview(access, query, visibility, directory, now) {
  let base = access.admin.from("projects").select(PROJECT_COLUMNS, query.projectId ? undefined : { count: "exact" }).eq("status", "active").is("deleted_at", null);
  if (query.projectId) base = base.eq("id", query.projectId);
  else if (query.searchPattern) base = base.ilike("name", query.searchPattern);
  const response = await base.order("name", { ascending: true }).order("id", { ascending: true }).limit(query.projectId ? 1 : query.limit).range(query.projectId ? 0 : query.offset, query.projectId ? 0 : query.offset + query.limit - 1);
  const projects = collection(response);
  if (query.projectId && !projects.length) throw new StaffProjectOverviewError("PROJECT_NOT_FOUND", "Project not found.", 404);
  if (!query.projectId && (!Number.isSafeInteger(response.count) || response.count < 0)) throw unavailable();
  const ids = projects.map(project => project.id);
  if (!ids.length) return { projects: [], pagination: { offset: query.offset, limit: query.limit, total: response.count, hasMore: false }, visibility, canEdit: false, updatedAt: now };
  const [inputs, financials, qa, schedule] = await Promise.all([
    readTeamInputs(access.admin, ids, !!query.projectId && visibility.activities),
    visibility.tracker ? attempt(() => readFinancials(access.admin, projects)) : { ready: false, value: null },
    visibility.qa ? attempt(() => readQA(access.admin, ids)) : { ready: false, value: null },
    query.projectId && visibility.activities ? attempt(() => projectRows(access.admin, "project_schedule_items", "id,project_id,sort_order,title,start_date,end_date,milestone,progress_percent,status,is_active", ids, q => q.eq("is_active", true))) : { ready: false, value: null },
  ]);
  const activeUserIds = directory.map(person => person.id);
  const summaries = projects.map(project => {
    const team = projectTeam(project, inputs, directory, access.user.id);
    const qaActor = team === null ? null : { id: access.user.id, isAdmin: false, projectMemberIds: team.map(person => person.id), activeUserIds };
    const summary = { id: project.id, name: text(project.name), clientName: text(project.client_name), description: text(project.description), startDate: project.start_date ?? null, endDate: project.end_date ?? null, status: "active", updatedAt: project.updated_at ?? null, isTeamMember: !!team?.some(person => person.isMe), teamCount: team === null ? null : team.length, financials: financials.value?.get(project.id) ?? null, qa: visibility.qa ? qa.ready ? projectQA(qa.value.get(project.id) || [], now, qaActor) : emptyQA("unavailable") : emptyQA("hidden") };
    if (!query.projectId) return summary;
    return { ...summary, team: team || [], activities: visibility.activities ? projectActivities(project.id, inputs, directory, access.user.id) : [], schedule: visibility.activities && schedule.ready ? schedule.value.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id.localeCompare(b.id)).map(row => ({ id: row.id, title: text(row.title), startDate: row.start_date ?? null, endDate: row.end_date ?? null, status: text(row.status), progressPercent: percent(row.progress_percent), milestone: row.milestone === true })) : [], availability: { team: team === null ? "unavailable" : "ready", activities: !visibility.activities ? "hidden" : inputs.activitiesReady ? "ready" : "unavailable", schedule: !visibility.activities ? "hidden" : schedule.ready ? "ready" : "unavailable", financials: !visibility.tracker ? "hidden" : summary.financials === null ? "unavailable" : "ready" } };
  });
  return { ...(query.projectId ? { project: summaries[0] } : { projects: summaries, pagination: { offset: query.offset, limit: query.limit, total: response.count, hasMore: query.offset + projects.length < response.count } }), visibility, canEdit: false, updatedAt: now };
}
