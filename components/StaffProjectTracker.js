"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileClock,
  ListChecks,
  Loader2,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  TrendingUp,
  UserRound,
} from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import WorkspaceNav from "./WorkspaceNav";
import { staffProjectCardLabels } from "../lib/staffProjectAssignmentSummary";
import { staffAllocationMatchesCategory as allocationMatchesCategory, staffBudgetEntryPeriodError as budgetEntryPeriodError, budgetPeriodLabel, budgetSourceMatchesDate, hasBudgetPeriod, staffMissingBudgetMessage as missingBudgetMessage, selectStaffBudgetForDate as selectBudgetForDate } from "../lib/projectBudgetPeriods";
import { STANDARD_WORK_CATEGORIES } from "../lib/projectWorkCategories";
import { trackerCustomColumns, requiredTrackerCustomFieldErrors } from "../lib/projectTrackerCustomFields";
import CustomField from "./StaffTrackerCustomField";
import { signalProjectSourceChange } from "../lib/projectSourceSignals";

const STATUS = {
  not_commenced: { label: "Not yet commenced", tone: "not-commenced" },
  active: { label: "Active", tone: "active" },
  need_info: { label: "Information required", tone: "need-info" },
  paused_other: { label: "Paused", tone: "paused" },
  qa_review: { label: "In QA review", tone: "qa-review" },
  completed: { label: "Completed", tone: "completed" },
};

const TABS = [
  { id: "overview", label: "Overview", Icon: TrendingUp },
  { id: "budget", label: "Budget allocation", Icon: ClipboardList },
  { id: "entry", label: "Add timesheet entry", Icon: Plus },
  { id: "history", label: "Your timesheets", Icon: FileClock },
  { id: "projectHistory", label: "Project timesheet history", Icon: FileClock },
  { id: "activities", label: "Work activities", Icon: ListChecks },
];

const TRACKER_LOCATION_KEY = "ec-staff-project-tracker-location";

function readTrackerLocation() {
  if (typeof window === "undefined") return { projectId: "", activeTab: "overview" };
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(TRACKER_LOCATION_KEY) || "null");
    const activeTab = TABS.some((tab) => tab.id === saved?.activeTab) ? saved.activeTab : "overview";
    const legacyProjectId = window.localStorage.getItem("ec-staff-tracker-selected-id") || "";
    return { projectId: saved?.projectId || legacyProjectId, activeTab };
  } catch {
    return { projectId: "", activeTab: "overview" };
  }
}

function writeTrackerLocation(projectId, activeTab) {
  if (typeof window === "undefined" || !projectId) return;
  try {
    window.sessionStorage.setItem(TRACKER_LOCATION_KEY, JSON.stringify({ projectId, activeTab }));
    window.localStorage.setItem("ec-staff-tracker-selected-id", projectId);
  } catch {}
}

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}

function formatCurrency(value) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "—";
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    maximumFractionDigits: 0,
  }).format(Number(value));
}

function formatHours(value) {
  return value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? "—" : `${Number(value).toFixed(1)} h`;
}

function normaliseActivity(row) {
  return {
    id: row?.id || "",
    projectId: row?.projectId || row?.project_id || "",
    title: row?.title || "Untitled activity",
    detail: row?.detail || "",
    taskCategory: row?.taskCategory || row?.task_category || "",
    budgetHours: row?.budgetHoursTbc === true || row?.budget_hours_tbc === true ? null : row?.budgetHours ?? row?.budget_hours ?? null,
    dueDate: row?.dueDate || row?.due_date || null,
    status: row?.status || "not_commenced",
    acceptanceStatus: row?.acceptanceStatus || row?.acceptance_status || "",
    progressPercent: Number(row?.progressPercent ?? row?.progress_percent ?? 0),
    pauseReason: row?.pauseReason || row?.pause_reason || "",
    staffName: row?.staffName || row?.staff_name || "Unassigned",
    staffUserId: row?.staffUserId || row?.staff_user_id || "",
    isMine: row?.isMine === true || row?.is_mine === true,
    locked: row?.locked === true,
  };
}

function blankForm(project) {
  return selectBudgetForDate(project, {
    projectId: project?.id || "",
    activityId: "",
    sourceId: "",
    allocationId: "",
    workDate: localToday(),
    category: "",
    information: "",
    hours: "",
    status: "not_commenced",
    notableIssues: "",
    customData: {},
  });
}

function allocationRows(project, board) {
  if (board?.allocations?.length) return board.allocations;
  return (project?.sources || []).flatMap((source) =>
    (source.allocations || []).map((allocation) => ({
      id: allocation.id,
      code: allocation.allocation_code,
      name: allocation.allocation_name,
      budgetHours: Number(allocation.allocation_hours || 0),
      hoursConsumed: Number(allocation.hours_consumed || 0),
      hoursRemaining: Number(allocation.allocation_hours || 0) - Number(allocation.hours_consumed || 0),
    })),
  );
}

function completionFor(activities) {
  if (!activities.length) return 0;
  return Math.round((activities.reduce((total, item) => total + Math.max(0, Math.min(100, Number(item.progressPercent || 0))), 0) / activities.length) * 10) / 10;
}

function selectTrackerProject(projects, entryProjects, { currentId = "", requestedId = "", savedId = "" } = {}) {
  const requested = projects.find((project) => project.id === requestedId);
  // An explicit link is not permission to substitute another project when its
  // controlled tracker is hidden, unlocked, removed or otherwise unavailable.
  // A subsequent deliberate sidebar selection may still open that other work.
  if (requestedId && !requested && (!currentId || currentId === requestedId)) return null;
  return entryProjects.find((project) => project.id === currentId)
    || requested
    || entryProjects.find((project) => project.id === savedId)
    || projects[0]
    || entryProjects[0]
    || null;
}

function projectDeliveryStatus(activities) {
  if (!activities.length) return "Not yet commenced";
  if (activities.every((activity) => activity.status === "completed")) return "Completed";
  if (activities.some((activity) => activity.status === "active" || activity.status === "qa_review")) return "Active";
  if (activities.some((activity) => activity.status === "need_info" || activity.status === "paused_other")) return "Needs attention";
  return "Not yet commenced";
}

