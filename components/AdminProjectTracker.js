"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  FileSpreadsheet,
  FolderCog,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  UsersRound,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import ProjectTrackerExport from "./ProjectTrackerExport";
import AdminTimesheetImporter from "./AdminTimesheetImporter";
import ProjectRoleCostOverview from "./ProjectRoleCostOverview";
import ProjectQADashboard from "./ProjectQADashboard";
import { budgetPeriodLabel, monthBudgetPeriod, serviceMonthForSource } from "../lib/projectBudgetPeriods";
import { PROJECT_SOURCES_CHANGED, signalProjectSourceChange } from "../lib/projectSourceSignals";
import { STANDARD_WORK_CATEGORIES } from "../lib/projectWorkCategories";
import { formatTrackerDate, sortTrackerEntriesNewestFirst } from "../lib/projectTrackerDates.mjs";
import { openTrackerImportSection } from "../lib/projectTrackerImportFocus.mjs";

// Keep these presentation rules aligned with the report and exports; the
// tracker remains usable independently of the optional export-button component.
function financialNumber(value) {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && !value.trim())) return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}
function money(value) { const amount = financialNumber(value); return amount == null ? "Unavailable" : new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount); }
function financialSpend(financials) { return financials?.chargeOutSpendComplete === false ? null : financialNumber(financials?.chargeOutSpend); }
function financialRemaining(financials) { return financialSpend(financials) == null ? null : financialNumber(financials?.remainingBudget); }
const financialScopeNote = "All recorded timesheet hours and costs, including historical and unassigned work, are included once in project totals. Stored allocation amounts are reconciliation-only and excluded from project totals. Recorded charge-rate snapshots take priority; a current confirmed project role rate is used only when no labour rate was recorded.";
function financialNotes(project) {
  const financials = project?.financials || {};
  const actuals = financials.timesheetActuals || {};
  const notes = [];
  if (financialSpend(financials) == null) {
    const labour = financialNumber(actuals.unpricedLabourCount);
    const mileage = financialNumber(actuals.invalidMileageCount);
    const known = financialNumber(financials.chargeOutSpendKnown);
    const labourText = labour == null ? "Unpriced labour count unavailable" : `${labour} unpriced labour ${labour === 1 ? "entry" : "entries"}`;
    const mileageText = mileage == null ? "invalid mileage count unavailable" : `${mileage} ${mileage === 1 ? "entry has" : "entries have"} invalid recorded mileage rates`;
    notes.push(`${project?.name || "Project"}: charge-out spend and remaining budget are unavailable. ${labourText}; ${mileageText}. Confirm Charge-out Rates in Project Operations for missing rates and review invalid recorded labour or mileage snapshots.${known == null ? "" : ` Known subtotal (incomplete): ${money(known)}.`}`);
  }
  const fallback = financialNumber(actuals.currentRateFallbackCount);
  if (fallback > 0) {
    const fallbackHours = financialNumber(actuals.currentRateFallbackHours);
    notes.push(`${project?.name || "Project"}: ${fallback} ${fallback === 1 ? "entry uses" : "entries use"} the current confirmed project role rate because no labour rate was recorded${fallbackHours == null ? "" : ` (${new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1 }).format(fallbackHours)} hours)`}. These are not historical rate snapshots.`);
  }
  if (financials.budgetBasis === "legacy_unverified") notes.push(`${project?.name || "Project"}: the project-register budget is unverified; no tracker budget sources are recorded. Confirm the budget and hours in Project Operations.`);
  if (financials.budgetBasis === "unavailable" || financials.budgetBasis === "approved_sources_incomplete") notes.push(`${project?.name || "Project"}: approved budget or hours are unavailable or incomplete. Confirm tracker budget sources before relying on balances.`);
  return notes;
}
function hours(value) {
  if (value === null || value === undefined) return "—";
  return `${new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1 }).format(Number(value))} hrs`;
}
function number(value) {
  return new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1 }).format(
    Number(value || 0),
  );
}
function percent(value, total) {
  const amount = financialNumber(value);
  const denominator = financialNumber(total);
  if (amount == null || denominator == null || denominator <= 0) return null;
  return Math.max(
    0,
    Math.min(100, Math.round((amount / denominator) * 100)),
  );
}
function emptySource(project) {
  return {
    id: "",
    sourceCode: "",
    sourceName: "",
    sourceType: "variation",
    approvedValue: "",
    approvedHours: "",
    approvalStatus: "approved",
    variationReason: "",
    effectiveDate: new Date().toISOString().slice(0, 10),
    projectId: project?.id || "",
    service_period_start: null,
    service_period_end: null,
  };
}
function emptyAllocation(source) {
  return {
    id: "",
    sourceId: source?.id || "",
    allocationCode: "",
    allocationName: "",
    allocationValue: "",
    allocationHours: "",
    hoursConsumed: "",
    chargeOutSpend: "",
    internalCost: "",
    thresholdPercent: "80",
    status: "active",
    staffVisible: true,
  };
}