export default function StaffProjectTracker({ embedded = false, initialProjectId = "", initialTab = "" }) {
  const { session } = useAuth();
  const sessionUserId = session?.user?.id || "";
  const accessTokenRef = useRef(session?.access_token || "");
  useEffect(() => {
    accessTokenRef.current = session?.access_token || "";
  }, [session?.access_token]);
  const [projects, setProjects] = useState([]);
  const [entryProjects, setEntryProjects] = useState([]);
  const [entries, setEntries] = useState([]);
  const [assignedActivities, setAssignedActivities] = useState([]);
  const [ownActivitiesForSummary, setOwnActivitiesForSummary] = useState(null);
  const [trackerSummaryAvailable, setTrackerSummaryAvailable] = useState(false);
  const [form, setForm] = useState(() => blankForm(null));
  const [boardState, setBoard] = useState(null);
  const [boardErrorState, setBoardError] = useState(null);
  const boardRequestRef = useRef(0);
  const boardScopeRef = useRef(null);
  // Hide the previous scope during render, before the next loading effect runs.
  boardScopeRef.current = { projectId: form.projectId, actorId: sessionUserId };
  const board = boardState?.projectId === form.projectId && boardState?.actorId === sessionUserId ? boardState.data : null;
  const boardError = boardErrorState?.projectId === form.projectId && boardErrorState?.actorId === sessionUserId ? boardErrorState.message : "";
  const [customFieldErrors, setCustomFieldErrors] = useState({});
  const [activeTab, setActiveTab] = useState(() => TABS.some((tab) => tab.id === initialTab) ? initialTab : readTrackerLocation().activeTab);
  const [activityDrafts, setActivityDrafts] = useState({});
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [boardLoading, setBoardLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingEntry, setEditingEntry] = useState(null);
  const [activitySavingId, setActivitySavingId] = useState("");
  const [ownHistoryLimit, setOwnHistoryLimit] = useState(100);
  const [teamHistoryLimit, setTeamHistoryLimit] = useState(250);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [activityWarning, setActivityWarning] = useState(null);
  const activityMutationRef = useRef(false);

  // Own imported history is reviewable even without an approved allocation or
  // locked tracker. This does not establish team-board access or new-entry rights.
  const historyProjects = useMemo(() => {
    const byId = new Map();
    entries.filter((entry) => entry.budgetAssignment === "unassigned").forEach((entry) => {
      if (projects.some((project) => project.id === entry.projectId) || entryProjects.some((project) => project.id === entry.projectId)) return;
      if (!byId.has(entry.projectId)) byId.set(entry.projectId, { id: entry.projectId, name: entry.projectName, isAssigned: false, historyOnly: true, sources: [], template: { category_options: [], column_definitions: [] } });
      const options = byId.get(entry.projectId).template.category_options;
      if (entry.category && !options.includes(entry.category)) options.push(entry.category);
    });
    return [...byId.values()];
  }, [entries, projects, entryProjects]);
  const editingUnassigned = editingEntry?.budgetAssignment === "unassigned";

  // Supabase refreshes the access token when a hidden browser tab becomes
  // visible. Keep the latest token in a ref so authentication stays current,
  // without changing the loading callbacks and blanking the tracker on return.
  const headers = useCallback(
    () => ({ "Content-Type": "application/json", Authorization: `Bearer ${accessTokenRef.current}` }),
    [],
  );

  const selected = useMemo(
    () => projects.find((project) => project.id === form.projectId) || null,
    [projects, form.projectId],
  );
  const entryProject = useMemo(
    () => {
      const project = entryProjects.find((item) => item.id === form.projectId) || selected || historyProjects.find((item) => item.id === form.projectId);
      if (!project || !editingEntry?.budgetSource || editingEntry.projectId !== project.id) return project;
      // Only the caller's saved source/allocation metadata is added for editing;
      // a closed source is not added to the new-entry picker or other projects.
      const historical = editingEntry.budgetSource;
      const sources = project.sources || [];
      const existing = sources.find((source) => source.id === historical.id);
      return { ...project, sources: existing
        ? sources.map((source) => source.id !== historical.id ? source : { ...source, allocations: [...(source.allocations || []), ...(historical.allocations || []).filter((allocation) => !source.allocations?.some((item) => item.id === allocation.id)).map((allocation) => ({ ...allocation, historicalOnly: true }))] })
        : [...sources, { ...historical, allocations: (historical.allocations || []).map((allocation) => ({ ...allocation, historicalOnly: true })) }] };
    },
    [entryProjects, selected, historyProjects, form.projectId, editingEntry],
  );
  const detailProject = selected || entryProject;
  const explicitProjectUnavailable = Boolean(initialProjectId && !projects.some((project) => project.id === initialProjectId) && !form.projectId);
  const availableSources = useMemo(() => (entryProject?.sources || []).filter((source) => budgetSourceMatchesDate(source, form.workDate)), [entryProject, form.workDate]);
  const selectedSource = useMemo(
    () => entryProject?.sources?.find((source) => source.id === form.sourceId) || null,
    [entryProject, form.sourceId],
  );
  const selectedAllocation = useMemo(
    () => selectedSource?.allocations?.find((allocation) => allocation.id === form.allocationId) || null,
    [selectedSource, form.allocationId],
  );
  const retainHistoricalAssignment = Boolean(editingEntry && form.category === editingEntry.category && form.sourceId === editingEntry.sourceId && form.allocationId === editingEntry.allocationId);
  const periodSelectionError = !entryProject || editingUnassigned ? "" : !selectedSource || !selectedAllocation
    ? missingBudgetMessage(entryProject, form.workDate, selectedSource, form.category)
    : budgetEntryPeriodError(selectedSource, form.workDate, selectedAllocation, form.category, { retainHistorical: retainHistoricalAssignment });
  useEffect(() => {
    if (!entryProject || editingUnassigned) return;
    setForm((current) => {
      const originalSource = entryProject.sources?.find((source) => source.id === editingEntry?.sourceId);
      const originalPeriod = current.workDate === editingEntry?.workDate || (hasBudgetPeriod(originalSource) && budgetSourceMatchesDate(originalSource, current.workDate)) || (originalSource && !hasBudgetPeriod(originalSource) && budgetSourceMatchesDate(originalSource, current.workDate));
      const preserve = Boolean(editingEntry && originalPeriod && current.category === editingEntry.category && current.sourceId === editingEntry.sourceId && (current.allocationId === editingEntry.allocationId || !current.allocationId));
      const next = selectBudgetForDate(entryProject, current, { preserve });
      return next.sourceId === current.sourceId && next.allocationId === current.allocationId && next.category === current.category ? current : next;
    });
  }, [entryProject, form.workDate, form.category, editingEntry, editingUnassigned]);
  const staffName = session?.user?.user_metadata?.full_name || session?.user?.email || "Signed-in staff member";

  const loadBoard = useCallback(async (projectId) => {
    const actorId = sessionUserId;
    if (boardScopeRef.current?.projectId !== projectId || boardScopeRef.current?.actorId !== actorId) return;
    const generation = ++boardRequestRef.current;
    const isCurrent = () => generation === boardRequestRef.current && boardScopeRef.current?.projectId === projectId && boardScopeRef.current?.actorId === actorId;
    setBoard(null);
    setBoardError(null);
    if (!accessTokenRef.current || !projectId || !actorId) {
      setBoardLoading(false);
      return;
    }
    setBoardLoading(true);
    try {
      const response = await fetch(`/api/project-tracker-entries?projectId=${encodeURIComponent(projectId)}`, { headers: headers(), cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!isCurrent()) return;
      if (!response.ok || !body.board || body.board.available === false) throw new Error(body.error || "The selected project's board is unavailable. Try again.");
      setBoard({ projectId, actorId, data: body.board });
    } catch (boardReadError) {
      if (!isCurrent()) return;
      setBoardError({ projectId, actorId, message: boardReadError.message || "The selected project's board could not load. Try again." });
    } finally {
      if (isCurrent()) setBoardLoading(false);
    }
  }, [headers, sessionUserId]);

  const load = useCallback(async () => {
    if (!accessTokenRef.current || !sessionUserId) return;
    setLoading(true);
    setError("");
    setTrackerSummaryAvailable(false);
    setOwnActivitiesForSummary(null);
    try {
      const [trackerResponse, activitiesResponse] = await Promise.all([
        fetch("/api/project-tracker-entries", { headers: headers(), cache: "no-store" }),
        // An activity-service failure must not discard authoritative card
        // counts returned successfully by the tracker service.
        fetch("/api/my-activities", { headers: headers(), cache: "no-store" }).catch(() => null),
      ]);
      const trackerBody = await trackerResponse.json().catch(() => ({}));
      const activitiesBody = await activitiesResponse?.json().catch(() => ({}));
      if (!trackerResponse.ok) throw new Error(trackerBody.error || "Could not load your Project Tracker.");
      if (!Array.isArray(trackerBody.eligibleProjects)) throw new Error("Could not load your project assignment summaries.");
      const nextProjects = trackerBody.eligibleProjects || [];
      const nextEntryProjects = trackerBody.entryProjects || nextProjects;
      setProjects(nextProjects);
      setEntryProjects(nextEntryProjects);
      setEntries(trackerBody.entries || []);
      setTrackerSummaryAvailable(true);
      const ownActivities = activitiesResponse?.ok && !activitiesBody?.error && Array.isArray(activitiesBody?.activities)
        ? activitiesBody.activities.map(normaliseActivity)
        : null;
      setOwnActivitiesForSummary(ownActivities);
      // This list remains actionable only after individual acceptance; pending
      // card counts do not enter the timesheet dropdown or progress workflow.
      setAssignedActivities((ownActivities || [])
        .filter((activity) => ["accepted", "actioned"].includes(activity.acceptanceStatus)));
      if (ownActivities === null) setError(activitiesBody?.error || "Your work activities are unavailable. Project assignment counts use the tracker summary where available.");
      setReady(Boolean(trackerBody.ready));
      setForm((current) => {
        return blankForm(selectTrackerProject(nextProjects, nextEntryProjects, {
          currentId: current.projectId,
          requestedId: initialProjectId,
          savedId: readTrackerLocation().projectId,
        }));
      });
    } catch (loadError) {
      setError(loadError.message || "Could not load your Project Tracker.");
      setAssignedActivities([]);
    } finally {
      setLoading(false);
    }
  }, [headers, initialProjectId, sessionUserId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    loadBoard(form.projectId);
    return () => { boardRequestRef.current += 1; };
  }, [loadBoard, form.projectId]);
  useEffect(() => { setCustomFieldErrors({}); }, [form.projectId]);
  useEffect(() => {
    if (!form.projectId && historyProjects.length && !initialProjectId) setForm(blankForm(historyProjects[0]));
    if (detailProject?.historyOnly && !editingEntry && activeTab !== "history") setActiveTab("history");
    else if (detailProject?.isAssigned === false && !["entry", "history"].includes(activeTab)) setActiveTab("entry");
  }, [activeTab, detailProject?.isAssigned, detailProject?.historyOnly, editingEntry, form.projectId, historyProjects, initialProjectId]);
  useEffect(() => { setOwnHistoryLimit(100); setTeamHistoryLimit(250); }, [form.projectId]);
  useEffect(() => {
    writeTrackerLocation(form.projectId, activeTab);
  }, [form.projectId, activeTab]);

  const setProject = (projectId) => {
    const project = projects.find((item) => item.id === projectId) || historyProjects.find((item) => item.id === projectId);
    boardRequestRef.current += 1;
    setBoard(null);
    setBoardError(null);
    setForm(blankForm(project));
    setEditingEntry(null);
    setActiveTab(project?.historyOnly ? "history" : "overview");
    setActivityDrafts({});
    writeTrackerLocation(projectId, "overview");
  };

  const setField = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const projectActivities = useMemo(
    () => assignedActivities.filter((activity) => activity.projectId === form.projectId),
    [assignedActivities, form.projectId],
  );
  const allProjectActivities = useMemo(
    () => (board?.activities || []).map(normaliseActivity),
    [board?.activities],
  );
  const visibleProjectActivities = allProjectActivities.length
    ? allProjectActivities
    : projectActivities.map((activity) => ({ ...activity, isMine: true }));
  const allProjectCompletion = completionFor(allProjectActivities);
  const mineCompletion = completionFor(projectActivities);
  const rows = useMemo(() => allocationRows(selected, board), [selected, board]);
  const projectFinancials = selected?.financials || null;
  // An unavailable value is not an allocation sum or zero. Use the board only
  // when the project summary itself is absent, never to replace a known null.
  const totalBudgetHours = projectFinancials ? projectFinancials.budgetHours : board?.totals?.budgetHours ?? null;
  const totalConsumedHours = projectFinancials ? projectFinancials.usedHours : board?.totals?.hoursConsumed ?? null;
  const totalRemainingHours = projectFinancials ? projectFinancials.remainingHours : board?.totals?.hoursRemaining ?? null;
  const myHistory = entries.filter((entry) => entry.projectId === form.projectId);
  // `board.entries` is separately server-authorised for the selected project:
  // it includes the team’s time records but never editable controls, rates,
  // allocation dollars, costs, or any project the signed-in staff member is not
  // allocated to. Staff can therefore see delivery context without gaining an
  // administrator editing path or broader timesheet access.
  const projectTimesheetHistory = board?.entries || [];
  const projectDeliverables = (selected?.sources || []).map((source) => source.source_name).filter(Boolean);

  const submit = async () => {
    if (periodSelectionError) {
      setError(periodSelectionError);
      return;
    }
    if (!entryProject || (!editingUnassigned && (!selectedSource || !selectedAllocation)) || (entryProject.historyOnly && !editingEntry)) {
      setError("Choose a project budget source and allocation.");
      return;
    }
    if (!form.workDate || !form.category || !form.information.trim() || !form.hours || !form.status) {
      setError("Complete work date, category, activity information, hours and status.");
      return;
    }
    const fieldErrors = editingUnassigned ? {} : requiredTrackerCustomFieldErrors(trackerCustomColumns(entryProject.template), form.customData);
    setCustomFieldErrors(fieldErrors);
    if (Object.keys(fieldErrors).length) {
      setError("Complete the required custom fields shown below.");
      document.getElementById(`st-custom-${Object.keys(fieldErrors)[0]}`)?.focus();
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/project-tracker-entries", {
        method: editingEntry ? "PATCH" : "POST",
        headers: headers(),
        body: JSON.stringify({
          id: editingEntry?.id,
          projectId: form.projectId,
          sourceId: editingUnassigned ? null : form.sourceId,
          allocationId: editingUnassigned ? null : form.allocationId,
          activityId: form.activityId || undefined,
          workDate: form.workDate,
          activityCategory: form.category,
          activityInformation: form.information,
          hours: form.hours,
          status: form.status,
          notableIssues: form.notableIssues,
          customData: form.customData,
          entryContext: entryProject.isAssigned === false ? "other_project" : "assigned_project",
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `Could not ${editingEntry ? "correct" : "save"} the Project Tracker entry.`);
      setEditingEntry(null);
      setForm(blankForm(entryProject));
      await Promise.all([loadBoard(form.projectId), load()]);
      setMessage(editingEntry ? "Timesheet correction saved. The original and corrected values are retained in the audit trail." : entryProject.isAssigned === false ? "Ad hoc project time saved. It has been recorded against a controlled allocation and retained in the audit trail." : "Timesheet entry saved. Your hours, work status and the project schedule have been updated.");
      setTimeout(() => setMessage(""), 4500);
    } catch (saveError) {
      setError(saveError.message || `Could not ${editingEntry ? "correct" : "save"} the Project Tracker entry.`);
    } finally {
      setSaving(false);
    }
  };

  const editEntry = (entry) => {
    const project = entryProjects.find((item) => item.id === entry.projectId) || projects.find((item) => item.id === entry.projectId) || historyProjects.find((item) => item.id === entry.projectId);
    if (!project) {
      setError("This project is no longer available for time entry. Ask the Project Manager to restore the controlled tracker settings if needed.");
      return;
    }
    setForm({
      ...blankForm(project),
      projectId: entry.projectId,
      sourceId: entry.budgetAssignment === "unassigned" ? null : entry.sourceId || project.sources?.[0]?.id || "",
      allocationId: entry.budgetAssignment === "unassigned" ? null : entry.allocationId || project.sources?.[0]?.allocations?.[0]?.id || "",
      activityId: entry.activityId || "",
      workDate: entry.workDate || localToday(),
      category: entry.category || "",
      information: entry.information || "",
      hours: entry.hours ?? "",
      status: entry.status || "not_commenced",
      notableIssues: entry.notableIssues || "",
      customData: entry.customData || {},
    });
    setEditingEntry(entry);
    setActiveTab("entry");
    setError("");
    setMessage("Editing your saved entry. Saving keeps the original and corrected values in the audit trail.");
  };

  const cancelEdit = () => {
    setEditingEntry(null);
    setForm(blankForm(selected || entryProjects[0]));
    setActiveTab("history");
  };

  const draftFor = (activity) => activityDrafts[activity.id] || {
    status: activity.status || "not_commenced",
    progressPercent: String(activity.progressPercent ?? 0),
    note: activity.pauseReason || "",
  };

  const setActivityDraft = (activity, field, value) => {
    setActivityDrafts((current) => ({ ...current, [activity.id]: { ...draftFor(activity), [field]: value } }));
  };

  const saveActivityStatus = async (activity) => {
    if (activityMutationRef.current) return;
    const actorId = sessionUserId;
    const draft = draftFor(activity);
    if (draft.status === "paused_other" && !String(draft.note || "").trim()) {
      setError("Add a short reason before pausing an activity.");
      return;
    }
    activityMutationRef.current = true;
    setActivitySavingId(activity.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/my-activities?id=${activity.id}`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({
          status: draft.status,
          progressPercent: draft.status === "completed" ? 100 : draft.progressPercent,
          responseNote: draft.status === "paused_other" ? draft.note : "",
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (boardScopeRef.current?.actorId !== actorId) return;
      if (!response.ok) throw new Error(body.error || "Could not update this work activity.");
      if (!body.activity?.id || body.activity.id !== activity.id || !body.activity.status || body.saved === false || body.error) {
        throw new Error("The saved work activity could not be confirmed. Refresh before trying again.");
      }
      const updated = normaliseActivity(body.activity);
      const reconcile = (item) => item.id === updated.id ? { ...item, ...updated } : item;
      setAssignedActivities((current) => current.map(reconcile));
      setOwnActivitiesForSummary((current) => current?.map(reconcile) ?? current);
      setBoard((current) => current?.actorId === actorId ? { ...current, data: { ...current.data, activities: (current.data.activities || []).map((item) => item.id === updated.id ? { ...item, ...body.activity, ...updated } : item) } } : current);
      setActivityDrafts((current) => ({ ...current, [activity.id]: { status: updated.status, progressPercent: String(updated.progressPercent), note: updated.pauseReason || "" } }));
      const warnings = [body.history_warning || body.history_recorded === false ? "some or all status history could not be confirmed; do not repeat the activity change to recreate history" : "",
        body.schedule_warning ? "the linked schedule could not be refreshed" : "",
        body.event_warning ? "the portal notification could not be confirmed" : "",
        body.notification_read_warning ? "the pending notification could not be marked read" : ""].filter(Boolean);
      setActivityWarning({ actorId, text: warnings.length ? `Work activity saved, but: ${warnings.join(" · ")}.` : "" });
      setMessage("Work activity saved.");
      const projectId = updated.projectId || activity.projectId;
      signalProjectSourceChange(projectId ? `/api/projects/${projectId}/activities` : "/api/my-activities");
      // Re-read projections only; a missing history/delivery follow-up is never
      // repaired by replaying this confirmed activity mutation.
      void loadBoard(form.projectId);
    } catch (statusError) {
      if (boardScopeRef.current?.actorId === actorId) setError(statusError.message || "Could not update this work activity.");
    } finally {
      activityMutationRef.current = false;
      if (boardScopeRef.current?.actorId === actorId) setActivitySavingId("");
    }
  };

  if (loading) {
    return <main className={`staff-tracker ${embedded ? "st-embedded" : ""}`}><div className="st-loading"><Loader2 size={18} className="spin" /> Loading your Project Tracker…</div></main>;
  }

  return (
    <main className={`staff-tracker st-portal-layout ${embedded ? "st-embedded" : ""}`} aria-label="Staff Project Tracker">
      {!embedded ? (
        <header className="st-hero">
          <WorkspaceNav audience="staff" />
          <span><ClipboardList size={14} /> Ecology Consulting · staff project tracker</span>
          <h1>Project Tracker</h1>
          <p>View the delivery position for projects assigned to you, update your work activities, and record timesheet entries.</p>
        </header>
      ) : null}

      {!ready ? <div className="st-notice"><AlertCircle size={17} /><span>Your Project Tracker becomes available once your active project allocation and staff tracker template are confirmed.</span></div> : null}
      {explicitProjectUnavailable ? <div className="st-notice" role="status"><AlertCircle size={17} /><span>The selected project's controlled tracker is unavailable to you. It may not be enabled or your assignment may have changed. No other project has been opened automatically. Choose another assigned project or <a href="/staff/projects">return to the project overview</a>.</span></div> : null}
      {error ? <div className="st-error" role="alert"><AlertCircle size={16} /> {error}</div> : null}
      {message ? <div className="st-success" role="status"><CheckCircle2 size={16} /> {message}</div> : null}
      {activityWarning?.actorId === sessionUserId && activityWarning.text ? <div className="st-notice" role="status"><AlertCircle size={16} /> {activityWarning.text}</div> : null}
      {selected && boardError ? <div className="st-error" role="alert"><AlertCircle size={16} /><span>{boardError}</span><button type="button" className="st-edit-entry" onClick={() => loadBoard(form.projectId)}>Retry project board</button></div> : null}

      {!projects.length && !entryProjects.length && !historyProjects.length ? (
        <div className="st-empty"><ClipboardList size={22} /><strong>No Project Tracker is available yet</strong><span>When an active project has a staff-visible tracker and controlled allocation, it will appear here.</span></div>
      ) : (
        <div className="st-project-layout">
          <aside className="st-project-list" aria-label="My active projects">
            <div className="st-list-head"><span>My active projects</span><b>{projects.length}</b></div>
            {projects.map((project) => {
              const isSelected = project.id === selected?.id;
              const cardLabels = staffProjectCardLabels(project, ownActivitiesForSummary, trackerSummaryAvailable);
              return (
                <button key={project.id} type="button" className={`st-project-select ${isSelected ? "selected" : ""}`} onClick={() => setProject(project.id)}>
                  <span className="st-project-select-kicker">Assigned project</span>
                  <strong>{project.name}</strong>
                  <small className="st-project-assigned-count">{cardLabels.assigned}</small>
                  <small className="st-project-awaiting-response">{cardLabels.awaitingResponse}</small>
                  <small className="st-project-personal-hours">{cardLabels.allocation}</small>
                </button>
              );
            })}
            {historyProjects.map((project) => <button key={project.id} type="button" className={`st-project-select ${project.id === form.projectId ? "selected" : ""}`} onClick={() => setProject(project.id)}><span className="st-project-select-kicker">Own imported history only</span><strong>{project.name}</strong><small>No budget assignment · review your saved time</small></button>)}
            {!projects.length ? <p className="st-project-list-note">No allocated projects yet. Use <strong>Add timesheet entry</strong> to log genuine ad hoc time against an available controlled project.</p> : null}
          </aside>

          <section className="st-project-detail">
            {detailProject ? (
              <>
                <header className="st-project-heading">
                  <h2>{detailProject.name}</h2>
                  {!detailProject.historyOnly && detailProject.isAssigned !== false ? <a className="ec-btn ec-btn--neutral" href={`/staff/qa?projectId=${encodeURIComponent(detailProject.id)}`}>Internal QA</a> : null}
                </header>

                <nav className="st-detail-tabs" role="tablist" aria-label="Project Tracker sections">
                  {TABS.filter((tab) => detailProject.historyOnly ? tab.id === "history" || (Boolean(editingEntry) && tab.id === "entry") : detailProject.isAssigned !== false || ["entry", "history"].includes(tab.id)).map(({ id, label, Icon }) => <button key={id} type="button" role="tab" aria-selected={activeTab === id} className={activeTab === id ? "selected" : ""} onClick={() => setActiveTab(id)}><Icon size={15} /> {label}</button>)}
                </nav>

                {activeTab === "overview" ? (
                  <>
                    <section className="st-overview-metrics st-overview-financials" aria-label="Project delivery overview">
                      <div><span>Project delivery status</span><strong className={`st-delivery-status ${projectDeliveryStatus(allProjectActivities).toLowerCase().replaceAll(" ", "-")}`}>{projectDeliveryStatus(allProjectActivities)}</strong></div>
                      <div className="st-deliverable-summary"><span>Deliverable{projectDeliverables.length === 1 ? "" : "s"}</span><strong>{projectDeliverables.length ? projectDeliverables.join(" · ") : "Not recorded"}</strong></div>
                      <div><span>Accepted budget</span><strong>{formatCurrency(projectFinancials?.budget)}</strong></div>
                      <div><span>Actual spend</span><strong>{formatCurrency(projectFinancials?.actualSpend)}</strong></div>
                      <div className={projectFinancials?.remainingBudget != null && projectFinancials.remainingBudget < 0 ? "st-over" : ""}><span>Budget remaining</span><strong>{formatCurrency(projectFinancials?.remainingBudget)}</strong></div>
                      <div><span>Budget hours</span><strong>{formatHours(totalBudgetHours)}</strong></div>
                      <div><span>Actual hours</span><strong>{formatHours(totalConsumedHours)}</strong></div>
                      <div className={totalRemainingHours != null && totalRemainingHours < 0 ? "st-over" : ""}><span>Hours remaining</span><strong>{formatHours(totalRemainingHours)}</strong></div>
                      <div><span>Project completion</span><strong>{allProjectCompletion}%</strong></div>
                    </section>
                    {projectFinancials && [projectFinancials.budget, projectFinancials.actualSpend, projectFinancials.remainingBudget, totalBudgetHours, totalRemainingHours].some((value) => value == null) ? <p>Some financial information is unavailable. Please contact the Project Manager for an update.</p> : null}
                    <section className="st-section-card st-overview-card">
                      <div className="st-section-head"><div><span className="st-kicker"><TrendingUp size={13} /> Live delivery position</span><h3>Overview</h3></div>{boardLoading ? <Loader2 size={16} className="spin" /> : null}</div>
                      <div className="st-progress-line"><div><span>Project work activity completion</span><b>{allProjectCompletion}% complete</b></div><i><strong style={{ width: `${allProjectCompletion}%` }} /></i></div>
                      <div className="st-progress-line"><div><span>My allocated work activity completion</span><b>{mineCompletion}% complete</b></div><i><strong className="mine" style={{ width: `${mineCompletion}%` }} /></i></div>
                      <ul className="st-overview-list">
                        <li><CheckCircle2 size={15} /> {allProjectActivities.filter((activity) => activity.status === "completed").length} of {allProjectActivities.length} project activities completed</li>
                        <li><PlayCircle size={15} /> {projectActivities.filter((activity) => activity.status === "active").length} of your activities currently active</li>
                        <li><Clock3 size={15} /> {projectActivities.filter((activity) => activity.status === "not_commenced").length} of your activities not yet commenced</li>
                      </ul>
                    </section>
                  </>
                ) : null}

                {activeTab === "budget" ? (
                  <section className="st-section-card st-allocation-card">
                    <div className="st-section-head"><div><span className="st-kicker"><ClipboardList size={13} /> Controlled budget allocation</span><h3>Budget allocations</h3><p>Hour allocations are controlled by the Project Manager. They are shown here for planning only and cannot be edited in the Staff Portal.</p></div></div>
                    <div className="st-budget-summary">
                      <div><span>Budget hours</span><strong>{formatHours(totalBudgetHours)}</strong></div>
                      <div><span>Hours logged</span><strong>{formatHours(totalConsumedHours)}</strong></div>
                      <div className={totalRemainingHours != null && totalRemainingHours < 0 ? "st-over" : ""}><span>Hours remaining</span><strong>{formatHours(totalRemainingHours)}</strong></div>
                    </div>
                    {totalBudgetHours == null || totalRemainingHours == null ? <p>Project budget hours are unavailable. Please contact the Project Manager for an update.</p> : null}
                    <div className="st-table-wrap st-allocation-table">
                      <table>
                        <thead><tr><th>Budget allocation</th><th>Allocated hours</th><th>Hours used</th><th>Hours remaining</th><th>Progress</th></tr></thead>
                        <tbody>{rows.map((row) => {
                          const used = Number(row.hoursConsumed || 0);
                          const planned = Number(row.budgetHours || 0);
                          const remaining = planned - used;
                          const usedPercent = planned ? Math.min(100, Math.round((used / planned) * 100)) : 0;
                          return <tr key={row.id}><td><strong>{row.name}</strong><small>{row.code}</small></td><td>{planned.toFixed(1)} h</td><td>{used.toFixed(1)} h</td><td className={remaining < 0 ? "st-negative" : ""}>{remaining.toFixed(1)} h</td><td><div className="st-budget-bar"><i style={{ width: `${usedPercent}%` }} /></div>{usedPercent}%</td></tr>;
                        })}{!rows.length ? <tr><td colSpan={5} className="st-table-empty">No hour allocations have been configured for this project yet.</td></tr> : null}</tbody>
                      </table>
                    </div>
                  </section>
                ) : null}

                {activeTab === "entry" && (!entryProject?.historyOnly || editingEntry) ? (
                  <section className="st-section-card st-entry-card">
                    <div className="st-section-head"><div><span className="st-kicker">{editingEntry ? <Pencil size={13} /> : <Plus size={13} />} {editingEntry ? "Correct saved timesheet" : "New timesheet entry"}</span><h3>{editingEntry ? "Correct your recorded time" : "Record project activity"}</h3><p>{editingEntry ? "You can correct your own saved entry. The original and corrected values remain in the controlled audit trail." : "Save your actual hours against a controlled allocation. For work on an unassigned project, select Other active project and record general project work only."}</p></div><span className="st-template-lock"><CheckCircle2 size={14} /> Locked template</span></div>
                    {editingUnassigned ? <div className="st-ad-hoc-note"><AlertCircle size={15} /><span><strong>No budget assignment:</strong> this administrator-imported entry keeps its original assignment and import record. You cannot add new unassigned time or edit the project's budgets.</span></div> : entryProject?.isAssigned === false ? <div className="st-ad-hoc-note"><AlertCircle size={15} /><span><strong>Other active project:</strong> this is an ad hoc time entry. It cannot be linked to another staff member’s activity and is retained in the tracker audit trail for Project Manager review.</span></div> : null}
                    {periodSelectionError ? <div className="st-error" role="alert"><AlertCircle size={15} /> {periodSelectionError}</div> : null}
                    <div className="st-form-grid">
                      <label className="st-wide">Timesheet project<select value={form.projectId} disabled={Boolean(editingEntry)} onChange={(event) => { const project = entryProjects.find((item) => item.id === event.target.value); setForm((current) => selectBudgetForDate(project, { ...blankForm(project), workDate: current.workDate })); setEditingEntry(null); }}>{(editingEntry && entryProject && !entryProjects.some((project) => project.id === entryProject.id) ? [entryProject, ...entryProjects] : entryProjects).map((project) => <option key={project.id} value={project.id}>{project.historyOnly ? "Imported history · " : project.isAssigned ? "Assigned project · " : "Other active project · "}{project.name}</option>)}</select><small className="st-activity-hint">Other active projects are available for genuine ad hoc time only; they do not grant project-board or activity access.</small></label>
                      <label>Work date<input type="date" value={form.workDate} onChange={(event) => setField("workDate", event.target.value)} /></label>
                      <label>Staff member<span className="st-readonly"><UserRound size={13} /> {staffName}</span></label>
                      <label className="st-wide">Assigned project activity<select value={form.activityId} disabled={entryProject?.isAssigned === false || Boolean(editingEntry)} onChange={(event) => {
                        const activity = projectActivities.find((item) => item.id === event.target.value);
                        setForm((current) => ({ ...current, activityId: event.target.value, category: activity ? (STANDARD_WORK_CATEGORIES.includes(activity.taskCategory) ? activity.taskCategory : "") : current.category, allocationId: activity ? "" : current.allocationId, information: activity?.title || "", status: activity?.status || current.status }));
                      }}><option value="">General project work (not linked to an activity)</option>{entryProject?.isAssigned !== false ? projectActivities.map((activity) => <option key={activity.id} value={activity.id}>{activity.title}{activity.dueDate ? ` · Due ${formatDate(activity.dueDate)}` : ""}</option>) : null}</select><small className="st-activity-hint">Select a standard category when the assigned activity uses an older category. Use the Work activities tab to update a task without logging time.</small></label>
                      {editingUnassigned ? <label className="st-wide">Budget assignment<span className="st-readonly">No budget assignment (retained from import)</span></label> : <><label>Budget source<select value={form.sourceId} onChange={(event) => setForm((current) => selectBudgetForDate(entryProject, { ...current, sourceId: event.target.value, allocationId: "" }, { preferredSourceId: event.target.value }))}><option value="">Choose the work-date budget</option>{availableSources.map((source) => <option key={source.id} value={source.id}>{source.source_name} · {source.source_code}{budgetPeriodLabel(source) ? ` · ${budgetPeriodLabel(source)}` : " · Unrestricted"}</option>)}</select></label>
                      <label>Budget allocation<select value={form.allocationId} onChange={(event) => setField("allocationId", event.target.value)}><option value="">Choose matching allocation</option>{selectedSource?.allocations?.filter((allocation) => (editingEntry && form.sourceId === editingEntry.sourceId && form.category === editingEntry.category && allocation.id === editingEntry.allocationId) || !hasBudgetPeriod(selectedSource) || allocationMatchesCategory(allocation, form.category)).map((allocation) => <option key={allocation.id} value={allocation.id}>{allocation.allocation_name} · {allocation.allocation_code}{allocation.historicalOnly ? " · Original assignment" : ""}</option>)}</select></label></>}
                      <label>Activity category<select value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value, allocationId: editingUnassigned ? current.allocationId : "" }))}><option value="">Choose a category</option>{editingEntry?.category && !STANDARD_WORK_CATEGORIES.includes(editingEntry.category) ? <option value={editingEntry.category}>{editingEntry.category} · Original category</option> : null}{STANDARD_WORK_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}</select></label>
                      <label>Hours<input inputMode="decimal" type="number" min="0.1" max="24" step="0.1" value={form.hours} onChange={(event) => setField("hours", event.target.value)} placeholder="0.0" /></label>
                      <label>Work status<select value={form.status} className={`st-status-select ${STATUS[form.status]?.tone || ""}`} onChange={(event) => setField("status", event.target.value)}>{Object.entries(STATUS).map(([value, status]) => <option key={value} value={value}>{status.label}</option>)}</select></label>
                      <label className="st-wide">Activity information<textarea rows={3} value={form.information} onChange={(event) => setField("information", event.target.value)} placeholder="Describe the work completed or planned, including the relevant output, location, file or client matter." /></label>
                      <label className="st-wide">Notable issues<textarea rows={2} value={form.notableIssues} onChange={(event) => setField("notableIssues", event.target.value)} placeholder="Record constraints, risks, blocked work or decisions needed; leave blank if there are none." /></label>
                      {trackerCustomColumns(entryProject?.template).map((column) => <CustomField key={column.key} column={column} value={form.customData?.[column.key] ?? ""} error={customFieldErrors[column.key]} setValue={(value) => { setForm((current) => ({ ...current, customData: { ...current.customData, [column.key]: value } })); setCustomFieldErrors((current) => ({ ...current, [column.key]: "" })); }} />)}
                    </div>
                    <div className="st-entry-actions"><span className={`st-status-preview ${STATUS[form.status]?.tone || ""}`}>{form.status === "completed" ? <CheckCircle2 size={15} /> : form.status === "active" ? <PlayCircle size={15} /> : form.status === "paused_other" ? <PauseCircle size={15} /> : <Clock3 size={15} />} {STATUS[form.status]?.label}</span><div>{editingEntry ? <button type="button" className="st-cancel-edit" onClick={cancelEdit} disabled={saving}>Cancel</button> : null}<button type="button" onClick={submit} disabled={saving}>{saving ? <><Loader2 size={15} className="spin" /> Saving…</> : editingEntry ? <><Pencil size={15} /> Save correction</> : <><Plus size={15} /> Save timesheet entry</>}</button></div></div>
                  </section>
                ) : null}

                {activeTab === "history" ? (
                  <section className="st-section-card st-history">
                    <div className="st-section-head"><div><span className="st-kicker"><FileClock size={13} /> Your audit history</span><h3>Timesheet history</h3><p>Your saved Project Tracker entries for this project. You can edit your own entry; each correction preserves the original values in the audit trail.</p></div></div>
                    {myHistory.length ? <div className="st-table-wrap"><table><thead><tr><th>Date</th><th>Allocation</th><th>Activity</th><th>Hours</th><th>Status</th><th>Notable issues</th><th>Action</th></tr></thead><tbody>{myHistory.slice(0, ownHistoryLimit).map((entry) => <tr key={entry.id}><td>{formatDate(entry.workDate)}</td><td>{entry.allocation || "—"}</td><td><strong>{entry.category || "—"}</strong><small>{entry.information || ""}</small></td><td>{entry.hours ?? "—"} h</td><td><StatusPill status={entry.status} /></td><td>{entry.notableIssues || "—"}</td><td><button type="button" className="st-edit-entry" onClick={() => editEntry(entry)} disabled={entry.correctionAvailable === false}><Pencil size={12} /> Edit entry</button></td></tr>)}</tbody></table></div> : <div className="st-empty small"><FileClock size={18} /><span>You have not recorded a timesheet entry for this project yet.</span></div>}
                    {myHistory.length > ownHistoryLimit ? <button type="button" className="st-edit-entry" onClick={() => setOwnHistoryLimit((limit) => limit + 100)}>Show more of your entries ({myHistory.length - ownHistoryLimit} remaining)</button> : null}
                  </section>
                ) : null}

                {activeTab === "projectHistory" ? (
                  <section className="st-section-card st-history st-project-history">
                    <div className="st-section-head"><div><span className="st-kicker"><FileClock size={13} /> Read-only project record</span><h3>Project timesheet history</h3><p>Timesheets entered by everyone assigned to this project. This view is for delivery coordination only: entries cannot be edited here, and commercial rates, costs and profitability remain administrator-only.</p></div>{boardLoading ? <Loader2 size={16} className="spin" /> : null}</div>
                    {board?.totals?.unassignedCount ? <p>No budget assignment: {board.totals.unassignedCount} entries · {Number(board.totals.unassignedHours || 0).toFixed(2)} h. Included in overall hours, not individual allocation balances.</p> : null}
                    {boardLoading || boardError ? <p role="status">{boardLoading ? "Loading the selected project's timesheet history…" : "Project timesheet history is unavailable. Retry the project board above."}</p> : <>
                    {projectTimesheetHistory.length ? <div className="st-table-wrap"><table><thead><tr><th>Date</th><th>Staff member</th><th>Allocation</th><th>Activity</th><th>Hours</th><th>Status</th><th>Notable issues</th></tr></thead><tbody>{projectTimesheetHistory.slice(0, teamHistoryLimit).map((entry) => <tr key={entry.id}><td>{formatDate(entry.workDate)}</td><td><strong>{entry.staffName || "Team member"}</strong>{entry.isMine ? <small>Your entry</small> : null}</td><td>{entry.allocation || "—"}</td><td><strong>{entry.category || "—"}</strong><small>{entry.activityTitle || entry.information || ""}</small></td><td>{entry.hours ?? "—"} h</td><td><StatusPill status={entry.status} /></td><td>{entry.notableIssues || "—"}</td></tr>)}</tbody></table></div> : <div className="st-empty small"><FileClock size={18} /><span>No team timesheet entries have been recorded for this project yet.</span></div>}
                    </>}
                    {projectTimesheetHistory.length > teamHistoryLimit ? <button type="button" className="st-edit-entry" onClick={() => setTeamHistoryLimit((limit) => limit + 250)}>Show more project entries ({projectTimesheetHistory.length - teamHistoryLimit} remaining)</button> : null}
                  </section>
                ) : null}

                {activeTab === "activities" ? (
                  <section className="st-section-card st-work-activities">
                    <div className="st-section-head"><div><span className="st-kicker"><ListChecks size={13} /> Project delivery plan</span><h3>Work activities</h3><p>View all project activities and team assignments. You can update only work allocated to you; status history, schedule and notification feedback is shown after saving.</p></div></div>
                    {boardLoading || boardError ? <p role="status">{boardLoading ? "Loading project activities…" : "Project activities are unavailable. Retry the project board above."}</p> : <>
                    {visibleProjectActivities.length ? <div className="st-work-list">{visibleProjectActivities.map((activity) => {
                      const draft = draftFor(activity);
                      const status = STATUS[draft.status] || STATUS.not_commenced;
                      return <article key={activity.id} className={`st-work-item ${status.tone}`}><header><div><h4>{activity.title}</h4>{activity.taskCategory ? <small>{activity.taskCategory}</small> : null}</div><StatusPill status={draft.status} /></header>{activity.detail ? <p>{activity.detail}</p> : null}<div className="st-work-meta"><span>Assigned to {activity.staffName || "Unassigned"}</span><span>{activity.budgetHours != null ? `${activity.budgetHours} planned hours` : "TBC hours"}</span><span>{activity.dueDate ? `Due ${formatDate(activity.dueDate)}` : "No due date"}</span></div>{activity.isMine ? <div className="st-work-controls"><label>Status<select value={draft.status} disabled={activity.locked || activitySavingId === activity.id} className={`st-status-select ${status.tone}`} onChange={(event) => setActivityDraft(activity, "status", event.target.value)}>{Object.entries(STATUS).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}</select></label><label>Completion<input type="number" min="0" max="100" step="5" value={draft.status === "completed" ? 100 : draft.progressPercent} disabled={activity.locked || draft.status === "completed" || activitySavingId === activity.id} onChange={(event) => setActivityDraft(activity, "progressPercent", event.target.value)} /><small>% complete</small></label>{draft.status === "paused_other" ? <label className="st-work-note">Pause reason<input value={draft.note} disabled={activity.locked || activitySavingId === activity.id} onChange={(event) => setActivityDraft(activity, "note", event.target.value)} placeholder="Reason required" /></label> : null}<button type="button" disabled={activity.locked || activitySavingId === activity.id} onClick={() => saveActivityStatus(activity)}>{activitySavingId === activity.id ? <><Loader2 size={14} className="spin" /> Saving…</> : <><CheckCircle2 size={14} /> Save status</>}</button></div> : <p className="st-team-activity-note">Assigned to another project team member. View-only in the Staff Portal.</p>}{activity.locked && activity.isMine ? <small className="st-locked-note">This activity is locked for project-lead review.</small> : null}</article>;
                    })}</div> : <div className="st-empty small"><ListChecks size={18} /><span>No work activities are visible for this project yet.</span></div>}
                    </>}
                  </section>
                ) : null}
              </>
            ) : null}
          </section>
        </div>
      )}
    </main>
  );
}

function StatusPill({ status }) {
  const item = STATUS[status] || STATUS.not_commenced;
  return <span className={`st-status st-work-status ${item.tone}`}>{status === "completed" ? <CheckCircle2 size={13} /> : status === "active" ? <PlayCircle size={13} /> : status === "paused_other" ? <PauseCircle size={13} /> : <Clock3 size={13} />}{item.label}</span>;
}