export default function AdminProjectTracker({
  onToast,
  onOpenProjectSetup,
  onOpenInternalQa,
  qaVisibility = "hidden",
  initialProjectId = "",
}) {
  const { session, isAdmin } = useAuth();
  const [detailView, setDetailView] = useState("overview");
  const [roleCostRefreshVersion, setRoleCostRefreshVersion] = useState(0);
  const [projects, setProjects] = useState([]);
  const [financialReady, setFinancialReady] = useState(false);
  const [selectedId, setSelectedId] = useState(() => {
    if (typeof window === "undefined") return "";
    try { return window.localStorage.getItem("ec-admin-tracker-selected-id") || ""; } catch { return ""; }
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [entryStaffFilter, setEntryStaffFilter] = useState("all");
  const [entryActivityFilter, setEntryActivityFilter] = useState("all");
  const [entryStatusFilter, setEntryStatusFilter] = useState("all");
  const [entryDateFrom, setEntryDateFrom] = useState("");
  const [entryDateTo, setEntryDateTo] = useState("");
  const [selectedEntryIds, setSelectedEntryIds] = useState(() => new Set());
  const [financialDetailsOpen, setFinancialDetailsOpen] = useState(false);
  const [expandedProjectId, setExpandedProjectId] = useState("");
  const [missedEntryOpen, setMissedEntryOpen] = useState(false);
  const [timesheetImportOpen, setTimesheetImportOpen] = useState(false);
  const importSectionRef = useRef(null);
  const [missedEntryStaff, setMissedEntryStaff] = useState([]);
  const [missedEntryLoading, setMissedEntryLoading] = useState(false);
  const [missedEntrySaving, setMissedEntrySaving] = useState(false);
  const [missedEntryError, setMissedEntryError] = useState("");
  const [entryEditor, setEntryEditor] = useState(null);
  const [entryMutationBusy, setEntryMutationBusy] = useState("");
  const [missedEntryForm, setMissedEntryForm] = useState({
    staffUserId: "", sourceId: "", allocationId: "", activityId: "",
    workDate: "", activityCategory: "", activityInformation: "",
    hours: "", status: "completed", notableIssues: "",
  });
  const [sourceEditor, setSourceEditor] = useState(null);
  const [allocationEditor, setAllocationEditor] = useState(null);

  const actorKey = session?.user?.id ? `${session.user.id}:${Boolean(isAdmin)}` : "";
  const actorRef = useRef(actorKey);
  const tokenRef = useRef(session?.access_token || "");
  const requestGeneration = useRef(0);
  const activeRequest = useRef(null);
  const loaded = useRef(false);
  const previousActor = useRef(actorKey);
  const [dataActor, setDataActor] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  tokenRef.current = session?.access_token || "";
  if (actorRef.current !== actorKey) {
    actorRef.current = actorKey;
    requestGeneration.current += 1;
    activeRequest.current?.abort();
  }
  const headers = useCallback(
    () => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenRef.current}`,
    }),
    [],
  );
  const selected = useMemo(
    () => projects.find((project) => project.id === selectedId) || null,
    [projects, selectedId],
  );
  const qaMountKey = `${actorKey}:${selectedId}:admin`;
  const qaMountRef = useRef({ key: "", authorised: false });
  if (qaMountRef.current.key !== qaMountKey || !session?.access_token || !actorKey || qaVisibility === "hidden") {
    qaMountRef.current = { key: qaMountKey, authorised: false };
  }
  if (qaVisibility === "visible" && session?.access_token && actorKey && selectedId) qaMountRef.current.authorised = true;
  const qaMounted = qaMountRef.current.authorised;
  const [healthOverrideOpen, setHealthOverrideOpen] = useState(false);
  const [overrideStatus, setOverrideStatus] = useState("On Track");
  const [overrideNote, setOverrideNote] = useState("");
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [activityOverride, setActivityOverride] = useState(null);
  const [activityOverrideBusy, setActivityOverrideBusy] = useState(false);
  const [activityFeedback, setActivityFeedback] = useState(null);
  const activityMutationRef = useRef(false);

  const openActivityOverride = (activity) => {
    setActivityOverride({
      ...activity,
      status: activity.status || "not_commenced",
      progressPercent: String(activity.progressPercent ?? 0),
      reason: "",
    });
  };

  const saveActivityOverride = async () => {
    if (!activityOverride || activityMutationRef.current) return;
    const actor = actorKey;
    activityMutationRef.current = true;
    setActivityOverrideBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/my-activities?id=${activityOverride.id}`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({
          administratorOverride: true,
          status: activityOverride.status,
          progressPercent: activityOverride.status === "completed" ? 100 : activityOverride.progressPercent,
          overrideReason: activityOverride.reason,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (actor !== actorRef.current) return;
      if (!response.ok) throw new Error(body.error || "Could not override this work activity status.");
      if (!body.activity?.id || body.activity.id !== activityOverride.id || !body.activity.status || body.saved === false || body.error) {
        throw new Error("The saved work activity could not be confirmed. Refresh before trying again.");
      }
      const updated = body.activity;
      // The returned activity is authoritative even if a later portfolio read
      // fails. Keep existing assignment/financial projections intact.
      setProjects((current) => current.map((project) => ({ ...project, activityPosition: (project.activityPosition || []).map((item) => item.id === updated.id ? { ...item, status: updated.status, statusLabel: updated.status.replaceAll("_", " "), progressPercent: Number(updated.progress_percent ?? updated.progressPercent ?? 0) } : item) })));
      setActivityOverride(null);
      const warnings = [body.history_warning || body.history_recorded === false ? "some or all status history could not be confirmed; do not repeat the activity change to recreate history" : "",
        body.schedule_warning ? "the linked schedule could not be refreshed" : "",
        body.event_warning ? "the portal notification could not be confirmed" : "",
        body.notification_read_warning ? "the pending notification could not be marked read" : ""].filter(Boolean);
      setActivityFeedback({ actor, text: warnings.length ? `Work activity saved, but: ${warnings.join(" · ")}.` : "Work activity saved." });
      const projectId = updated.project_id || updated.projectId || selectedId;
      // The existing source listener reconciles the portfolio without replaying
      // the mutation or closing unrelated unsaved editors.
      signalProjectSourceChange(projectId ? `/api/projects/${projectId}/activities` : "/api/my-activities");
      onToast?.("Work activity saved.");
    } catch (overrideError) {
      if (actor === actorRef.current) setError(overrideError.message || "Could not override this work activity status.");
    } finally {
      activityMutationRef.current = false;
      if (actor === actorRef.current) setActivityOverrideBusy(false);
    }
  };

  const submitHealthOverride = async (status, note) => {
    setOverrideBusy(true);
    try {
      const res = await fetch("/api/admin/project-tracker", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ action: "set_health_override", projectId: selected.id, status, note }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      onToast?.(status ? `Status manually set to ${status}.` : "Manual override cleared.");
      setHealthOverrideOpen(false);
      setOverrideNote("");
      await load?.();
    } catch (e) {
      setError(e.message || "Could not update the status override.");
    } finally {
      setOverrideBusy(false);
    }
  };

  const openMissedEntry = async () => {
    setMissedEntryOpen(true);
    setMissedEntryError("");
    setMissedEntryLoading(true);
    try {
      const res = await fetch(`/api/admin/project-tracker-entries?projectId=${selected.id}`, { headers: headers() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load eligible staff for this project.");
      setMissedEntryStaff(data.staff || []);
      setMissedEntryForm((form) => ({ ...form, staffUserId: "", sourceId: "", allocationId: "", activityCategory: "" }));
    } catch (e) {
      setMissedEntryError(e.message || "Could not load eligible staff for this project.");
    } finally {
      setMissedEntryLoading(false);
    }
  };

  const submitMissedEntry = async () => {
    setMissedEntrySaving(true);
    setMissedEntryError("");
    try {
      const res = await fetch("/api/admin/project-tracker-entries", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ projectId: selected.id, ...missedEntryForm }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save this entry.");
      onToast?.("Timesheet entry logged on the staff member's behalf.");
      setMissedEntryOpen(false);
      setMissedEntryForm({ staffUserId: "", sourceId: "", allocationId: "", activityId: "", workDate: "", activityCategory: "", activityInformation: "", hours: "", status: "completed", notableIssues: "" });
      await load();
    } catch (e) {
      setMissedEntryError(e.message || "Could not save this entry.");
    } finally {
      setMissedEntrySaving(false);
    }
  };

  const editEntry = (entry) => {
    setEntryEditor({
      id: entry.id,
      staffName: entry.staff_name,
      workDate: entry.work_date || "",
      activityCategory: entry.activity_category ?? "",
      originalCategory: entry.activity_category ?? "",
      activityInformation: entry.activity_information || "",
      hours: entry.hours ?? "",
      status: entry.status || "active",
      notableIssues: entry.notable_issues || "",
      correctionReason: "",
    });
  };

  const saveEntryEdit = async () => {
    if (!entryEditor) return;
    setEntryMutationBusy(entryEditor.id);
    setError("");
    try {
      const response = await fetch("/api/admin/project-tracker-entries", {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify(entryEditor),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Could not update this tracker entry.");
      setEntryEditor(null);
      onToast?.("Tracker entry updated and the staff member notified.");
      await load();
    } catch (mutationError) {
      setError(mutationError.message || "Could not update this tracker entry.");
    } finally {
      setEntryMutationBusy("");
    }
  };

  const deleteEntry = async (entry) => {
    if (!window.confirm(`Delete ${entry.staff_name}'s ${entry.activity_category} entry for ${entry.work_date}? This removes it from project totals and cannot be undone.`)) return;
    const reason = window.prompt("Why is this entry being voided? This reason is retained in the audit trail.");
    if (reason === null) return;
    setEntryMutationBusy(entry.id);
    setError("");
    try {
      const response = await fetch(`/api/admin/project-tracker-entries?id=${entry.id}`, { method: "DELETE", headers: headers(), body: JSON.stringify({ reason }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Could not delete this tracker entry.");
      if (entryEditor?.id === entry.id) setEntryEditor(null);
      onToast?.("Tracker entry deleted, project totals recalculated and the staff member notified.");
      await load();
    } catch (mutationError) {
      setError(mutationError.message || "Could not delete this tracker entry.");
    } finally {
      setEntryMutationBusy("");
    }
  };

  const bulkDeleteEntries = async (entries) => {
    const ids = [...new Set(entries.map((entry) => entry.id).filter(Boolean))];
    if (!ids.length) return;
    if (!window.confirm(`Delete ${ids.length} selected timesheet ${ids.length === 1 ? "entry" : "entries"}? This removes them from project totals and cannot be undone.`)) return;
    const reason = window.prompt("Why are these entries being voided? This reason is retained in the audit trail.");
    if (reason === null) return;
    setEntryMutationBusy("bulk");
    setError("");
    try {
      const response = await fetch("/api/admin/project-tracker-entries", {
        method: "DELETE",
        headers: headers(),
        body: JSON.stringify({ ids, reason }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Could not delete the selected tracker entries.");
      setSelectedEntryIds(new Set());
      onToast?.(`${body.count || ids.length} tracker entries deleted, project totals recalculated and staff notified.`);
      await load();
    } catch (mutationError) {
      setError(mutationError.message || "Could not delete the selected tracker entries.");
    } finally {
      setEntryMutationBusy("");
    }
  };

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!tokenRef.current || !actorRef.current) { setLoading(false); return; }
    const actor = actorRef.current;
    const generation = ++requestGeneration.current;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const current = () => !controller.signal.aborted && generation === requestGeneration.current && actor === actorRef.current;
    // All reconciliations after the first load keep the importer and editors
    // mounted, including same-user credential rotation and mutation reloads.
    if (!loaded.current && !silent) setLoading(true);
    setRefreshing(true);
    setError("");
    try {
      const response = await fetch("/api/admin/project-tracker", {
        headers: headers(),
        cache: "no-store",
        signal: controller.signal,
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error || "Could not load the Project Tracker.");
      if (!current()) return;
      const nextProjects = body.projects || [];
      loaded.current = true;
      setDataActor(actor);
      setProjects(nextProjects);
      setFinancialReady(Boolean(body.financialReady));
      setRoleCostRefreshVersion((version) => version + 1);
      setSelectedId((current) => (current && nextProjects.some((project) => project.id === current) ? current : nextProjects[0]?.id || ""));
    } catch (loadError) {
      if (!current()) return;
      setError(loadError.message || "Could not load the Project Tracker.");
      if (silent) throw loadError;
    } finally {
      if (current()) {
        activeRequest.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [headers]);

  useEffect(() => {
    if (previousActor.current !== actorKey) {
      previousActor.current = actorKey;
      loaded.current = false;
      setDataActor("");
      setProjects([]);
      setFinancialReady(false);
      setSelectedId("");
      setTimesheetImportOpen(false);
      setSourceEditor(null);
      setAllocationEditor(null);
      setEntryEditor(null);
      setMissedEntryOpen(false);
      setMissedEntryStaff([]);
      setMissedEntryForm({ staffUserId: "", sourceId: "", allocationId: "", activityId: "", workDate: "", activityCategory: "", activityInformation: "", hours: "", status: "completed", notableIssues: "" });
      setActivityOverride(null);
      setOverrideNote("");
      setHealthOverrideOpen(false);
      setSelectedEntryIds(new Set());
      setError("");
      setRefreshing(false);
      setLoading(Boolean(actorKey && tokenRef.current));
    }
    void load();
    return () => {
      requestGeneration.current += 1;
      activeRequest.current?.abort();
    };
  }, [actorKey, session?.access_token, load]);
  useEffect(() => {
    const refreshForProject = () => {
      // The register contains a portfolio, so unrelated-project signals still
      // refresh totals, but must never remove an unfinished import review.
      void load({ silent: true }).catch(() => {});
    };
    const onSourcesChanged = () => refreshForProject();
    const onStorage = (event) => {
      if (event.key !== PROJECT_SOURCES_CHANGED) return;
      refreshForProject();
    };
    window.addEventListener(PROJECT_SOURCES_CHANGED, onSourcesChanged);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PROJECT_SOURCES_CHANGED, onSourcesChanged);
      window.removeEventListener("storage", onStorage);
    };
  }, [load]);
  useEffect(() => {
    if (
      initialProjectId &&
      projects.some((project) => project.id === initialProjectId)
    )
      setSelectedId(initialProjectId);
  }, [initialProjectId, projects]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (selectedId) window.localStorage.setItem("ec-admin-tracker-selected-id", selectedId);
      else window.localStorage.removeItem("ec-admin-tracker-selected-id");
    } catch {}
  }, [selectedId]);
  useEffect(() => {
    setSelectedEntryIds(new Set());
  }, [selectedId]);

  const saveSource = async () => {
    if (!selected || !sourceEditor) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/admin/project-tracker", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          action: "save_source",
          projectId: selected.id,
          ...sourceEditor,
        }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error || "Could not save the budget source.");
      setSourceEditor(null);
      await load();
      onToast?.("Budget source saved.");
    } catch (saveError) {
      setError(saveError.message || "Could not save the budget source.");
    } finally {
      setSaving(false);
    }
  };
  const saveAllocation = async () => {
    if (!selected || !allocationEditor) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/admin/project-tracker", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          action: "save_allocation",
          projectId: selected.id,
          ...allocationEditor,
        }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error || "Could not save the allocation.");
      setAllocationEditor(null);
      await load();
      onToast?.("Budget allocation saved.");
    } catch (saveError) {
      setError(saveError.message || "Could not save the allocation.");
    } finally {
      setSaving(false);
    }
  };
  const remove = async (action, id, label) => {
    if (!selected || !window.confirm(`Delete ${label}? This cannot be undone.`))
      return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(
        `/api/admin/project-tracker?action=${action}&id=${id}&projectId=${selected.id}`,
        { method: "DELETE", headers: headers() },
      );
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error || "Could not delete the tracker record.");
      await load();
      onToast?.("Project Tracker record deleted.");
    } catch (removeError) {
      setError(removeError.message || "Could not delete the tracker record.");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!timesheetImportOpen || detailView !== "timesheets") return;
    openTrackerImportSection(importSectionRef.current);
  }, [timesheetImportOpen, detailView, selectedId]);

  if (!session?.access_token || !actorKey) return <section className="admin-project-tracker">Sign in to load the Project Tracker.</section>;
  if (loading || (dataActor && dataActor !== actorKey))
    return (
      <section className="admin-project-tracker">
        <div className="apt-loading">
          <Loader2 className="spin" size={18} /> Loading active project
          trackers…
        </div>
      </section>
    );

  return (
    <section className="admin-project-tracker" aria-label="Project Tracker">
      {error ? (
        <div className="apt-error" role="alert">
          {error}
        </div>
      ) : null}
      {activityFeedback?.actor === actorKey ? <p className="apt-notice" role="status">{activityFeedback.text}</p> : null}
      {refreshing ? <p className="apt-notice" role="status">Refreshing project totals. Unsaved review inputs are retained.</p> : null}
      {!financialReady ? (
        <div className="apt-notice">
          <FolderCog size={17} />
          <span>
            The detailed budget-source tracker is ready for review. Its
            financial fields become editable after the separate additive tracker
            migration is approved and applied.
          </span>
        </div>
      ) : null}

      {!selected ? (
        <div className="apt-empty">
          <ClipboardList size={22} />
          <strong>No active projects are available</strong>
          <span>
            The Project Tracker and Health Report become available as soon as
            the first active project is created and allocated.
          </span>
          <div className="apt-empty-actions">
            <button type="button" onClick={() => onOpenProjectSetup?.()}>
              <Plus size={14} /> Create first active project
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => onOpenProjectSetup?.()}
            >
              <FolderCog size={14} /> Open project initiation
            </button>
          </div>
        </div>
      ) : (
        <>
          <header className="apt-hero">
            <div>
              <span>Projects &amp; Operations · Active project tracker</span>
              <h1>Project Tracker</h1>
              <p>
                Select an active project to review its controlled budget
                sources, allocations, delivery signals and profitability
                estimate.
              </p>
            </div>
            <ProjectTrackerExport scope="portfolio" />
          </header>

          <div className={`apt-layout${detailView === "timesheets" ? " apt-layout--timesheets" : ""}`}>
            <aside className="apt-project-list" aria-label="Active projects">
              <div className="apt-list-head">
                <span>Active projects</span>
                <b>{projects.length}</b>
              </div>
              {projects.map((project) => {
                const isExpanded = expandedProjectId === project.id;
                const budgetPct = percent(financialSpend(project.financials), project.financials.overallBudget);
                const hoursPct = percent(project.financials.usedHours, project.financials.budgetHours);
                return (
                  <div key={project.id} style={{ marginBottom: 7 }}>
                    <div style={{ display: "flex", alignItems: "stretch", gap: 4 }}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(project.id);
                          setSourceEditor(null);
                          setAllocationEditor(null);
                        }}
                        className={`apt-project ${project.id === selected.id ? "selected" : ""}`}
                        style={{ flex: 1, marginBottom: 0 }}
                      >
                        <span
                          className={`apt-health ${project.health.toLowerCase().replace(/\s/g, "-")}`}
                          title={project.healthReasons?.length ? project.healthReasons.join(" · ") : "No risk factors currently flagged"}
                        >
                          {project.health}
                        </span>
                        <strong>{project.name}</strong>
                        <small>{project.clientName}</small>
                        <em>{project.taskCompletion}% tasks complete</em>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedProjectId(isExpanded ? "" : project.id)}
                        aria-label={isExpanded ? "Collapse quick stats" : "Expand quick stats"}
                        style={{
                          display: "flex", alignItems: "center", justifyContent: "center",
                          width: 26, flexShrink: 0, border: "1px solid rgba(255,255,255,0.08)",
                          borderRadius: 8, background: isExpanded ? "rgba(231,201,121,0.14)" : "transparent",
                          color: "#cfe0c8", cursor: "pointer",
                        }}
                      >
                        {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </button>
                    </div>
                    {isExpanded ? (
                      <div style={{ padding: "9px 11px", margin: "4px 0 0", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 9, background: "rgba(0,0,0,0.18)" }}>
                        <div style={{ marginBottom: 8 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#8a927c", marginBottom: 3 }}>
                            <span>Budget</span>
                            <span>{budgetPct == null ? "Unavailable" : `${budgetPct}%`}</span>
                          </div>
                          {budgetPct != null ? <div style={{ background: "#2a3a2a", borderRadius: 6, height: 6, overflow: "hidden" }}>
                            <div style={{ width: `${budgetPct}%`, background: budgetPct >= 90 ? "#a5342a" : "#2c6a34", height: "100%" }} />
                          </div> : null}
                        </div>
                        <div style={{ marginBottom: project.healthReasons?.length ? 8 : 0 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#8a927c", marginBottom: 3 }}>
                            <span>Hours</span>
                            <span>{hoursPct == null ? "Unavailable" : `${hoursPct}%`}</span>
                          </div>
                          {hoursPct != null ? <div style={{ background: "#2a3a2a", borderRadius: 6, height: 6, overflow: "hidden" }}>
                            <div style={{ width: `${hoursPct}%`, background: hoursPct >= 90 ? "#a5342a" : "#2c6a34", height: "100%" }} />
                          </div> : null}
                        </div>
                        {project.healthReasons?.length ? (
                          <ul style={{ margin: 0, padding: "0 0 0 14px", fontSize: 10.5, color: "#e0b9a0", lineHeight: 1.5 }}>
                            {project.healthReasons.map((reason, i) => <li key={i}>{reason}</li>)}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </aside>

            <div className="apt-detail">
              <div className="apt-project-heading">
                <div>
                  <span className="apt-kicker">
                    {selected.status || "Active"} project
                  </span>
                  <h2 style={{ color: "#fffdf8", fontWeight: 700 }}>{selected.name}</h2>
                  <p>
                    {selected.clientName}
                    {selected.description ? ` · ${selected.description}` : ""}
                  </p>
                </div>
                <div className="apt-heading-actions">
                  <button
                    type="button"
                    onClick={() => { setOverrideStatus(selected.manualHealthStatus || "On Track"); setOverrideNote(""); setHealthOverrideOpen(true); }}
                  >
                    <ShieldAlert size={14} /> {selected.healthOverridden ? "Status overridden" : "Override status"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenProjectSetup?.(selected.id)}
                  >
                    <UsersRound size={14} /> Assign team
                  </button>
                  {qaVisibility === "visible" ? <button type="button" onClick={() => setDetailView("qa")}>
                    <ClipboardList size={14} /> Internal QA
                  </button> : null}
                  <ProjectTrackerExport
                    scope="project"
                    projectId={selected.id}
                    projectName={selected.name}
                    compact
                  />
                </div>
              </div>

              <TrackerDetailTabs detailView={detailView} setDetailView={setDetailView} qaVisibility={qaVisibility} />
              {detailView === "qa" ? <>
                <div hidden={qaVisibility !== "visible"} inert={qaVisibility !== "visible" ? "" : undefined}>
                  {qaMounted ? <ProjectQADashboard key={qaMountKey} projectId={selected.id} embedded /> : null}
                </div>
                {qaVisibility !== "visible" ? <p role="status">{qaVisibility === "loading" ? "Checking QA access…" : qaVisibility === "error" ? "Could not check QA access. Please refresh." : "You do not have access to Internal QA."}</p> : null}
              </> : null}

              {detailView !== "qa" ? <>
              <div className="apt-metrics">
                <Metric
                  label="Budget remaining"
                  value={money(financialRemaining(selected.financials))}
                  tone={financialRemaining(selected.financials) == null ? "" : financialRemaining(selected.financials) < 0 ? "danger" : "moss"}
                />
                <Metric
                  label="Hours remaining"
                  value={hours(selected.financials.remainingHours)}
                  tone={selected.financials.remainingHours == null ? "" : selected.financials.remainingHours < 0 ? "danger" : "moss"}
                />
                <Metric
                  label="Overall completion"
                  value={`${selected.taskCompletion}%`}
                  tone={selected.taskCompletion >= 100 ? "moss" : "gold"}
                />
              </div>

              {detailView === "role-costs" && isAdmin ? (
                <ProjectRoleCostOverview
                  session={session}
                  projectId={selected.id}
                  projectName={selected.name}
                  isAdmin={isAdmin}
                  refreshKey={roleCostRefreshVersion}
                  onRefresh={load}
                />
              ) : null}

              {financialNotes(selected).map((note, index) => (
                <p key={index} role="note" style={{ margin: "0 0 14px", fontSize: 12.5, color: "#f0c897", lineHeight: 1.5 }}>{note}</p>
              ))}
              {["overview", "budget", "timesheets"].includes(detailView) ? (
                <p role="note" style={{ margin: "0 0 14px", fontSize: 12.5, color: "#cfe0c8", lineHeight: 1.5 }}>{financialScopeNote}</p>
              ) : null}
              {["overview", "budget"].includes(detailView) && (selected.financials.historicalActuals?.count > 0 || selected.financials.historicalUsedHours > 0) ? (
                <p role="note" style={{ margin: "0 0 14px", fontSize: 12.5, color: "#cfe0c8", lineHeight: 1.5 }}>
                  <strong>Historical work included:</strong> {hours(selected.financials.historicalUsedHours)} and {money(selected.financials.historicalChargeOutSpend)} quote-rate spend on closed/non-current sources or allocations. This is a subset of project actuals, included once in spend, hours and profit calculations; it does not add to the approved budget. Full entry history remains available in Timesheet Entries.
                </p>
              ) : null}

              {detailView === "budget" ? <button
                type="button"
                onClick={() => setFinancialDetailsOpen((v) => !v)}
                style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "none", border: "none", color: "#cfe0c8", fontSize: 12.5, fontWeight: 600, cursor: "pointer", padding: "4px 0", marginBottom: financialDetailsOpen ? 8 : 18 }}
              >
                {financialDetailsOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Financial details
              </button> : null}
              {detailView === "budget" && financialDetailsOpen ? (
                <div className="apt-metrics" style={{ marginBottom: 18 }}>
                  <Metric
                    label="Original budget"
                    value={money(selected.financials.originalBudget)}
                  />
                  <Metric
                    label="Approved variations"
                    value={money(selected.financials.variationBudget)}
                    tone="gold"
                  />
                  <Metric
                    label="Overall budget"
                    value={money(selected.financials.overallBudget)}
                  />
                  <Metric
                    label="Quote-rate spend"
                    value={money(financialSpend(selected.financials))}
                    tone={financialSpend(selected.financials) == null ? "" : "moss"}
                  />
                  <Metric
                    label="Internal spend (role & mileage)"
                    value={money(selected.financials.internalCost)}
                  />
                  <Metric
                    label="Estimated profit (budget less internal spend)"
                    value={money(selected.financials.estimatedProfit)}
                    tone={
                      selected.financials.estimatedProfit < 0 ? "danger" : "moss"
                    }
                  />
                  <Metric
                    label="Quoted hours"
                    value={hours(selected.financials.budgetHours)}
                  />
                  <Metric
                    label="Hours used"
                    value={hours(selected.financials.usedHours)}
                    tone="moss"
                  />
                </div>
              ) : null}

              {detailView === "overview" ? (() => {
                const budgetUsed = financialSpend(selected.financials);
                const budgetPct = percent(budgetUsed, selected.financials.overallBudget);
                const hoursUsed = financialNumber(selected.financials.usedHours);
                const hoursPct = percent(hoursUsed, selected.financials.budgetHours);
                return (
                  <div className="apt-card" style={{ marginBottom: 18 }}>
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "#8a927c", marginBottom: 4 }}>
                        <span>Budget — {money(budgetUsed)} used</span>
                        <span>{money(financialRemaining(selected.financials))} remaining</span>
                      </div>
                      {budgetPct != null ? <div style={{ background: "#2a3a2a", borderRadius: 6, height: 10, overflow: "hidden" }}>
                        <div style={{ width: `${budgetPct}%`, background: budgetPct >= 90 ? "#a5342a" : "#2c6a34", height: "100%" }} />
                      </div> : null}
                    </div>
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "#8a927c", marginBottom: 4 }}>
                        <span>Hours — {hoursUsed == null ? "Unavailable" : number(hoursUsed)} used</span>
                        <span>{selected.financials.remainingHours == null ? "Unavailable" : number(selected.financials.remainingHours)} remaining</span>
                      </div>
                      {hoursPct != null ? <div style={{ background: "#2a3a2a", borderRadius: 6, height: 10, overflow: "hidden" }}>
                        <div style={{ width: `${hoursPct}%`, background: hoursPct >= 90 ? "#a5342a" : "#2c6a34", height: "100%" }} />
                      </div> : null}
                    </div>
                    <div style={{ marginTop: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "#8a927c", marginBottom: 4 }}>
                        <span>Task progress</span>
                        <span>{selected.taskCompletion}% delivery complete</span>
                      </div>
                      <div style={{ background: "#2a3a2a", borderRadius: 6, height: 10, overflow: "hidden" }}>
                        <div style={{ width: `${selected.taskCompletion}%`, background: "#c98a1e", height: "100%" }} />
                      </div>
                    </div>
                  </div>
                );
              })() : null}

              {["overview", "budget", "timesheets"].includes(detailView) ? (
                <p role="note" style={{ margin: "0 0 14px", fontSize: 12.5, color: "#cfe0c8", lineHeight: 1.5 }}>
                  <strong>No budget assignment:</strong> {selected.financials.unassigned?.count ?? 0} entries · {hours(selected.financials.unassigned?.hours)} · {money(selected.financials.unassigned?.chargeOutSpend)} charge-out spend · {money(selected.financials.unassigned?.internalCost)} internal spend. Included once in project actuals; individual allocation balances are unchanged.
                </p>
              ) : null}

              <div className={`apt-grid apt-grid--${detailView}`}>
                {detailView === "budget" ? <section className="apt-card apt-allocations">
                  <div className="apt-card-head">
                    <div>
                      <span className="apt-kicker">
                        Controlled budget allocation
                      </span>
                      <h3>Budget allocations</h3>
                    </div>
                    <button
                      type="button"
                      className="apt-add"
                      disabled={!financialReady || !selected.sources.length}
                      onClick={() =>
                        setAllocationEditor(
                          emptyAllocation(selected.sources[0]),
                        )
                      }
                    >
                      <Plus size={14} /> New allocation
                    </button>
                  </div>
                  <p role="note">Allocation spend, consumed hours and status are cached reconciliation figures and may be manual or stale; they are not added to project actuals.</p>
                  {selected.sources.length ? (
                    <div className="apt-allocation-table">
                      <div className="apt-row apt-table-head">
                        <span>Allocation</span>
                        <span>Approved</span>
                        <span>Cached spend</span>
                        <span>Hours</span>
                        <span>Cached consumed</span>
                        <span>Cached status</span>
                        <span />
                      </div>
                      {selected.sources.map((source) => (
                        <div className="apt-source-block" key={source.id}>
                          <div className="apt-source-line">
                            <strong>{source.source_name}</strong>
                            <span>{source.source_code}</span>
                            {budgetPeriodLabel(source) ? <span>Service period: {budgetPeriodLabel(source)}</span> : null}
                            <em>
                              {source.source_type === "original"
                                ? (source.approval_status ? source.approval_status.charAt(0).toUpperCase() + source.approval_status.slice(1) : "Approved")
                                : `${source.source_type} · ${source.approval_status}`}
                            </em>
                            <button
                              type="button"
                              onClick={() =>
                                setSourceEditor({
                                  id: source.id,
                                  sourceCode: source.source_code,
                                  sourceName: source.source_name,
                                  sourceType: source.source_type,
                                  approvedValue: source.approved_value,
                                  approvedHours: source.approved_hours,
                                  approvalStatus: source.approval_status,
                                  variationReason:
                                    source.variation_reason || "",
                                  effectiveDate: source.effective_date || "",
                                  service_period_start: source.service_period_start ?? null,
                                  service_period_end: source.service_period_end ?? null,
                                })
                              }
                            >
                              <Pencil size={12} /> Edit source
                            </button>
                            {source.source_type !== "original" ? (
                              <button
                                type="button"
                                className="apt-text-danger"
                                onClick={() =>
                                  remove(
                                    "source",
                                    source.id,
                                    source.source_name,
                                  )
                                }
                              >
                                <Trash2 size={12} /> Delete
                              </button>
                            ) : null}
                          </div>
                          {source.allocations?.length ? (
                            source.allocations.map((allocation) => (
                              <div className="apt-row" key={allocation.id}>
                                <span>
                                  <strong>{allocation.allocation_name}</strong>
                                  <small>{allocation.allocation_code}</small>
                                </span>
                                <span>
                                  {money(allocation.allocation_value)}
                                </span>
                                <span>
                                  {money(allocation.charge_out_spend)}
                                </span>
                                <span>
                                  {number(allocation.allocation_hours)} h
                                </span>
                                <span>
                                  {financialSpend(selected.financials) == null || percent(allocation.hours_consumed, allocation.allocation_hours) == null || percent(allocation.charge_out_spend, allocation.allocation_value) == null ? "Unavailable" : <>
                                    <i><b style={{ width: `${Math.max(percent(allocation.hours_consumed, allocation.allocation_hours), percent(allocation.charge_out_spend, allocation.allocation_value))}%` }} /></i>
                                    {Math.max(percent(allocation.hours_consumed, allocation.allocation_hours), percent(allocation.charge_out_spend, allocation.allocation_value))}%
                                  </>}
                                </span>
                                <span>
                                  <em
                                    className={`apt-allocation-state ${allocation.health}`}
                                  >
                                    {allocation.health.replace("_", " ")}
                                  </em>
                                </span>
                                <span className="apt-row-actions">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAllocationEditor({
                                        id: allocation.id,
                                        sourceId: source.id,
                                        allocationCode:
                                          allocation.allocation_code,
                                        allocationName:
                                          allocation.allocation_name,
                                        allocationValue:
                                          allocation.allocation_value,
                                        allocationHours:
                                          allocation.allocation_hours,
                                        hoursConsumed:
                                          allocation.hours_consumed,
                                        chargeOutSpend:
                                          allocation.charge_out_spend,
                                        internalCost: allocation.internal_cost,
                                        thresholdPercent:
                                          allocation.threshold_percent,
                                        status: allocation.status,
                                        staffVisible: allocation.staff_visible,
                                      })
                                    }
                                  >
                                    <Pencil size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="apt-icon-danger"
                                    onClick={() =>
                                      remove(
                                        "allocation",
                                        allocation.id,
                                        allocation.allocation_name,
                                      )
                                    }
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </span>
                              </div>
                            ))
                          ) : (
                            <div className="apt-no-allocation">
                              No operational allocations configured for this
                              source.
                            </div>
                          )}
                          <button
                            type="button"
                            className="apt-add-inline"
                            disabled={!financialReady}
                            onClick={() =>
                              setAllocationEditor(emptyAllocation(source))
                            }
                          >
                            <Plus size={13} /> Add allocation to{" "}
                            {source.source_name}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="apt-empty small">
                      <ClipboardList size={18} />
                      <strong>Set the original project budget</strong>
                      <span>
                        Begin with the agreed original contract, then add
                        approved variations and operational allocations.
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    className="apt-add-source"
                    disabled={!financialReady}
                    onClick={() =>
                      setSourceEditor(
                        selected.sources.length
                          ? emptySource(selected)
                          : {
                              ...emptySource(selected),
                              sourceCode: "ORG-01",
                              sourceName: "Original Scope",
                              sourceType: "original",
                              approvedValue:
                                selected.financials.originalBudget || "",
                              approvedHours:
                                selected.financials.budgetHours || "",
                              approvalStatus: "approved",
                            },
                      )
                    }
                  >
                    <Plus size={14} />{" "}
                    {selected.sources.length
                      ? "Add variation or budget source"
                      : "Set original project budget"}
                  </button>
                </section> : null}

                <aside className="apt-side">
                  {detailView === "overview" ? <section className="apt-card">
                    <span className="apt-kicker">Project actions</span>
                    <h3>Needs attention</h3>
                    <ul>
                      <li>
                        <CheckCircle2 size={14} />{" "}
                        {selected.entrySummary?.count
                          ? `${selected.entrySummary.count} staff Project Tracker entr${selected.entrySummary.count === 1 ? "y" : "ies"} · ${number(selected.entrySummary.submittedHours)} hours recorded`
                          : "No staff Project Tracker entries recorded"}
                      </li>
                      <li>
                        <CheckCircle2 size={14} />{" "}
                        {selected.activitySummary.paused
                          ? `${selected.activitySummary.paused} delivery entr${selected.activitySummary.paused === 1 ? "y" : "ies"} paused or awaiting information`
                          : "No blocked delivery entries"}
                      </li>
                      <li>
                        <CheckCircle2 size={14} />{" "}
                        {selected.activitySummary.atRiskAllocations
                          ? `${selected.activitySummary.atRiskAllocations === 1 ? "1 allocation has" : `${selected.activitySummary.atRiskAllocations} allocations have`} exceeded the approved limit`
                          : "No allocations over their approved limit"}
                      </li>
                      <li>
                        <CheckCircle2 size={14} />{" "}
                        {selected.activitySummary.watchAllocations
                          ? `${selected.activitySummary.watchAllocations === 1 ? "1 allocation is" : `${selected.activitySummary.watchAllocations} allocations are`} approaching threshold`
                          : "No allocations approaching threshold"}
                      </li>
                    </ul>
                  </section> : null}
                  {detailView === "timesheets" ? (() => {
                    const allEntries = selected.entrySummary?.all || [];
                    const totalKilometres = allEntries.reduce((sum, entry) => sum + Number(entry.custom_data?.km ?? entry.custom_data?.kilometres ?? 0), 0);
                    const staffOptions = [...new Set(allEntries.map((e) => e.staff_name).filter(Boolean))];
                    const activityOptions = [...new Set(allEntries.map((e) => e.activity_category).filter(Boolean))];
                    const filteredEntries = allEntries.filter((e) =>
                      (entryStaffFilter === "all" || e.staff_name === entryStaffFilter) &&
                      (entryActivityFilter === "all" || e.activity_category === entryActivityFilter) &&
                      (entryStatusFilter === "all" || e.status === entryStatusFilter) &&
                      (!entryDateFrom || (e.work_date && e.work_date >= entryDateFrom)) &&
                      (!entryDateTo || (e.work_date && e.work_date <= entryDateTo))
                    );
                    const displayedEntries = sortTrackerEntriesNewestFirst(filteredEntries);
                    return (
                      <section className="apt-card apt-recent-entries">
                        <span className="apt-kicker">Timesheet position</span>
                        <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 14 }}>
                          <div><div style={{ fontSize: 11, color: "#8a927c", textTransform: "uppercase" }}>Total recorded</div><div style={{ fontSize: 18, fontWeight: 700 }}>{number(selected.entrySummary?.submittedHours || 0)} hrs</div></div>
                          <div><div style={{ fontSize: 11, color: "#8a927c", textTransform: "uppercase" }}>Approved</div><div style={{ fontSize: 18, fontWeight: 700, color: "#2c6a34" }}>{number(selected.entrySummary?.approvedHours || 0)} hrs</div></div>
                          <div><div style={{ fontSize: 11, color: "#8a927c", textTransform: "uppercase" }}>Awaiting approval</div><div style={{ fontSize: 18, fontWeight: 700, color: "#c98a1e" }}>{number(selected.entrySummary?.awaitingHours || 0)} hrs</div></div>
                          <div><div style={{ fontSize: 11, color: "#8a927c", textTransform: "uppercase" }}>Kilometres recorded</div><div style={{ fontSize: 18, fontWeight: 700 }}>{new Intl.NumberFormat("en-AU", { maximumFractionDigits: 2 }).format(totalKilometres)} km</div></div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                          <h3 style={{ margin: 0 }}>Timesheet entries</h3>
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            <button type="button" className="apt-import-toggle" aria-expanded={timesheetImportOpen} aria-controls="project-timesheet-import" onClick={() => { setMissedEntryOpen(false); setTimesheetImportOpen((current) => !current); }}>
                              <FileSpreadsheet size={14} /> {timesheetImportOpen ? "Close importer" : "Import weekly timesheets"}
                            </button>
                            <button
                              type="button"
                              onClick={() => (missedEntryOpen ? setMissedEntryOpen(false) : openMissedEntry())}
                              style={{ background: missedEntryOpen ? "rgba(231,201,121,0.14)" : "#1f5a34", color: missedEntryOpen ? "#e7c979" : "#fff", border: "1px solid #e7c979", borderRadius: 8, padding: "7px 13px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                            >
                              {missedEntryOpen ? "Cancel" : "Log missed entry"}
                            </button>
                          </div>
                        </div>
                        {timesheetImportOpen ? <div id="project-timesheet-import" ref={importSectionRef} tabIndex={-1} className="apt-import-mount" aria-label="Weekly timesheet import workspace"><AdminTimesheetImporter session={session} onClose={() => setTimesheetImportOpen(false)} onImported={async () => { setSelectedEntryIds(new Set()); await load({ silent: true }); }} /></div> : null}
                        {missedEntryOpen ? (
                          <div style={{ margin: "10px 0 16px", padding: 14, border: "1px solid rgba(231,201,121,0.3)", borderRadius: 10, background: "rgba(4,24,14,0.4)" }}>
                            <p style={{ margin: "0 0 10px", fontSize: 11.5, color: "#a9c0a4" }}>
                              This logs an entry exactly as if the staff member had submitted it themselves — they'll be notified it was added on their behalf.
                            </p>
                            {missedEntryLoading ? (
                              <p style={{ fontSize: 12.5, color: "#a9c0a4" }}>Loading eligible staff…</p>
                            ) : missedEntryStaff.length === 0 ? (
                              <p style={{ fontSize: 12.5, color: "#e0b9a0" }}>No staff have an active allocation on this project.</p>
                            ) : (
                              <>
                                {missedEntryError ? <p style={{ fontSize: 12, color: "#ffb7ae", margin: "0 0 10px" }}>{missedEntryError}</p> : null}
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8, marginBottom: 8 }}>
                                  <select value={missedEntryForm.staffUserId} onChange={(e) => setMissedEntryForm((f) => ({ ...f, staffUserId: e.target.value }))}>
                                    <option value="">Staff member…</option>
                                    {missedEntryStaff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                  </select>
                                  <select
                                    value={missedEntryForm.sourceId}
                                    onChange={(e) => setMissedEntryForm((f) => ({ ...f, sourceId: e.target.value, allocationId: "" }))}
                                  >
                                    <option value="">Budget source…</option>
                                    {selected.sources.map((s) => <option key={s.id} value={s.id}>{s.source_name}</option>)}
                                  </select>
                                  <select
                                    value={missedEntryForm.allocationId}
                                    onChange={(e) => setMissedEntryForm((f) => ({ ...f, allocationId: e.target.value }))}
                                    disabled={!missedEntryForm.sourceId}
                                  >
                                    <option value="">Allocation…</option>
                                    {(selected.sources.find((s) => s.id === missedEntryForm.sourceId)?.allocations || [])
                                      .filter((a) => a.status === "active" && a.staff_visible)
                                      .map((a) => <option key={a.id} value={a.id}>{a.allocation_name}</option>)}
                                  </select>
                                </div>
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8, marginBottom: 8 }}>
                                  <input type="date" value={missedEntryForm.workDate} onChange={(e) => setMissedEntryForm((f) => ({ ...f, workDate: e.target.value }))} />
                                  <select value={missedEntryForm.activityCategory} onChange={(e) => setMissedEntryForm((f) => ({ ...f, activityCategory: e.target.value }))}>
                                    <option value="">Activity category…</option>
                                    {STANDARD_WORK_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                                  </select>
                                  <input type="number" min="0" step="0.25" placeholder="Hours" value={missedEntryForm.hours} onChange={(e) => setMissedEntryForm((f) => ({ ...f, hours: e.target.value }))} />
                                </div>
                                <textarea
                                  placeholder="What was done — same as a normal timesheet description"
                                  value={missedEntryForm.activityInformation}
                                  onChange={(e) => setMissedEntryForm((f) => ({ ...f, activityInformation: e.target.value }))}
                                  style={{ width: "100%", minHeight: 60, marginBottom: 8, boxSizing: "border-box" }}
                                />
                                <div style={{ display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between", flexWrap: "wrap" }}>
                                  <select value={missedEntryForm.status} onChange={(e) => setMissedEntryForm((f) => ({ ...f, status: e.target.value }))}>
                                    <option value="completed">Completed</option>
                                    <option value="active">Active</option>
                                  </select>
                                  <button
                                    type="button"
                                    disabled={missedEntrySaving || !missedEntryForm.staffUserId || !missedEntryForm.allocationId || !missedEntryForm.workDate || !missedEntryForm.activityCategory || !missedEntryForm.activityInformation || !missedEntryForm.hours}
                                    onClick={submitMissedEntry}
                                    style={{ background: "#1f5a34", color: "#fff", border: "none", borderRadius: 8, padding: "9px 16px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", opacity: missedEntrySaving ? 0.6 : 1 }}
                                  >
                                    {missedEntrySaving ? "Saving…" : "Save entry"}
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        ) : null}
                        {entryEditor ? (
                          <div className="apt-entry-editor" role="region" aria-label="Edit tracker entry">
                            <div className="apt-entry-editor__head">
                              <div><span className="apt-kicker">Administrator correction</span><h4>Edit {entryEditor.staffName}&apos;s entry</h4></div>
                              <button type="button" className="aps-secondary" onClick={() => setEntryEditor(null)} disabled={Boolean(entryMutationBusy)}>Cancel</button>
                            </div>
                            {allEntries.find((entry) => entry.id === entryEditor.id)?.custom_data?.budget_assignment === "unassigned" ? <p className="apt-entry-editor__help">No budget assignment. Correction retains the original assignment and historical charge snapshot.</p> : null}
                            <div className="apt-entry-editor__grid">
                              <label>Work date<input type="date" value={entryEditor.workDate} onChange={(event) => setEntryEditor((current) => ({ ...current, workDate: event.target.value }))} /></label>
                              <label>Activity category<select value={entryEditor.activityCategory} onChange={(event) => setEntryEditor((current) => ({ ...current, activityCategory: event.target.value }))}>
                                {!STANDARD_WORK_CATEGORIES.includes(entryEditor.originalCategory) ? <option value={entryEditor.originalCategory}>{entryEditor.originalCategory || "Uncategorised"} (original)</option> : null}
                                {STANDARD_WORK_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                              </select></label>
                              <label>Hours<input type="number" min="0" max="24" step="0.25" value={entryEditor.hours} onChange={(event) => setEntryEditor((current) => ({ ...current, hours: event.target.value }))} /></label>
                              <label>Status<select value={entryEditor.status} onChange={(event) => setEntryEditor((current) => ({ ...current, status: event.target.value }))}>
                                <option value="not_commenced">Not commenced</option><option value="active">Active</option><option value="need_info">Information required</option><option value="paused_other">Paused</option><option value="qa_review">QA review</option><option value="completed">Completed</option>
                              </select></label>
                              <label className="apt-entry-editor__wide">Description<textarea rows={3} value={entryEditor.activityInformation} onChange={(event) => setEntryEditor((current) => ({ ...current, activityInformation: event.target.value }))} /></label>
                              <label className="apt-entry-editor__wide">Notable issues<textarea rows={2} value={entryEditor.notableIssues} onChange={(event) => setEntryEditor((current) => ({ ...current, notableIssues: event.target.value }))} /></label>
                              <label className="apt-entry-editor__wide">Correction note <span className="apt-entry-editor__requirement">Optional — recorded in the audit trail if supplied</span><textarea rows={2} value={entryEditor.correctionReason} aria-describedby="tracker-correction-reason-help" placeholder="Optional context for this correction." onChange={(event) => setEntryEditor((current) => ({ ...current, correctionReason: event.target.value }))} /></label>
                            </div>
                            <p id="tracker-correction-reason-help" className="apt-entry-editor__help">The original entry and the correction are retained in the audit trail. If no note is added, the system records that this was an administrator correction.</p>
                            <button type="button" className="aps-primary" disabled={Boolean(entryMutationBusy) || !entryEditor.workDate || (entryEditor.activityCategory !== entryEditor.originalCategory && !STANDARD_WORK_CATEGORIES.includes(entryEditor.activityCategory)) || !entryEditor.activityInformation.trim() || entryEditor.hours === ""} onClick={saveEntryEdit}>
                              <CheckCircle2 size={14} /> {entryMutationBusy ? "Saving correction…" : "Save corrected entry"}
                            </button>
                          </div>
                        ) : null}
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
                          <select value={entryStaffFilter} onChange={(e) => setEntryStaffFilter(e.target.value)}>
                            <option value="all">All staff</option>
                            {staffOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                          <select value={entryActivityFilter} onChange={(e) => setEntryActivityFilter(e.target.value)}>
                            <option value="all">All activities</option>
                            {activityOptions.map((a) => <option key={a} value={a}>{a}</option>)}
                          </select>
                          <select value={entryStatusFilter} onChange={(e) => setEntryStatusFilter(e.target.value)}>
                            <option value="all">All statuses</option>
                            <option value="active">Active</option>
                            <option value="completed">Completed</option>
                          </select>
                          <input type="date" value={entryDateFrom} onChange={(e) => setEntryDateFrom(e.target.value)} title="From date" />
                          <input type="date" value={entryDateTo} onChange={(e) => setEntryDateTo(e.target.value)} title="To date" />
                          {(entryStaffFilter !== "all" || entryActivityFilter !== "all" || entryStatusFilter !== "all" || entryDateFrom || entryDateTo) ? (
                            <button type="button" onClick={() => { setEntryStaffFilter("all"); setEntryActivityFilter("all"); setEntryStatusFilter("all"); setEntryDateFrom(""); setEntryDateTo(""); }} style={{ background: "none", border: "1px solid #3a4a3a", color: "#cfe0c8", borderRadius: 6, padding: "4px 10px", fontSize: 12, cursor: "pointer" }}>Clear filters</button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setSelectedEntryIds((current) => {
                              const next = new Set(current);
                              if (filteredEntries.every((entry) => next.has(entry.id))) filteredEntries.forEach((entry) => next.delete(entry.id));
                              else filteredEntries.forEach((entry) => next.add(entry.id));
                              return next;
                            })}
                            disabled={!filteredEntries.length || Boolean(entryMutationBusy)}
                            className="apt-entry-select-all"
                          >
                            {filteredEntries.length && filteredEntries.every((entry) => selectedEntryIds.has(entry.id)) ? "Clear visible" : "Select visible"}
                          </button>
                          {selectedEntryIds.size ? (
                            <>
                              <span className="apt-entry-selection-count">{selectedEntryIds.size} selected</span>
                              <button type="button" className="apt-entry-bulk-delete" onClick={() => bulkDeleteEntries(allEntries.filter((entry) => selectedEntryIds.has(entry.id)))} disabled={Boolean(entryMutationBusy)}>
                                <Trash2 size={13} /> {entryMutationBusy === "bulk" ? "Deleting…" : "Delete selected"}
                              </button>
                            </>
                          ) : null}
                        </div>
                        {filteredEntries.length ? (
                          <div className="apt-timesheet-table-wrap" role="region" aria-label="Timesheet entries table" tabIndex={0}>
                            <table className="apt-timesheet-table">
                              <colgroup>
                                <col className="apt-timesheet-col--select" />
                                <col className="apt-timesheet-col--date" />
                                <col className="apt-timesheet-col--staff" />
                                <col className="apt-timesheet-col--budget" />
                                <col className="apt-timesheet-col--activity" />
                                <col className="apt-timesheet-col--description" />
                                <col className="apt-timesheet-col--hours" />
                                <col className="apt-timesheet-col--km" />
                                <col className="apt-timesheet-col--status" />
                                <col className="apt-timesheet-col--actions" />
                              </colgroup>
                              <thead>
                                <tr style={{ textAlign: "left", borderBottom: "1px solid #3a4a3a" }}>
                                  <th className="apt-entry-select-col" aria-label="Select entries"><input type="checkbox" aria-label="Select all visible timesheet entries" checked={Boolean(filteredEntries.length) && filteredEntries.every((entry) => selectedEntryIds.has(entry.id))} onChange={() => setSelectedEntryIds((current) => { const next = new Set(current); if (filteredEntries.every((entry) => next.has(entry.id))) filteredEntries.forEach((entry) => next.delete(entry.id)); else filteredEntries.forEach((entry) => next.add(entry.id)); return next; })} disabled={!filteredEntries.length || Boolean(entryMutationBusy)} /></th>
                                  <th style={{ padding: "6px 8px" }}>Date</th>
                                  <th style={{ padding: "6px 8px" }}>Staff</th>
                                  <th style={{ padding: "6px 8px" }}>Budget assignment</th>
                                  <th style={{ padding: "6px 8px" }}>Activity</th>
                                  <th style={{ padding: "6px 8px" }}>Description</th>
                                  <th style={{ padding: "6px 8px" }}>Hours</th>
                                  <th style={{ padding: "6px 8px" }}>Km</th>
                                  <th style={{ padding: "6px 8px" }}>Status</th>
                                  <th style={{ padding: "6px 8px" }}>Actions</th>
                                </tr>
                              </thead>
                              <tbody>
                                {displayedEntries.map((entry) => (
                                  <tr key={entry.id} style={{ borderBottom: "1px solid #2a3a2a" }}>
                                    <td className="apt-entry-select-col"><input type="checkbox" aria-label={`Select ${entry.staff_name}'s ${formatTrackerDate(entry.work_date)} timesheet entry`} checked={selectedEntryIds.has(entry.id)} onChange={() => setSelectedEntryIds((current) => { const next = new Set(current); if (next.has(entry.id)) next.delete(entry.id); else next.add(entry.id); return next; })} disabled={Boolean(entryMutationBusy)} /></td>
                                    <td style={{ padding: "6px 8px" }}>{formatTrackerDate(entry.work_date)}</td>
                                    <td style={{ padding: "6px 8px" }}>
                                      {entry.staff_name}
                                      {entry.entered_by_admin_id ? <span title="Logged by an admin on this staff member's behalf" style={{ marginLeft: 6, fontSize: 9.5, fontWeight: 700, color: "#e7c979", border: "1px solid rgba(231,201,121,0.4)", borderRadius: 4, padding: "1px 5px" }}>ADMIN</span> : null}
                                    </td>
                                    <td style={{ padding: "6px 8px" }}>{entry.budget_source_id === null && entry.budget_allocation_id === null && entry.custom_data?.budget_assignment === "unassigned" ? "No budget assignment" : selected.sources.flatMap((source) => source.allocations || []).find((allocation) => allocation.id === entry.budget_allocation_id)?.allocation_name || "Allocated history"}</td>
                                    <td style={{ padding: "6px 8px" }}>{entry.activity_category}</td>
                                    <td style={{ padding: "6px 8px" }}>
                                      {entry.activity_information ? (
                                        <details className="apt-entry-description">
                                          <summary>
                                            <span className="apt-entry-description__preview">{entry.activity_information}</span>
                                            <span className="apt-entry-description__more">Show more</span>
                                            <span className="apt-entry-description__less">Show less</span>
                                          </summary>
                                          <div className="apt-entry-description__full">{entry.activity_information}</div>
                                        </details>
                                      ) : "—"}
                                    </td>
                                    <td style={{ padding: "6px 8px" }}>{number(entry.hours)}</td>
                                    <td style={{ padding: "6px 8px" }}>{entry.custom_data?.km ?? entry.custom_data?.kilometres ?? "—"}</td>
                                    <td style={{ padding: "6px 8px" }}>
                                      <em className={`apt-allocation-state ${entry.status === "completed" ? "on_track" : "watch"}`}>{entry.status.replaceAll("_", " ")}</em>
                                    </td>
                                    <td style={{ padding: "6px 8px" }}>
                                      <div className="apt-entry-actions">
                                        <button type="button" onClick={() => editEntry(entry)} disabled={Boolean(entryMutationBusy)} title="Edit tracker entry" aria-label={`Edit ${entry.staff_name}'s ${formatTrackerDate(entry.work_date)} timesheet entry`}><Pencil size={13} /> Edit</button>
                                        <button type="button" className="danger" onClick={() => deleteEntry(entry)} disabled={Boolean(entryMutationBusy)} title="Delete tracker entry" aria-label={`Delete ${entry.staff_name}'s ${formatTrackerDate(entry.work_date)} timesheet entry`}><Trash2 size={13} /> Delete</button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <p>{allEntries.length ? "No entries match the selected filters." : "No staff tracker entries have been submitted."}</p>
                        )}
                      </section>
                    );
                  })() : null}

                  {detailView === "activities" && (selected.activityPosition || []).length ? (
                    <section className="apt-card">
                      <span className="apt-kicker">Activity position</span>
                      <h3>What's allocated, who owns it, what's left</h3>
                      <p className="apt-activity-override-intro">Staff update their own assigned activities in My Projects → Work activities. Use an administrator override only when an authorised correction is needed; status history, schedule and notification feedback is shown after saving.</p>
                      {activityOverride ? (
                        <div className="apt-activity-override" role="region" aria-label="Administrator activity status override">
                          <div className="apt-entry-editor__head">
                            <div><span className="apt-kicker">Administrator override</span><h4>{activityOverride.title}</h4><p>{activityOverride.assignedTo || "Unassigned"}</p></div>
                            <button type="button" className="aps-secondary" onClick={() => setActivityOverride(null)} disabled={activityOverrideBusy}>Cancel</button>
                          </div>
                          <div className="apt-activity-override__grid">
                            <label>Delivery status<select value={activityOverride.status} onChange={(event) => setActivityOverride((current) => ({ ...current, status: event.target.value }))}>
                              <option value="not_commenced">Not commenced</option><option value="active">Active</option><option value="need_info">Information required</option><option value="paused_other">Paused</option><option value="qa_review">QA review</option><option value="completed">Completed</option>
                            </select></label>
                            <label>Completion (%)<input type="number" min="0" max="100" step="5" value={activityOverride.status === "completed" ? 100 : activityOverride.progressPercent} disabled={activityOverride.status === "completed"} onChange={(event) => setActivityOverride((current) => ({ ...current, progressPercent: event.target.value }))} /></label>
                            <label className="apt-entry-editor__wide">Override reason <span className="apt-entry-editor__requirement">Required for the audit trail — {activityOverride.reason.trim().length}/10 characters</span><textarea rows={2} value={activityOverride.reason} placeholder="Explain the authorised reason for overriding this staff work activity." onChange={(event) => setActivityOverride((current) => ({ ...current, reason: event.target.value }))} /></label>
                          </div>
                          <button type="button" className="aps-primary" disabled={activityOverrideBusy || activityOverride.reason.trim().length < 10} onClick={saveActivityOverride}>
                            <CheckCircle2 size={14} /> {activityOverrideBusy ? "Saving override…" : activityOverride.reason.trim().length < 10 ? "Add override reason to save" : "Save status override"}
                          </button>
                        </div>
                      ) : null}
                      <div style={{ overflowX: "auto" }}>
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                          <thead>
                            <tr style={{ textAlign: "left", borderBottom: "1px solid #3a4a3a" }}>
                              <th style={{ padding: "6px 8px" }}>Activity</th>
                              <th style={{ padding: "6px 8px" }}>Assigned to</th>
                              <th style={{ padding: "6px 8px" }}>Allocated hrs</th>
                              <th style={{ padding: "6px 8px" }}>Actual hrs</th>
                              <th style={{ padding: "6px 8px" }}>Remaining hrs</th>
                              <th style={{ padding: "6px 8px" }}>Status</th>
                              <th style={{ padding: "6px 8px" }}>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selected.activityPosition.map((row) => (
                              <tr key={row.id} style={{ borderBottom: "1px solid #2a3a2a" }}>
                                <td style={{ padding: "6px 8px" }}>{row.title}</td>
                                <td style={{ padding: "6px 8px" }}>{row.assignedTo}</td>
                                <td style={{ padding: "6px 8px" }}>{row.allocatedHours ?? "—"}</td>
                                <td style={{ padding: "6px 8px" }}>{row.actualHours}</td>
                                <td style={{ padding: "6px 8px", color: row.remainingHours !== null && row.remainingHours < 0 ? "#a5342a" : "inherit" }}>{row.remainingHours ?? "—"}</td>
                                <td style={{ padding: "6px 8px" }}><em className={`apt-allocation-state ${row.status === "completed" ? "on_track" : "watch"}`}>{(row.status || "").replaceAll("_", " ")}</em></td>
                                <td style={{ padding: "6px 8px" }}><button type="button" className="apt-activity-override-button" onClick={() => openActivityOverride(row)} disabled={activityOverrideBusy || !row.staffUserId} title={row.staffUserId ? `Override ${row.title} delivery status` : "Assign a staff member before overriding an activity status"}><Pencil size={13} /> Override</button></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  ) : detailView === "activities" ? <section className="apt-card"><p className="apt-no-allocation">No active work activities are available for this project.</p></section> : null}

                </aside>
              </div>
              </> : null}
            </div>
          </div>

          {sourceEditor ? (
            <SourceEditor
              source={sourceEditor}
              setSource={setSourceEditor}
              onSave={saveSource}
              onCancel={() => setSourceEditor(null)}
              saving={saving}
            />
          ) : null}
          {allocationEditor ? (
            <AllocationEditor
              allocation={allocationEditor}
              setAllocation={setAllocationEditor}
              sources={selected.sources}
              onSave={saveAllocation}
              onCancel={() => setAllocationEditor(null)}
              saving={saving}
            />
          ) : null}

          {healthOverrideOpen ? (
            <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 300 }} onClick={() => setHealthOverrideOpen(false)}>
              <div style={{ width: "100%", maxWidth: 440, background: "#fff", borderRadius: 12, padding: 22 }} onClick={(e) => e.stopPropagation()}>
                <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>Override project status</h3>
                <p style={{ margin: "0 0 12px", fontSize: 12.5, color: "#6b7280" }}>
                  System would currently show <strong>{selected.computedHealth}</strong> based on budget and activity data. An override is visible to anyone viewing this project, with your note attached.
                </p>
                <label style={{ display: "block", marginBottom: 10 }}>
                  <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#6b7280", marginBottom: 4 }}>Status</span>
                  <select value={overrideStatus} onChange={(e) => setOverrideStatus(e.target.value)} style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid #d9d3c6" }}>
                    <option>On Track</option><option>Watch</option><option>At Risk</option>
                  </select>
                </label>
                <label style={{ display: "block", marginBottom: 14 }}>
                  <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#6b7280", marginBottom: 4 }}>Note — why does this differ from the computed status</span>
                  <textarea rows={3} value={overrideNote} onChange={(e) => setOverrideNote(e.target.value)} style={{ width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid #d9d3c6", boxSizing: "border-box", fontFamily: "inherit" }} />
                </label>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  {selected.healthOverridden ? (
                    <button type="button" onClick={() => submitHealthOverride(null, null)} disabled={overrideBusy} style={{ background: "none", border: "1px solid #d9d3c6", borderRadius: 6, padding: "8px 14px", fontSize: 12.5, cursor: "pointer" }}>Clear override</button>
                  ) : <span />}
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" onClick={() => setHealthOverrideOpen(false)} style={{ background: "none", border: "1px solid #d9d3c6", borderRadius: 6, padding: "8px 14px", fontSize: 12.5, cursor: "pointer" }}>Cancel</button>
                    <button type="button" onClick={() => submitHealthOverride(overrideStatus, overrideNote)} disabled={overrideBusy} style={{ background: "#1f5a34", color: "#fff", border: "none", borderRadius: 6, padding: "8px 14px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>Save override</button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
      {!selected && timesheetImportOpen ? <div id="project-timesheet-import" ref={importSectionRef} tabIndex={-1} className="apt-import-mount" aria-label="Weekly timesheet import workspace"><AdminTimesheetImporter session={session} onClose={() => setTimesheetImportOpen(false)} onImported={async () => { setSelectedEntryIds(new Set()); await load({ silent: true }); }} /></div> : null}
    </section>
  );
}

function TrackerDetailTabs({ detailView, setDetailView, qaVisibility }) {
  const tabs = [
    ["overview", "Overview"],
    ["budget", "Budget & variations"],
    ["role-costs", "Role Cost Overview"],
    ["timesheets", "Timesheets"],
    ["activities", "Work activities"],
    ...(qaVisibility === "visible" ? [["qa", "Internal QA"]] : []),
  ];
  return (
    <nav className="apt-tabs apt-detail-tabs" aria-label="Selected project details">
      {tabs.map(([value, label]) => (
        <button type="button" key={value} className={detailView === value ? "selected" : ""} aria-current={detailView === value ? "page" : undefined} onClick={() => setDetailView(value)}>
          {value === "overview" ? <BarChart3 size={14} /> : value === "timesheets" ? <ClipboardList size={14} /> : value === "activities" ? <CheckCircle2 size={14} /> : <FileSpreadsheet size={14} />} {label}
        </button>
      ))}
    </nav>
  );
}
function Metric({ label, value, tone = "" }) {
  return (
    <div className={`apt-metric ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
function SourceEditor({ source, setSource, onSave, onCancel, saving }) {
  const update = (key, value) => setSource({ ...source, [key]: value });
  return (
    <div className="apt-modal-backdrop" role="presentation">
      <section
        className="apt-editor"
        role="dialog"
        aria-modal="true"
        aria-label="Budget source editor"
      >
        <div className="apt-card-head">
          <div>
            <span className="apt-kicker">Commercial baseline</span>
            <h3>{source.id ? "Edit budget source" : "Add budget source"}</h3>
          </div>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
        <div className="apt-editor-grid">
          <label>
            Code
            <input
              value={source.sourceCode}
              onChange={(event) => update("sourceCode", event.target.value)}
              placeholder="e.g. VAR-01"
            />
          </label>
          <label>
            Name
            <input
              value={source.sourceName}
              onChange={(event) => update("sourceName", event.target.value)}
              placeholder="e.g. Additional fauna survey"
            />
          </label>
          <label>
            Type
            <select
              value={source.sourceType}
              onChange={(event) => update("sourceType", event.target.value)}
            >
              <option value="original">Original scope</option>
              <option value="variation">Approved variation</option>
              <option value="internal_reallocation">
                Internal reallocation
              </option>
            </select>
          </label>
          <label>
            Approval
            <select
              value={source.approvalStatus}
              onChange={(event) => update("approvalStatus", event.target.value)}
            >
              <option value="draft">Draft</option>
              <option value="pending_approval">Pending approval</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="closed">Closed</option>
            </select>
          </label>
          <label>
            Approved budget (AUD)
            <input
              inputMode="decimal"
              value={source.approvedValue}
              onChange={(event) => update("approvedValue", event.target.value)}
            />
          </label>
          <label>
            Approved hours
            <input
              inputMode="decimal"
              value={source.approvedHours}
              onChange={(event) => update("approvedHours", event.target.value)}
            />
          </label>
          <label>
            Effective date
            <input
              type="date"
              value={source.effectiveDate}
              onChange={(event) => update("effectiveDate", event.target.value)}
            />
          </label>
          <label>
            Service month (optional)
            <input type="month" value={serviceMonthForSource(source)} onChange={(event) => setSource({ ...source, ...monthBudgetPeriod(event.target.value) })} />
            <small>{budgetPeriodLabel(source) ? `Current service period: ${budgetPeriodLabel(source)}. ` : ""}Leave blank for an unrestricted source. A month restricts work dates to its first through last day. Enter explicitly approved values for each new month; do not duplicate the original baseline.</small>
          </label>
          {source.sourceType === "variation" ? (
            <label className="wide">
              Variation reason
              <textarea
                value={source.variationReason}
                onChange={(event) =>
                  update("variationReason", event.target.value)
                }
              />
            </label>
          ) : null}
        </div>
        <button
          type="button"
          className="apt-save"
          onClick={onSave}
          disabled={saving}
        >
          {saving ? "Saving…" : "Save budget source"}
        </button>
      </section>
    </div>
  );
}
function AllocationEditor({
  allocation,
  setAllocation,
  sources,
  onSave,
  onCancel,
  saving,
}) {
  const update = (key, value) => setAllocation({ ...allocation, [key]: value });
  return (
    <div className="apt-modal-backdrop" role="presentation">
      <section
        className="apt-editor"
        role="dialog"
        aria-modal="true"
        aria-label="Budget allocation editor"
      >
        <div className="apt-card-head">
          <div>
            <span className="apt-kicker">Operational allocation</span>
            <h3>{allocation.id ? "Edit allocation" : "Add allocation"}</h3>
          </div>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
        <div className="apt-editor-grid">
          <label>
            Budget source
            <select
              value={allocation.sourceId}
              onChange={(event) => update("sourceId", event.target.value)}
            >
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.source_name} · {source.source_code}
                </option>
              ))}
            </select>
          </label>
          <label>
            Allocation code
            <input
              value={allocation.allocationCode}
              onChange={(event) => update("allocationCode", event.target.value)}
              placeholder="e.g. FIELD"
            />
          </label>
          <label className="wide">
            Allocation name
            <input
              value={allocation.allocationName}
              onChange={(event) => update("allocationName", event.target.value)}
              placeholder="e.g. Fieldwork and travel"
            />
          </label>
          <label>
            Approved value (AUD)
            <input
              inputMode="decimal"
              value={allocation.allocationValue}
              onChange={(event) =>
                update("allocationValue", event.target.value)
              }
            />
          </label>
          <label>
            Approved hours
            <input
              inputMode="decimal"
              value={allocation.allocationHours}
              onChange={(event) =>
                update("allocationHours", event.target.value)
              }
            />
          </label>
          <label>
            Cached hours consumed (reconciliation only)
            <input
              inputMode="decimal"
              value={allocation.hoursConsumed}
              onChange={(event) => update("hoursConsumed", event.target.value)}
            />
          </label>
          <label>
            Cached quote-rate spend (reconciliation only)
            <input
              inputMode="decimal"
              value={allocation.chargeOutSpend ?? ""}
              readOnly
              aria-readonly="true"
            />
          </label>
          <label>
            Allocation internal spend (reconciliation only)
            <input
              inputMode="decimal"
              value={allocation.internalCost ?? ""}
              readOnly
              aria-readonly="true"
            />
          </label>
          <label>
            Threshold %
            <input
              inputMode="numeric"
              value={allocation.thresholdPercent}
              onChange={(event) =>
                update("thresholdPercent", event.target.value)
              }
            />
          </label>
          <label>
            Status
            <select
              value={allocation.status}
              onChange={(event) => update("status", event.target.value)}
            >
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              <option value="closed">Closed</option>
            </select>
          </label>
          <label className="apt-check">
            <input
              type="checkbox"
              checked={allocation.staffVisible}
              onChange={(event) => update("staffVisible", event.target.checked)}
            />{" "}
            Available to allocated staff
          </label>
        </div>
        <button
          type="button"
          className="apt-save"
          onClick={onSave}
          disabled={saving}
        >
          {saving ? "Saving…" : "Save allocation"}
        </button>
      </section>
    </div>
  );
}
