"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  FolderPlus,
  ArrowLeft,
  Plus,
  Trash2,
  Save,
  Users,
  Calendar,
  ClipboardList,
  AlertCircle,
  CheckCircle2,
  GripVertical,
  ClipboardCheck,
  Check,
} from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import ProjectGantt from "./ProjectGantt";
import ProjectChargeRates from "./ProjectChargeRates";
import ProjectQADashboard from "./ProjectQADashboard";
import { qaConfigurationSummary, qaWorkspaceStateUpdate } from "../lib/qa/configuration.mjs";
import { PROJECT_SOURCES_CHANGED } from "../lib/projectSourceSignals";
import { ACTIVITY_STATUS } from "./ProjectHealth";
import { TIME_CATEGORIES, wbsForDeliverable } from "../lib/ecologicalWbs";
import { monthlyBudgetInputError } from "../lib/projectSetupBudgetBasis";
import { signalProjectSourceChange } from "../lib/projectSourceSignals";
import {
  activitySelectionKey,
  withActivityClientId,
  stripActivityUiFields,
  activityRemovalConfirmation,
  retireSelectedWorkActivities,
} from "../lib/workActivitySelection";

// Activities are detailed WBS steps; the generated title supplies detail while
// new category choices use the shared tracker work categories.
const TASK_CATEGORIES = TIME_CATEGORIES;
const MANUAL_ACTIVITY_DELIVERABLE = "__manual_work_activities__";
const ACKNOWLEDGED_ASSIGNEE_STATUSES = new Set(["accepted", "actioned"]);

// Keep the editor's many-to-one shape independent from the legacy scalar
// activity field. The API can progressively adopt `assignees`, while the first
// person remains available to older drafts and endpoint implementations.
const normaliseAssignees = (rawAssignees, fallback = {}) => {
  const candidates = Array.isArray(rawAssignees)
    ? rawAssignees
    : (fallback.staffUserId || fallback.staff_user_id ? [fallback] : []);
  const seen = new Set();
  return candidates.reduce((normalised, assignee) => {
    const staffUserId = assignee?.staffUserId || assignee?.staff_user_id || "";
    if (!staffUserId || seen.has(staffUserId)) return normalised;
    seen.add(staffUserId);
    normalised.push({
      staffUserId,
      allocatedHours: assignee?.allocatedHoursTbc === true || assignee?.allocated_hours_tbc === true ? "" : assignee?.allocatedHours ?? assignee?.allocated_hours ?? "",
      allocatedHoursTbc: assignee?.allocatedHoursTbc === true || assignee?.allocated_hours_tbc === true || assignee?.allocatedHours === "",
      acceptanceStatus: assignee?.acceptanceStatus || assignee?.acceptance_status || "awaiting_response",
      responseNote: assignee?.responseNote ?? assignee?.response_note ?? "",
    });
    return normalised;
  }, []);
};

const activityAssignees = (activity = {}) => normaliseAssignees(activity.assignees, {
  staffUserId: activity.staffUserId || activity.staff_user_id || "",
  allocatedHours: activity.allocatedHours ?? activity.allocated_hours ?? activity.budgetHours ?? activity.budget_hours ?? "",
  acceptanceStatus: activity.acceptanceStatus || activity.acceptance_status || "awaiting_response",
  responseNote: activity.responseNote ?? activity.response_note ?? "",
});

const withActivityAssignees = (activity, assignees) => {
  const nextAssignees = normaliseAssignees(assignees);
  return {
    ...activity,
    assignees: nextAssignees,
    staffUserIds: nextAssignees.map((assignee) => assignee.staffUserId),
    staffUserId: nextAssignees[0]?.staffUserId || "",
  };
};

const hydrateActivityDraft = (activity) => withActivityClientId(withActivityAssignees({
  ...stripActivityUiFields(activity),
  ...(activity.clientId ? { clientId: activity.clientId } : {}),
}, activityAssignees(activity)));
const acknowledgedAssigneeCount = (assignees) => assignees.filter((assignee) => ACKNOWLEDGED_ASSIGNEE_STATUSES.has(assignee.acceptanceStatus)).length;

const createBlankActivity = (deliverableId = "") => withActivityClientId({
  staffUserId: "",
  staffUserIds: [],
  assignees: [],
  taskCategory: "",
  title: "",
  detail: "",
  budgetHours: "",
  dueDate: "",
  startDate: "",
  milestone: false,
  scheduleItemId: "",
  deliverableId,
  status: "not_commenced",
  acceptanceStatus: "awaiting_response",
  responseNote: "",
  progressPercent: 0,
  locked: false,
});
const BLANK_PROJECT = {
  name: "",
  clientName: "",
  clientContact: "",
  sharepointLink: "",
  sharepointLabel: "Project workspace",
  scopeOfWorks: "",
  projectLeadUserId: "",
  description: "",
  startDate: "",
  endDate: "",
  budgetHours: "",
  budgetDollars: "",
  defaultHourlyRate: "",
  status: "planning",
};

const PROJECT_STATUS = [
  { value: "planning", label: "Planning" },
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On hold" },
  { value: "complete", label: "Complete" },
  { value: "archived", label: "Archived" },
];

const PROJECT_SETUP_STAGES = [
  { key: "details", label: "Initiation", help: "Confirm the accepted project, client, scope, dates, manager and approved budget." },
  { key: "team", label: "PMP team", help: "Allocate the project team, roles, hours and rates." },
  { key: "deliverables", label: "Deliverables", help: "Define the outputs the project must produce." },
  { key: "activities", label: "Work activities", help: "Break deliverables into assigned, budgeted and dated activities. Set delivery status and completion in the next Schedule step." },
  { key: "schedule", label: "Schedule", help: "Review the delivery sequence, milestones, status and completion measures for linked work activities." },
  { key: "qa", label: "QA process setup", help: "Configure this project’s QA pathway, named delegates, due dates and authorised N/A decisions. Saving configuration does not grant commencement approval." },
  { key: "review", label: "Review & activate", help: "Complete readiness checks and record the Senior Ecologist approval gate." },
];

export default function AdminProjectSetup({ initialProjectId = null, onOpenTracker = null, onOpenCloseOut = null, onOpenInternalQa = null, qaVisibility = "hidden" }) {
  const { session } = useAuth();
  const [view, setView] = useState("list"); // list | detail
  const [projects, setProjects] = useState([]);
  const [staff, setStaff] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const tokenRef = useRef(session?.access_token || "");
  tokenRef.current = session?.access_token || "";
  const auth = useCallback(
    async (method, url, body) => {
      if (!tokenRef.current) throw new Error("Sign in before accessing project records.");
      const response = await fetch(url, {
        method,
        ...(method === "GET" ? { cache: "no-store" } : {}),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenRef.current}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.ok && method !== "GET" && url.startsWith("/api/projects")) {
        signalProjectSourceChange(url);
      }
      return response;
    },
    // Transport freshness must not reload/remount the saved project editor.
    [],
  );

  const notify = useCallback((m) => {
    setMessage(m);
    setError("");
    setTimeout(() => setMessage(""), 2500);
  }, []);
  const fail = useCallback((e) => {
    setError(typeof e === "string" ? e : e.message);
    setMessage("");
  }, []);

  const [removingId, setRemovingId] = useState("");

  // Remove a project from the list.
  //
  // A project with no delivery record is deleted outright. One that HAS
  // allocations, activities, schedule items or tracker history cannot be —
  // the API returns 409 because deleting it would destroy the delivery and
  // WHS record. In that case we offer archiving instead, which is what the
  // list already filters on (status !== "archived"), so it disappears from the
  // active list while the record is retained.
  const removeProject = async (project) => {
    const label = `${project.name}${project.client_name ? ` (${project.client_name})` : ""}`;
    if (!window.confirm(`Move ${label} to the recycle bin?\n\nIt is removed from the project list but nothing is destroyed — activities, tracker history and allocations are all kept, and you can restore it at any time.`)) return;

    setRemovingId(project.id);
    setError("");
    try {
      const res = await auth("DELETE", `/api/projects/${project.id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not remove this project.");
      setProjects((current) => current.filter((row) => row.id !== project.id));
      if (openId === project.id) { setOpenId(""); setView("list"); }
      notify(`${project.name} moved to the recycle bin.`);
    } catch (e) {
      fail(e);
    } finally {
      setRemovingId("");
    }
  };

  // ---- Recycle bin ----
  const [trash, setTrash] = useState([]);
  const [trashOpen, setTrashOpen] = useState(false);

  const loadTrash = useCallback(async () => {
    try {
      const res = await auth("GET", "/api/projects?view=trash");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setTrash(data.projects || []);
    } catch (e) {
      fail(e);
    }
  }, [auth]);

  const restoreProject = async (project) => {
    setRemovingId(project.id);
    try {
      const res = await auth("PATCH", `/api/projects/${project.id}`, { action: "restore" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not restore this project.");
      setTrash((current) => current.filter((row) => row.id !== project.id));
      await loadProjects();
      notify(`${project.name} restored.`);
    } catch (e) { fail(e); } finally { setRemovingId(""); }
  };

  // Permanent deletion is refused by the server for anything carrying delivery
  // or WHS history. That guard is deliberate: the bin is the end of the road
  // for those, not a route to destroying the record.
  const purgeProject = async (project) => {
    if (!window.confirm(`Permanently delete ${project.name}?\n\nThis cannot be undone. It will only succeed if the project has no activities, allocations, schedule items or tracker history.`)) return;
    setRemovingId(project.id);
    try {
      const res = await auth("DELETE", `/api/projects/${project.id}?purge=true`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not permanently delete this project.");
      setTrash((current) => current.filter((row) => row.id !== project.id));
      notify(`${project.name} permanently deleted.`);
    } catch (e) { fail(e); } finally { setRemovingId(""); }
  };

  const loadProjects = useCallback(async () => {
    try {
      const res = await auth("GET", "/api/projects");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      // Archived projects (close-out complete) drop out of the active list —
      // the record isn't deleted, just no longer shown as current work.
      setProjects((data.projects || []).filter((p) => p.status !== "archived"));
    } catch (e) {
      fail(e);
    }
  }, [auth]);

  useEffect(() => {
    if (!session?.access_token || !session?.user?.id) { setStaff([]); return; }
    let current = true;
    loadProjects();
    auth("GET", "/api/admin/staff?directoryOnly=true")
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load the staff directory.");
        if (current) setStaff((data.staff || []).filter((person) => person.active !== false));
      })
      .catch((directoryError) => { if (current) { setStaff([]); fail(directoryError); } });
    return () => { current = false; };
  }, [session?.access_token, session?.user?.id, loadProjects, auth, fail]);

  useEffect(() => {
    if (!initialProjectId) return;
    setOpenId(initialProjectId);
    setView("detail");
  }, [initialProjectId]);

  // ---- Create project ----
  const [newProject, setNewProject] = useState(BLANK_PROJECT);
  const [draftRestored, setDraftRestored] = useState(false);

  // Project setup is the largest data-entry surface in the app — 38 fields
  // across the create form and the detail panels — and it had no draft
  // protection at all. Anything that unmounted the tree mid-entry (a token
  // refresh on tab focus, a stray navigation, a closed laptop) lost the lot.
  // Same per-user localStorage pattern already used by Service Requests.
  const draftKey = session?.user?.id ? `ec-new-project-draft:${session.user.id}` : "";

  useEffect(() => {
    if (!draftKey) return;
    try {
      const saved = JSON.parse(window.localStorage.getItem(draftKey) || "null");
      if (saved && typeof saved === "object" && Object.values(saved).some((v) => String(v || "").trim() && v !== "Project workspace" && v !== "active")) {
        setNewProject({ ...BLANK_PROJECT, ...saved });
        setDraftRestored(true);
      }
    } catch {}
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey) return;
    const meaningful = Object.entries(newProject).some(([key, value]) =>
      !["sharepointLabel", "status"].includes(key) && String(value || "").trim());
    if (!meaningful) { window.localStorage.removeItem(draftKey); return; }
    const timer = window.setTimeout(() => {
      try { window.localStorage.setItem(draftKey, JSON.stringify(newProject)); } catch {}
    }, 450);
    return () => window.clearTimeout(timer);
  }, [draftKey, newProject]);

  const discardDraft = () => {
    if (draftKey) window.localStorage.removeItem(draftKey);
    setNewProject(BLANK_PROJECT);
    setDraftRestored(false);
  };
  const createProject = async () => {
    if (!newProject.name.trim()) {
      fail("A project name is required.");
      return;
    }
    try {
      const res = await auth("POST", "/api/projects", newProject);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setNewProject(BLANK_PROJECT);
      if (draftKey) window.localStorage.removeItem(draftKey);
      setDraftRestored(false);
      await loadProjects();
      notify("Project created.");
      setOpenId(data.project.id);
      setView("detail");
    } catch (e) {
      fail(e);
    }
  };

  if (!session?.access_token || !session?.user?.id) return <p role="status">Sign in to load project setup.</p>;
  if (view === "detail" && openId) {
    return (
      <ProjectDetail
        key={`${openId}:${session.user.id}:admin`}
        projectId={openId}
        userId={session?.user?.id}
        staff={staff}
        auth={auth}
        notify={notify}
        fail={fail}
        onBack={() => {
          setView("list");
          setOpenId(null);
          loadProjects();
        }}
        onOpenTracker={onOpenTracker ? () => onOpenTracker(openId) : null}
        onOpenCloseOut={onOpenCloseOut ? (projectId, name) => onOpenCloseOut(projectId || openId, name) : null}
        onOpenInternalQa={onOpenInternalQa ? () => onOpenInternalQa(openId) : null}
        qaVisibility={qaVisibility}
        error={error}
        message={message}
      />
    );
  }

  return (
    <div className="aps">
      <header className="aps-hero">
        <span>
          <FolderPlus size={17} /> Delivery & commercial · Admin
        </span>
        <h1>Project initiation &amp; delivery plan</h1>
        <p>
          Move an accepted project through initiation, PMP setup, team allocation,
          deliverables, activities, schedule review and controlled activation.
          The live tracker then monitors budget, hours and completion through to close-out.
        </p>
      </header>

      {error ? (
        <p className="aps-error">
          <AlertCircle size={15} /> {error}
        </p>
      ) : null}
      {message ? (
        <p className="aps-success">
          <CheckCircle2 size={15} /> {message}
        </p>
      ) : null}

      <div className="aps-grid">
        <section className="aps-card">
          <h2>
            <FolderPlus size={16} /> New project
          </h2>
          {draftRestored ? (
            <p className="aps-draft-note">
              Unsaved project details were restored from this browser.
              <button type="button" className="ec-btn--quiet" onClick={discardDraft}>Discard and start again</button>
            </p>
          ) : null}
          <div className="aps-form">
            <input
              placeholder="Project name"
              value={newProject.name}
              onChange={(e) =>
                setNewProject({ ...newProject, name: e.target.value })
              }
            />
            <div className="aps-two">
              <input
                placeholder="Client name"
                value={newProject.clientName}
                onChange={(e) =>
                  setNewProject({ ...newProject, clientName: e.target.value })
                }
              />
              <input
                placeholder="Client contact"
                value={newProject.clientContact}
                onChange={(e) =>
                  setNewProject({
                    ...newProject,
                    clientContact: e.target.value,
                  })
                }
              />
            </div>
            <div className="aps-two">
              <input
                placeholder="Project workspace link"
                value={newProject.sharepointLink}
                onChange={(e) =>
                  setNewProject({ ...newProject, sharepointLink: e.target.value })
                }
              />
              <input
                placeholder="Workspace link label (e.g. SharePoint)"
                value={newProject.sharepointLabel}
                onChange={(e) =>
                  setNewProject({ ...newProject, sharepointLabel: e.target.value })
                }
              />
            </div>
            <select
              value={newProject.projectLeadUserId}
              onChange={(e) =>
                setNewProject({ ...newProject, projectLeadUserId: e.target.value })
              }
            >
              <option value="">Project lead / manager (optional)</option>
              {staff.map((person) => (
                <option key={person.id} value={person.id}>{person.name || person.email}</option>
              ))}
            </select>
            <textarea
              placeholder="Scope of works / agreed deliverables"
              value={newProject.scopeOfWorks}
              onChange={(e) =>
                setNewProject({ ...newProject, scopeOfWorks: e.target.value })
              }
            />
            <textarea
              placeholder="Project notes / description"
              value={newProject.description}
              onChange={(e) =>
                setNewProject({ ...newProject, description: e.target.value })
              }
            />
            <div className="aps-two">
              <label className="aps-field">
                Start
                <input
                  type="date"
                  value={newProject.startDate}
                  onChange={(e) =>
                    setNewProject({ ...newProject, startDate: e.target.value })
                  }
                />
              </label>
              <label className="aps-field">
                End
                <input
                  type="date"
                  value={newProject.endDate}
                  onChange={(e) =>
                    setNewProject({ ...newProject, endDate: e.target.value })
                  }
                />
              </label>
            </div>
            <div className="aps-three">
              <label className="aps-field">
                Budget hours
                <input
                  value={newProject.budgetHours}
                  onChange={(e) =>
                    setNewProject({
                      ...newProject,
                      budgetHours: e.target.value,
                    })
                  }
                />
              </label>
              <label className="aps-field">
                Budget $
                <input
                  value={newProject.budgetDollars}
                  onChange={(e) =>
                    setNewProject({
                      ...newProject,
                      budgetDollars: e.target.value,
                    })
                  }
                />
              </label>
              <label className="aps-field">
                Default rate
                <input
                  value={newProject.defaultHourlyRate}
                  onChange={(e) =>
                    setNewProject({
                      ...newProject,
                      defaultHourlyRate: e.target.value,
                    })
                  }
                />
              </label>
            </div>
            <button className="aps-primary" onClick={createProject}>
              <Plus size={14} /> Create project
            </button>
          </div>
        </section>

        <section className="aps-card">
          <h2>
            <ClipboardList size={16} /> All projects
          </h2>
          <button
            type="button"
            className="aps-trash-toggle"
            onClick={() => { const next = !trashOpen; setTrashOpen(next); if (next) loadTrash(); }}
          >
            <Trash2 size={13} /> {trashOpen ? "Hide recycle bin" : "Recycle bin"}
            {trash.length ? <span className="aps-trash-count">{trash.length}</span> : null}
          </button>

          {trashOpen ? (
            <div className="aps-trash">
              <p className="aps-trash-note">
                Removed projects. Nothing here has been destroyed — activities, tracker
                history and allocations are retained. Permanent deletion only succeeds
                for projects with no delivery record.
              </p>
              {trash.length ? (
                <div className="aps-list">
                  {trash.map((p) => (
                    <div key={p.id} className="aps-proj-row aps-proj-row--trash">
                      <div className="aps-proj aps-proj--static">
                        <div>
                          <strong>{p.name}</strong>
                          <span>{p.client_name || "No client"}{p.deleted_at ? ` · removed ${new Date(p.deleted_at).toLocaleDateString("en-AU")}` : ""}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="ec-btn ec-btn--neutral"
                        disabled={removingId === p.id}
                        onClick={() => restoreProject(p)}
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        className="ec-btn ec-btn--destructive"
                        disabled={removingId === p.id}
                        onClick={() => purgeProject(p)}
                        title="Only possible when the project has no activities, allocations, schedule items or tracker history"
                      >
                        Delete forever
                      </button>
                    </div>
                  ))}
                </div>
              ) : <p className="aps-trash-empty">The recycle bin is empty.</p>}
            </div>
          ) : null}

          {projects.length ? (
            <div className="aps-list">
              {projects.map((p) => (
                <div key={p.id} className="aps-proj-row">
                  <button
                    type="button"
                    className="aps-proj"
                    onClick={() => {
                      setOpenId(p.id);
                      setView("detail");
                    }}
                  >
                    <div>
                      <strong style={{ color: "#fffdf8", fontSize: 16, fontWeight: 800, display: "block" }}>{p.name}</strong>
                      <span style={{ color: "rgba(255,253,248,.62)" }}>{p.client_name || "No client"}</span>
                    </div>
                    <span className="aps-proj-status">
                      {PROJECT_STATUS.find((s) => s.value === p.status)?.label ||
                        p.status}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="aps-proj-remove"
                    disabled={removingId === p.id}
                    aria-label={`Remove ${p.name} from the project list`}
                    title="Delete, or archive if it has a delivery record"
                    onClick={() => removeProject(p)}
                  >
                    {removingId === p.id ? "…" : <Trash2 size={15} />}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="aps-empty">No projects yet. Create one to begin.</p>
          )}
        </section>
      </div>
    </div>
  );
}

// ---- Project detail: edit + schedule + allocations + activities ----
function ProjectDetail({
  projectId,
  userId,
  staff,
  auth,
  notify,
  fail,
  onBack,
  onOpenTracker,
  onOpenCloseOut,
  onOpenInternalQa,
  qaVisibility,
  error,
  message,
}) {
  const { session } = useAuth();
  const [project, setProject] = useState(null);
  const [monthlyBudgetBaseline, setMonthlyBudgetBaseline] = useState(null);
  const [monthlyBudgetInputs, setMonthlyBudgetInputs] = useState({ value: "", hours: "" });
  const [schedule, setSchedule] = useState([]);
  const [allocations, setAllocations] = useState([]);
  const [activities, setActivities] = useState([]);
  const [selectedActivityKeys, setSelectedActivityKeys] = useState(() => new Set());
  const [deletingActivities, setDeletingActivities] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState(0);
  const [deletionResult, setDeletionResult] = useState(null);
  const [loadingProject, setLoadingProject] = useState(false);
  const [scheduleNeedsRefresh, setScheduleNeedsRefresh] = useState(false);
  const deletingActivitiesRef = useRef(false);
  const selectAllActivitiesRef = useRef(null);
  const [deliverables, setDeliverables] = useState([]);
  const [deliverableTemplates, setDeliverableTemplates] = useState([]);
  const [quickAddTemplateId, setQuickAddTemplateId] = useState("");
  const [quickAddTitle, setQuickAddTitle] = useState("");
  const [quickAddBusy, setQuickAddBusy] = useState(false);
  const [quickAddRequest, setQuickAddRequest] = useState(null);
  const quickAddRequestKey = userId && projectId ? `ec-quick-add:${userId}:${projectId}` : "";
  const [activitiesDraftAvailable, setActivitiesDraftAvailable] = useState(null); // null=not checked, or the parsed draft
  const [conflictPending, setConflictPending] = useState(false);
  const [activitiesDraftRestored, setActivitiesDraftRestored] = useState(false);
  const activitiesDraftKey = userId && projectId ? `ec-activities-draft:${userId}:${projectId}` : "";

  // Auto-save the activities editor to localStorage, debounced, so a crash
  // or accidental navigation mid-entry doesn't lose dozens of rows of work.
  // This never touches the server — it's purely a local safety net until
  // "Save activities" is clicked.
  useEffect(() => {
    if (!activitiesDraftKey || loadingProject || !project) return;
    const meaningful = activities.some((r) => (r.title || "").trim());
    if (!meaningful) { window.localStorage.removeItem(activitiesDraftKey); return; }
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(activitiesDraftKey, JSON.stringify(activities.map((row) => ({
          ...stripActivityUiFields(row),
          ...(row.clientId ? { clientId: row.clientId } : {}),
        }))));
      } catch {}
    }, 450);
    return () => window.clearTimeout(timer);
  }, [activitiesDraftKey, activities, loadingProject, project?.id]);

  useEffect(() => {
    const existingKeys = new Set(activities.map(activitySelectionKey));
    setSelectedActivityKeys((current) => {
      const next = new Set([...current].filter((key) => existingKeys.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [activities]);

  useEffect(() => {
    setSelectedActivityKeys(new Set());
    setDeletionResult(null);
  }, [projectId]);

  const selectedActivities = activities.filter((row) => selectedActivityKeys.has(activitySelectionKey(row)));
  const allActivitiesSelected = activities.length > 0 && selectedActivities.length === activities.length;

  const [dragIndex, setDragIndex] = useState(null);
  const reorderActivities = (from, to) => {
    if (deletingActivitiesRef.current || activitiesBusy || from === to || from == null || to == null) return;
    setActivities((current) => {
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };
  const [scheduleExpanded, setScheduleExpanded] = useState(false);
  const [savingActivities, setSavingActivities] = useState(false);
  const [gateBusy, setGateBusy] = useState(false);
  const [activeStage, setActiveStage] = useState("details");
  const [stageSaving, setStageSaving] = useState(false);
  const [qaState, setQaState] = useState(null);
  const qaIdentityRef = useRef(null);
  const accessToken = session?.access_token;
  const actorId = session?.user?.id;
  const qaMountKey = `${projectId}:${actorId || "signed-out"}:admin`;
  if (!qaIdentityRef.current
    || qaIdentityRef.current.projectId !== projectId
    || qaIdentityRef.current.accessToken !== accessToken
    || qaIdentityRef.current.actorId !== actorId
    || qaIdentityRef.current.userId !== userId
    || qaIdentityRef.current.visibility !== qaVisibility
    || qaIdentityRef.current.auth !== auth) {
    const previous = qaIdentityRef.current;
    const authorised = Boolean(projectId && actorId && actorId === userId && accessToken
      && (qaVisibility === "visible" || (["loading", "error"].includes(qaVisibility)
        && previous?.mountKey === qaMountKey && previous.authorised)));
    // Requests/callbacks expire on credential or access changes; the child does
    // not. Retain only a previously authorised same-actor/project draft tree.
    qaIdentityRef.current = { projectId, accessToken, actorId, userId, visibility: qaVisibility, auth, mountKey: qaMountKey, authorised, generation: (previous?.generation || 0) + 1 };
  }
  const qaIdentity = qaIdentityRef.current;
  const updateQaState = useCallback((next) => {
    setQaState((current) => {
      // Old callbacks are invalid as soon as project/session/access changes,
      // including the render before the previous GET effect is cleaned up.
      if (qaIdentityRef.current !== qaIdentity) return current;
      if (qaIdentity.visibility !== "visible" || !qaIdentity.projectId || !qaIdentity.accessToken) return null;
      const updated = qaWorkspaceStateUpdate(current, next, qaIdentity);
      if (updated === current) return current;
      return { ...updated, summary: next?.workspace ? next.summary || null : null };
    });
  }, [qaIdentity]);
  const currentQaState = qaState?.identity === qaIdentity ? qaState : null;
  const qaSetup = qaConfigurationSummary(currentQaState?.workspace, currentQaState?.summary);
  const qaCommencementReady = qaSetup.g0Approved && currentQaState?.summary?.gates?.find((gate) => gate.id === "G0")?.ready === true;
  useEffect(() => {
    if (qaVisibility !== "visible" || !projectId || !session?.access_token) {
      setQaState(null);
      return;
    }
    let disposed = false;
    let generation = 0;
    const refreshQa = async (event) => {
      if (event?.detail?.projectId && event.detail.projectId !== projectId) return;
      const request = ++generation;
      try {
        const response = await auth("GET", `/api/project-qa?projectId=${encodeURIComponent(projectId)}`);
        const data = await response.json();
        if (!disposed && request === generation) updateQaState({ projectId, workspace: response.ok ? data.workspace : null, summary: response.ok ? data.summary : null });
      } catch {
        if (!disposed && request === generation) updateQaState({ projectId, workspace: null });
      }
    };
    refreshQa();
    window.addEventListener(PROJECT_SOURCES_CHANGED, refreshQa);
    return () => { disposed = true; window.removeEventListener(PROJECT_SOURCES_CHANGED, refreshQa); };
  }, [projectId, qaVisibility, session?.access_token, auth, updateQaState]);
  const stageTopRef = useRef(null);
  const activitiesBusy = deletingActivities || savingActivities || stageSaving || quickAddBusy || loadingProject;
  useEffect(() => {
    if (selectAllActivitiesRef.current) {
      selectAllActivitiesRef.current.indeterminate = selectedActivities.length > 0 && !allActivitiesSelected;
    }
  }, [selectedActivities.length, allActivitiesSelected, activeStage]);

  const goToStage = (key) => {
    if (deletingActivitiesRef.current) return;
    setActiveStage(key);
    if (key === "schedule") setScheduleExpanded(true);
    window.requestAnimationFrame(() => stageTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const deliverableTypeLabel = (deliverable) => {
    if (deliverable.deliverable_type === "from_quote") return "From quote";
    if (deliverable.deliverable_type === "other_manual_activities") return "Other — manual work activities";
    return deliverable.deliverable_type || "Custom";
  };

  useEffect(() => {
    auth("GET", "/api/deliverable-templates")
      .then((r) => r.json())
      .then((d) => setDeliverableTemplates(d.templates || []))
      .catch(() => setDeliverableTemplates([]));
  }, [auth]);

  useEffect(() => {
    let retained = null;
    try {
      const value = JSON.parse(window.localStorage.getItem(quickAddRequestKey) || "null");
      if (value?.projectId === projectId && value?.userId === userId && value?.requestId && value?.templateId) retained = value;
    } catch {}
    setQuickAddRequest(retained);
    if (retained) { setQuickAddTemplateId(retained.templateId); setQuickAddTitle(retained.title || ""); }
  }, [quickAddRequestKey, projectId, userId]);

  const quickAddFromTemplate = async () => {
    if (deletingActivitiesRef.current || quickAddBusy || loadingProject) return;
    if (!quickAddTemplateId && !quickAddRequest) { fail("Choose a deliverable template first."); return; }
    setQuickAddBusy(true);
    try {
      if (!quickAddRequest && quickAddTemplateId === MANUAL_ACTIVITY_DELIVERABLE) {
        const title = quickAddTitle.trim() || "Other — manual work activities";
        const res = await auth("POST", `/api/projects/${projectId}/deliverables`, {
          title,
          deliverableType: "other_manual_activities",
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error);
        setDeliverables((current) => [...current, d.deliverable]);
        setActivities((current) => current.some((activity) => activity.title?.trim())
          ? current
          : [...current, createBlankActivity(d.deliverable.id)]);
        setQuickAddTemplateId("");
        setQuickAddTitle("");
        notify("Other selected — enter the project’s custom work activities in the next step.");
        goToStage("activities");
        return;
      }
      const retained = quickAddRequest?.projectId === projectId && quickAddRequest?.userId === userId ? quickAddRequest : null;
      const request = retained || { projectId, userId, requestId: window.crypto.randomUUID(), templateId: quickAddTemplateId, title: quickAddTitle.trim() || undefined };
      // Store before the request, so a lost response cannot make the next click
      // create a second QA source identity. Retries use this exact request.
      window.localStorage.setItem(quickAddRequestKey, JSON.stringify(request));
      setQuickAddRequest(request);
      const res = await auth("POST", `/api/projects/${projectId}/deliverables`, {
        templateId: request.templateId,
        title: request.title,
        requestId: request.requestId,
        ...(request.resumeDeliverableId ? { resumeDeliverableId: request.resumeDeliverableId } : {}),
      });
      const d = await res.json();
      if (!res.ok && d.deliverable) {
        const pending = { ...request, resumeDeliverableId: d.deliverable.id };
        setQuickAddRequest(pending);
        window.localStorage.setItem(quickAddRequestKey, JSON.stringify(pending));
        await load();
      }
      if (!res.ok) throw new Error(d.error);
      notify(`${d.activities?.length || 0} activities generated from "${d.templateUsed}" — allocate staff, budget and dates below.`);
      window.localStorage.removeItem(quickAddRequestKey);
      setQuickAddRequest(null);
      setQuickAddTemplateId("");
      setQuickAddTitle("");
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setQuickAddBusy(false);
    }
  };

  const load = useCallback(async () => {
    if (deletingActivitiesRef.current) return;
    setLoadingProject(true);
    setSelectedActivityKeys(new Set());
    setDeletionResult(null);
    setActivitiesDraftAvailable(null);
    setActivitiesDraftRestored(false);
    try {
      const [pRes, aRes, dRes] = await Promise.all([
        auth("GET", `/api/projects/${projectId}`),
        auth("GET", `/api/projects/${projectId}/activities`),
        auth("GET", `/api/projects/${projectId}/deliverables`),
      ]);
      const pData = await pRes.json();
      if (!pRes.ok) throw new Error(pData.error);
      setProject(pData.project);
      setMonthlyBudgetBaseline(pData.monthlyBudgetBaseline || null);
      setMonthlyBudgetInputs({
        value: pData.monthlyBudgetBaseline?.monthlyValue ?? "",
        hours: pData.monthlyBudgetBaseline?.monthlyHours ?? "",
      });
      setSchedule(
        (pData.schedule || []).map((s) => ({
          id: s.id,
          title: s.title,
          detail: s.detail || "",
          startDate: s.start_date || "",
          endDate: s.end_date || "",
          milestone: s.milestone,
          progressPercent: s.progress_percent ?? 0,
          status: s.status || "not_commenced",
          locked: s.locked === true,
        })),
      );
      setScheduleNeedsRefresh(false);
      setAllocations(
        (pData.allocations || []).map((a) => ({
          staffUserId: a.staff_user_id,
          roleOnProject: a.role_on_project || "",
          allocatedHours: a.allocated_hours ?? "",
          hourlyRate: a.hourly_rate ?? "",
        })),
      );
      const actData = await aRes.json();
      if (aRes.ok) {
        setActivities(
          (actData.activities || []).map((x) => {
            const activity = {
              id: x.id,
              loadedUpdatedAt: x.updated_at || null,
              staffUserId: x.staff_user_id || "",
              taskCategory: x.task_category || "",
              title: x.title,
              detail: x.detail || "",
              budgetHours: x.budget_hours ?? "",
              dueDate: x.due_date || "",
              startDate: x.start_date || "",
              milestone: x.milestone === true,
              scheduleItemId: x.schedule_item_id || "",
              deliverableId: x.deliverable_id || "",
              status: x.status || "not_commenced",
              acceptanceStatus: x.acceptance_status || "accepted",
              responseNote: x.response_note || "",
              progressPercent: x.progress_percent ?? 0,
              locked: x.locked === true,
            };
            // Newer activity responses carry an assignees collection. Older
            // responses carry just staff_user_id, which becomes a one-person
            // collection without losing its acceptance status or note.
            return withActivityAssignees(activity, normaliseAssignees(x.assignees, {
              staffUserId: x.staff_user_id || "",
              allocatedHours: x.budget_hours ?? "",
              acceptanceStatus: x.acceptance_status || "accepted",
              responseNote: x.response_note || "",
            }));
          }),
        );
      }
      const delData = await dRes.json();
      if (dRes.ok) setDeliverables(delData.deliverables || []);

      // Check for an unsaved local draft of the activities editor, but never
      // apply it automatically — this restores onto real server data, and a
      // silent overwrite could clobber a more recent edit from someone else
      // working the same project. The admin explicitly chooses via a banner.
      if (activitiesDraftKey) {
        try {
          const saved = JSON.parse(window.localStorage.getItem(activitiesDraftKey) || "null");
          if (Array.isArray(saved) && saved.some((r) => (r.title || "").trim())) {
            setActivitiesDraftAvailable(saved.map(hydrateActivityDraft));
          }
        } catch {}
      }
    } catch (e) {
      fail(e);
    } finally {
      setLoadingProject(false);
    }
  }, [projectId, activitiesDraftKey, auth, fail]);

  useEffect(() => {
    load();
  }, [load]);

  const refreshActivitySchedule = async () => {
    const response = await auth("GET", `/api/projects/${projectId}`);
    const data = await response.json();
    if (!response.ok || !Array.isArray(data.schedule)) throw new Error(data.error || "Could not refresh the project schedule.");
    const activeScheduleIds = new Set(data.schedule.map((row) => row.id));
    // Only reconcile schedule membership. Existing local schedule fields and
    // unsaved standalone rows remain untouched, just like unselected activities.
    setSchedule((current) => {
      const retained = current.filter((row) => !row.id || activeScheduleIds.has(row.id));
      const retainedIds = new Set(retained.map((row) => row.id));
      return [...retained, ...data.schedule.filter((row) => !retainedIds.has(row.id)).map((row) => ({
        id: row.id,
        title: row.title,
        detail: row.detail || "",
        startDate: row.start_date || "",
        endDate: row.end_date || "",
        milestone: row.milestone === true,
        progressPercent: row.progress_percent ?? 0,
        status: row.status || "not_commenced",
        locked: row.locked === true,
      }))];
    });
    setScheduleNeedsRefresh(false);
  };

  const removeActivities = async (rows) => {
    if (deletingActivitiesRef.current || activitiesBusy || gateBusy || !rows.length) return;
    if (!window.confirm(activityRemovalConfirmation(rows))) return;
    deletingActivitiesRef.current = true;
    setDeletingActivities(true);
    setDeleteProgress(0);
    setDeletionResult(null);
    setDragIndex(null);
    try {
      const result = await retireSelectedWorkActivities({ rows, projectId, auth, onProgress: setDeleteProgress });
      const { completedKeys, remainingKeys } = result;
      const remainingActivities = activities.filter((row) => !completedKeys.has(activitySelectionKey(row)));
      setActivities(remainingActivities);
      // Do not leave retired rows in the prior device draft while waiting for
      // the debounce. A quick navigation must not offer them for restoration.
      if (completedKeys.size && activitiesDraftKey) {
        try {
          if (remainingActivities.some((row) => (row.title || "").trim())) {
            window.localStorage.setItem(activitiesDraftKey, JSON.stringify(remainingActivities.map((row) => ({
              ...stripActivityUiFields(row),
              ...(row.clientId ? { clientId: row.clientId } : {}),
            }))));
          } else window.localStorage.removeItem(activitiesDraftKey);
        } catch {}
      }
      setActivitiesDraftAvailable((current) => current
        ? current.filter((row) => !completedKeys.has(activitySelectionKey(row)))
        : current);
      setSelectedActivityKeys((current) => new Set([
        ...[...current].filter((key) => !completedKeys.has(key)),
        ...remainingKeys,
      ]));

      let scheduleWarning = "";
      if (result.retiredSavedCount) {
        setScheduleNeedsRefresh(true);
        try {
          await refreshActivitySchedule();
        } catch (error) {
          scheduleWarning = `Schedule refresh failed: ${error.message}. Refresh it before saving the Schedule stage.`;
        }
      }
      const countMessage = `${completedKeys.size} of ${rows.length} work activit${rows.length === 1 ? "y" : "ies"} removed from the active plan; ${remainingKeys.size} remaining.${remainingKeys.size ? " Remaining rows stay selected for retry." : ""}`;
      const warnings = [
        result.requestError ? `Deletion stopped: ${result.requestError}.` : "",
        result.reconciledRetirement ? "Active activities were checked: some retirements completed despite the error. Notification or Gantt cleanup may still need review." : "",
        result.reconciliationError ? `Could not verify active activities: ${result.reconciliationError}. Unconfirmed rows were kept; retry deletion before saving or restoring a draft.` : "",
        scheduleWarning,
      ].filter(Boolean).join(" ");
      setDeletionResult({ text: `${countMessage} ${warnings}`.trim(), warning: Boolean(warnings), unverified: Boolean(result.reconciliationError) });
      if (warnings || remainingKeys.size) fail(`${countMessage} ${warnings}`.trim());
      else notify(countMessage);
    } catch (error) {
      // Unexpected UI errors must never turn into an apparent full success.
      const text = `Deletion could not be confirmed. Remaining rows are retained. ${error.message}`;
      setDeletionResult({ text, warning: true, unverified: true });
      fail(text);
    } finally {
      deletingActivitiesRef.current = false;
      setDeletingActivities(false);
    }
  };

  const retryScheduleRefresh = async () => {
    if (deletingActivitiesRef.current || activitiesBusy) return;
    setLoadingProject(true);
    try {
      await refreshActivitySchedule();
      notify("Schedule refreshed. Unsaved editor fields were retained.");
    } catch (error) {
      fail(error);
    } finally {
      setLoadingProject(false);
    }
  };

  const saveDetails = async () => {
    try {
      if (monthlyBudgetBaseline) {
        if (!monthlyBudgetBaseline.uniform) throw new Error("Monthly budgets differ. Resolve them in the administrator per-source budget editor and reload this project before saving details.");
        const inputError = monthlyBudgetInputError(monthlyBudgetInputs.value, monthlyBudgetInputs.hours);
        if (inputError) throw new Error(inputError);
      }
      const res = await auth("PATCH", `/api/projects/${projectId}`, {
        name: project.name,
        clientName: project.client_name,
        clientContact: project.client_contact,
        sharepointLink: project.sharepoint_link,
        sharepointLabel: project.sharepoint_label,
        scopeOfWorks: project.scope_of_works,
        projectLeadUserId: project.project_lead_user_id,
        overseeingSeniorEcologistUserId: project.overseeing_senior_ecologist_user_id,
        description: project.description,
        startDate: project.start_date,
        endDate: project.end_date,
        ...(monthlyBudgetBaseline ? {
          budgetBasis: "monthly",
          monthlyBudgetValue: monthlyBudgetInputs.value,
          monthlyBudgetHours: monthlyBudgetInputs.hours,
        } : {
          budgetHours: project.budget_hours,
          budgetDollars: project.budget_dollars,
        }),
        defaultHourlyRate: project.default_hourly_rate,
        status: project.status,
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setMonthlyBudgetBaseline(d.monthlyBudgetBaseline || null);
      setMonthlyBudgetInputs({
        value: d.monthlyBudgetBaseline?.monthlyValue ?? "",
        hours: d.monthlyBudgetBaseline?.monthlyHours ?? "",
      });
      // Refresh only controlled totals. Never replace the user's wording or
      // team selections with the returned project's snapshot.
      if (d.monthlyBudgetControlled && d.project) {
        setProject((current) => ({ ...current, budget_dollars: d.project.budget_dollars, budget_hours: d.project.budget_hours }));
      }
      notify(d.monthlyBudgetBaseline ? "Project details saved. Per-month baseline and approved aggregate totals synchronised; actuals remain month-specific." : d.sourceBudgetSynchronized ? "Project details saved; the approved original-scope Project Tracker budget was synchronised." : "Project details saved.");
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };
  const saveSchedule = async () => {
    if (deletingActivitiesRef.current) return false;
    if (scheduleNeedsRefresh) {
      fail("Refresh the schedule after activity deletion before saving this stage.");
      return false;
    }
    try {
      const res = await auth("PUT", `/api/projects/${projectId}`, { schedule });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      if (Array.isArray(d.schedule)) {
        setSchedule(d.schedule.map((s) => ({
          id: s.id,
          title: s.title,
          detail: s.detail || "",
          startDate: s.start_date || "",
          endDate: s.end_date || "",
          milestone: s.milestone === true,
          progressPercent: s.progress_percent ?? 0,
          status: s.status || "not_commenced",
          locked: s.locked === true,
        })));
      }
      await load();
      notify(d.linkedActivityUpdates ? `Schedule saved and ${d.linkedActivityUpdates} linked work activit${d.linkedActivityUpdates === 1 ? "y" : "ies"} updated.` : "Schedule saved without breaking linked delivery activities.");
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };
  const updateScheduleStatus = (index, status) => {
    setSchedule(schedule.map((row, current) => current === index ? {
      ...row,
      status,
      progressPercent: status === "completed" ? 100 : (status === "not_commenced" ? 0 : row.progressPercent),
    } : row));
  };
  const updateScheduleProgress = (index, value) => {
    const progressPercent = Math.max(0, Math.min(100, Number(value) || 0));
    setSchedule(schedule.map((row, current) => current === index ? {
      ...row,
      progressPercent,
      status: progressPercent === 100 ? "completed" : (row.status === "completed" ? "active" : row.status),
    } : row));
  };
  const deleteProject = async () => {
    if (
      !window.confirm(
        `Delete ${project?.name || "this project"}? This is allowed only when the project has no allocations, activities, schedule items or tracker history.`,
      )
    )
      return;
    try {
      const res = await auth("DELETE", `/api/projects/${projectId}`);
      const data = await res.json();
      if (!res.ok)
        throw new Error(data.error || "Could not delete the project.");
      notify("Project deleted.");
      onBack();
    } catch (e) {
      fail(e);
    }
  };
  const saveAllocations = async () => {
    try {
      const res = await auth("PUT", `/api/projects/${projectId}/allocations`, {
        allocations: allocations.filter((a) => a.staffUserId),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      notify("Allocations saved.");
      await load();
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };
  const saveActivities = async () => {
    if (deletingActivitiesRef.current || savingActivities || loadingProject) return false;
    if (deletionResult?.unverified) {
      fail("Retry deletion to verify the remaining active activities before saving this draft.");
      return false;
    }
    setSavingActivities(true);
    setConflictPending(false);
    try {
      const activityPayload = activities
        .filter((activity) => activity.title.trim())
        .map((activity) => {
          const assignees = activityAssignees(activity);
          const allocatedHours = assignees.reduce((total, assignee) => total + (Number(assignee.allocatedHours) || 0), 0);
          return {
            ...stripActivityUiFields(activity),
            assignees: assignees.map((assignee) => ({ ...assignee, allocatedHoursTbc: assignee.allocatedHours === "" })),
            budgetHoursTbc: assignees.some((assignee) => assignee.allocatedHours === ""),
            staffUserIds: assignees.map((assignee) => assignee.staffUserId),
            // The legacy activity API still reads one owner and one total. Keep
            // those projections until every consumer reads `assignees`.
            staffUserId: assignees[0]?.staffUserId || "",
            budgetHours: allocatedHours,
          };
        });
      const res = await auth("PUT", `/api/projects/${projectId}/activities`, {
        activities: activityPayload,
      });
      const d = await res.json();
      if (res.status === 409 && d.conflicts) {
        setConflictPending(true);
        fail(`${d.error} Your unsaved input is retained. Reload and reconcile the changed rows before saving; there is no force-save bypass.`);
        return false;
      }
      if (!res.ok) throw new Error(d.error);
      const savedMessage = `${d.count || 0} activities saved. ${d.notified || 0} staff response request${d.notified === 1 ? "" : "s"} delivered.`;
      notify(savedMessage);
      if (d.event_warning) fail(`Activities are saved. Notification delivery needs attention: ${d.event_warning} Use Retry assignment notifications; do not repeat approval.`);
      if (activitiesDraftKey) window.localStorage.removeItem(activitiesDraftKey);
      setActivitiesDraftAvailable(null);
      setActivitiesDraftRestored(false);
      await load();
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setSavingActivities(false);
    }
  };

  const stageChecks = {
    details: Boolean(
      project?.name?.trim() &&
      project?.client_name?.trim() &&
      project?.scope_of_works?.trim() &&
      project?.project_lead_user_id &&
      (monthlyBudgetBaseline
        ? monthlyBudgetBaseline.uniform && !monthlyBudgetInputError(monthlyBudgetInputs.value, monthlyBudgetInputs.hours)
        : Number(project?.budget_hours) > 0 && Number(project?.budget_dollars) > 0),
    ),
    team: allocations.some((allocation) => allocation.staffUserId && Number(allocation.allocatedHours) > 0),
    deliverables: deliverables.length > 0,
    activities: (() => {
      const plannedActivities = activities.filter((activity) => activity.title?.trim());
      return plannedActivities.length > 0 && plannedActivities.every((activity) => {
        const assignees = activityAssignees(activity);
        const totalHours = assignees.reduce((total, assignee) => total + (Number(assignee.allocatedHours) || 0), 0);
        return assignees.length > 0 && totalHours > 0 && (activity.startDate || activity.dueDate);
      });
    })(),
    schedule: schedule.some((item) => item.title?.trim() && (item.startDate || item.endDate)),
    qa: qaVisibility === "visible" && qaSetup.configured,
    review: project?.activities_approval_status === "approved",
  };

  const stageIndex = PROJECT_SETUP_STAGES.findIndex((stage) => stage.key === activeStage);
  const currentStage = PROJECT_SETUP_STAGES[stageIndex] || PROJECT_SETUP_STAGES[0];
  const nextStage = PROJECT_SETUP_STAGES[stageIndex + 1] || null;
  const setupReadyForReview = ["details", "team", "deliverables", "activities", "schedule"].every((key) => stageChecks[key]) && (qaVisibility === "hidden" || (stageChecks.qa && qaCommencementReady));

  const saveStage = async (advance = false) => {
    if (deletingActivitiesRef.current || stageSaving || savingActivities || loadingProject) return;
    setStageSaving(true);
    try {
      const validationMessages = {
        details: "Complete the project name, client, scope, project lead, approved hours and approved budget before continuing.",
        team: "Allocate at least one team member with approved hours before continuing.",
        deliverables: "Add at least one deliverable before continuing.",
        activities: "Add at least one activity with a title, one or more staff members, budgeted hours for each person, and a start or due date before continuing.",
        schedule: "Add at least one dated schedule item before continuing.",
        qa: qaVisibility === "hidden" ? null : "Save named QA governance in step 6 before continuing. QA access must finish loading successfully.",
      };
      if (advance && validationMessages[activeStage] && !stageChecks[activeStage]) {
        fail(validationMessages[activeStage]);
        return;
      }
      let saved = true;
      if (activeStage === "details") saved = await saveDetails();
      if (activeStage === "team") saved = await saveAllocations();
      if (activeStage === "activities") saved = await saveActivities();
      if (activeStage === "schedule") saved = await saveSchedule();
      if (advance && saved && nextStage) goToStage(nextStage.key);
      if (!advance && saved && ["deliverables", "review"].includes(activeStage)) notify("Project setup progress saved.");
    } finally {
      setStageSaving(false);
    }
  };

  const runApprovalGate = async (action, reason = "") => {
    setGateBusy(true);
    try {
      const res = await auth("POST", `/api/projects/${projectId}/activities/approval`, { action, reason });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setProject((current) => ({
        ...current,
        activities_approval_status: d.project.activities_approval_status,
        ...(["approve", "administrator_override"].includes(action) ? { status: "active" } : {}),
      }));
      if (action === "request_review") notify("Setup submitted for Senior Ecologist review.");
      else if (["approve", "administrator_override"].includes(action)) {
        const method = action === "administrator_override" ? "Administrator override recorded" : "Senior Ecologist approval recorded";
        const base = `${method} — project activated. ${d.notified || 0} staff notification${d.notified === 1 ? "" : "s"} delivered.`;
        notify(base);
        const warnings = [d.event_warning ? `Assignment delivery warning: ${d.event_warning}. Retry notifications without reapproval.` : "", d.tracker_warning ? `Tracker warning: ${d.tracker_warning}` : ""].filter(Boolean);
        if (warnings.length) fail(`${base} ${warnings.join(" ")}`);
      } else if (action === "retry_notifications") {
        notify(`${d.notified || 0} assignment notification${d.notified === 1 ? "" : "s"} delivered; approval and saved work were not repeated.`);
        if (d.event_warning) fail(`Notification delivery needs attention: ${d.event_warning}`);
      } else notify("Project returned to draft setup.");
    } catch (e) {
      fail(e);
    } finally {
      setGateBusy(false);
    }
  };

  if (!project)
    return (
      <div className="aps">
        <p>Loading…</p>
      </div>
    );
  const staffRecord = (id) => staff.find((person) => person.id === id);
  const staffNameAndEmail = (id) => {
    const person = staffRecord(id);
    if (!person) return "Selected staff";
    return person.name && person.email && person.name !== person.email
      ? `${person.name} · ${person.email}`
      : (person.name || person.email);
  };
  const allocatedStaffIds = [...new Set(allocations.map((allocation) => allocation.staffUserId).filter(Boolean))];
  const updateActivity = (index, updater) => {
    setActivities((current) => current.map((activity, currentIndex) => (
      currentIndex === index ? updater(activity) : activity
    )));
  };
  const updateActivityAssignees = (index, assignees) => {
    updateActivity(index, (activity) => withActivityAssignees(activity, assignees));
  };

  return (
    <div className="aps">
      <button className="aps-back" disabled={deletingActivities} onClick={onBack}>
        <ArrowLeft size={15} /> All projects
      </button>
      {error ? (
        <p className="aps-error">
          <AlertCircle size={15} /> {error}
        </p>
      ) : null}
      {message ? (
        <p className="aps-success">
          <CheckCircle2 size={15} /> {message}
        </p>
      ) : null}

      <div className="aps-detail-head">
        <input
          className="aps-title-input"
          style={{ color: "#12211a", fontWeight: 700, fontSize: 24, fontFamily: "'Newsreader', Georgia, serif" }}
          value={project.name}
          onChange={(e) => setProject({ ...project, name: e.target.value })}
        />
        {onOpenInternalQa ? (
          <button type="button" className="aps-secondary" onClick={() => goToStage("qa")} title="Configure this project’s QA pathway in step 6">
            <ClipboardCheck size={14} /> QA process setup →
          </button>
        ) : null}
        {onOpenCloseOut && project.activities_approval_status === "approved" ? (
          <button className="aps-secondary" onClick={() => onOpenCloseOut(projectId, project.name)} title="Open Project Close-out for this project">
            <ClipboardCheck size={14} /> Project Close-out →
          </button>
        ) : null}
        <button
          className="aps-delete-project"
          onClick={deleteProject}
          title="Delete only empty project records"
        >
          <Trash2 size={14} /> Delete
        </button>
      </div>

      <div className="aps-stage-shell" ref={stageTopRef}>
        <nav className="aps-stage-nav" aria-label="Project lifecycle setup">
          {PROJECT_SETUP_STAGES.map((stage, index) => (
            <button
              type="button"
              key={stage.key}
              className={`aps-stage-tab ${activeStage === stage.key ? "active" : ""} ${stageChecks[stage.key] ? "complete" : ""}`}
              disabled={deletingActivities || loadingProject}
              onClick={() => goToStage(stage.key)}
            >
              <span>{stageChecks[stage.key] ? <CheckCircle2 size={15} /> : index + 1}</span>
              <div><strong>{stage.label}</strong><small>{stage.key === "qa" ? stageChecks.qa ? "Configuration saved" : qaVisibility === "hidden" ? "Access restricted" : "Setup required" : stageChecks[stage.key] ? "Complete" : "In progress"}</small></div>
            </button>
          ))}
        </nav>
        <div className="aps-stage-heading">
          <div><span>Stage {stageIndex + 1} of {PROJECT_SETUP_STAGES.length}</span><h2>{currentStage.label}</h2><p>{currentStage.help}</p></div>
          <strong>{stageChecks[activeStage] ? "Ready to continue" : "Complete required items"}</strong>
        </div>
      </div>

      {activeStage === "details" ? <section className="aps-card aps-stage-panel" id="aps-section-details">
        <h2>Project initiation &amp; PMP baseline</h2>
        <div className="aps-form">
          <div className="aps-two">
            <input
              placeholder="Client name"
              value={project.client_name || ""}
              onChange={(e) =>
                setProject({ ...project, client_name: e.target.value })
              }
            />
            <input
              placeholder="Client contact"
              value={project.client_contact || ""}
              onChange={(e) =>
                setProject({ ...project, client_contact: e.target.value })
              }
            />
          </div>
          <div className="aps-two">
            <input
              placeholder="Project workspace link"
              value={project.sharepoint_link || ""}
              onChange={(e) =>
                setProject({ ...project, sharepoint_link: e.target.value })
              }
            />
            <input
              placeholder="Workspace link label (e.g. SharePoint)"
              value={project.sharepoint_label || ""}
              onChange={(e) =>
                setProject({ ...project, sharepoint_label: e.target.value })
              }
            />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <select
              value={project.overseeing_senior_ecologist_user_id || ""}
              onChange={(e) =>
                setProject({ ...project, overseeing_senior_ecologist_user_id: e.target.value || null })
              }
            >
              <option value="">Select Overseeing Senior Ecologist</option>
              {staff.map((person) => (
                <option key={person.id} value={person.id}>{person.name || person.email}</option>
              ))}
            </select>
            <select
              value={project.project_lead_user_id || ""}
              onChange={(e) =>
                setProject({ ...project, project_lead_user_id: e.target.value || null })
              }
            >
              <option value="">Select Project Lead</option>
              {staff.map((person) => (
                <option key={person.id} value={person.id}>{person.name || person.email}</option>
              ))}
            </select>
          </div>
          <textarea
            placeholder="Scope of works / agreed deliverables"
            value={project.scope_of_works || ""}
            onChange={(e) =>
              setProject({ ...project, scope_of_works: e.target.value })
            }
          />
          <textarea
            placeholder="Project notes / description"
            value={project.description || ""}
            onChange={(e) =>
              setProject({ ...project, description: e.target.value })
            }
          />
          <div className="aps-three">
            <label className="aps-field">
              {monthlyBudgetBaseline ? "Budget hours per month" : "Budget hours"}
              <input
                value={monthlyBudgetBaseline ? monthlyBudgetInputs.hours : project.budget_hours ?? ""}
                disabled={Boolean(monthlyBudgetBaseline && !monthlyBudgetBaseline.uniform)}
                placeholder={monthlyBudgetBaseline && !monthlyBudgetBaseline.uniform ? "Varies by month" : ""}
                inputMode="decimal"
                onChange={(e) => monthlyBudgetBaseline
                  ? setMonthlyBudgetInputs((current) => ({ ...current, hours: e.target.value }))
                  : setProject({ ...project, budget_hours: e.target.value })
                }
              />
            </label>
            <label className="aps-field">
              {monthlyBudgetBaseline ? "Budget $ per month" : "Budget $"}
              <input
                value={monthlyBudgetBaseline ? monthlyBudgetInputs.value : project.budget_dollars ?? ""}
                disabled={Boolean(monthlyBudgetBaseline && !monthlyBudgetBaseline.uniform)}
                placeholder={monthlyBudgetBaseline && !monthlyBudgetBaseline.uniform ? "Varies by month" : ""}
                inputMode="decimal"
                onChange={(e) => monthlyBudgetBaseline
                  ? setMonthlyBudgetInputs((current) => ({ ...current, value: e.target.value }))
                  : setProject({ ...project, budget_dollars: e.target.value })
                }
              />
            </label>
            <label className="aps-field">
              Status
              <select
                value={project.status}
                onChange={(e) =>
                  setProject({ ...project, status: e.target.value })
                }
              >
                {PROJECT_STATUS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {monthlyBudgetBaseline ? <div className="aps-note">
            <p>Approved aggregate: ${Number(monthlyBudgetBaseline.aggregateValue).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / {monthlyBudgetBaseline.aggregateHours} hours across {monthlyBudgetBaseline.monthCount} service month{monthlyBudgetBaseline.monthCount === 1 ? "" : "s"} (including any other approved sources). Actuals remain month-specific.</p>
            {monthlyBudgetBaseline.uniform
              ? <p>Saving these per-month values updates every approved service-month budget and its itemised allocations, not historical actuals or team hours.</p>
              : <><p>Monthly budgets differ. Bulk baseline editing and saving details are disabled. Resolve the budgets in the administrator per-source budget editor, then reload this project; no common value will be assumed.</p>{onOpenTracker ? <button type="button" className="aps-secondary" onClick={onOpenTracker}>Open per-source budget editor</button> : null}</>}
          </div> : null}
        </div>
      </section> : null}

      {activeStage === "details" ? <ProjectChargeRates key={projectId} session={session} projectId={projectId} projectName={project.name} /> : null}

      {/* Allocations */}
      {activeStage === "team" ? <section className="aps-card aps-stage-panel" id="aps-section-team">
        <div className="aps-card-head">
          <h2>
            <Users size={16} /> Staff allocations
          </h2>
        </div>
        {allocations.map((row, i) => (
          <div key={i} className="aps-row">
            <select
              value={row.staffUserId}
              onChange={(e) =>
                setAllocations(
                  allocations.map((r, j) =>
                    j === i ? { ...r, staffUserId: e.target.value } : r,
                  ),
                )
              }
            >
              <option value="">Select staff…</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.email}
                </option>
              ))}
            </select>
            <input
              placeholder="Role on project"
              value={row.roleOnProject}
              onChange={(e) =>
                setAllocations(
                  allocations.map((r, j) =>
                    j === i ? { ...r, roleOnProject: e.target.value } : r,
                  ),
                )
              }
            />
            <div className="aps-two">
              <input
                placeholder="Allocated hrs"
                value={row.allocatedHours}
                onChange={(e) =>
                  setAllocations(
                    allocations.map((r, j) =>
                      j === i ? { ...r, allocatedHours: e.target.value } : r,
                    ),
                  )
                }
              />
              <input
                placeholder="Rate $/hr"
                value={row.hourlyRate}
                onChange={(e) =>
                  setAllocations(
                    allocations.map((r, j) =>
                      j === i ? { ...r, hourlyRate: e.target.value } : r,
                    ),
                  )
                }
              />
            </div>
            <button
              className="aps-remove"
              onClick={() =>
                setAllocations(allocations.filter((_, j) => j !== i))
              }
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        <button
          className="aps-add"
          onClick={() =>
            setAllocations([
              ...allocations,
              {
                staffUserId: "",
                roleOnProject: "",
                allocatedHours: "",
                hourlyRate: "",
              },
            ])
          }
        >
          <Plus size={13} /> Add allocation
        </button>
      </section> : null}

      {/* Activities */}
      {activeStage === "deliverables" ? <section className="aps-card aps-stage-panel" id="aps-section-deliverables">
        <div className="aps-card-head">
          <h2>
            <ClipboardList size={16} /> Deliverables
          </h2>
        </div>
        <p className="aps-note">
          What you're actually producing for this project. Pick a deliverable
          type below and its standard activity checklist generates
          automatically — you then just allocate staff, budget and dates in
          Work Activities.
        </p>
        {deliverableTemplates.length ? (
          <div className="aps-quick-add" style={{ background: "#0f2a1a", borderRadius: 12, padding: "14px 16px", marginBottom: 16 }}>
            <div style={{ color: "#fffdf8", fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>Quick Add from Deliverable</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select value={quickAddTemplateId} disabled={Boolean(quickAddRequest)} onChange={(e) => setQuickAddTemplateId(e.target.value)} style={{ minWidth: 220 }}>
                <option value="">Select a deliverable…</option>
                {deliverableTemplates.map((t) => <option key={t.id} value={t.id}>{t.name} ({wbsForDeliverable(t.code, t.standard_activities || []).length} activities)</option>)}
                <option value={MANUAL_ACTIVITY_DELIVERABLE}>Other — enter work activities manually</option>
              </select>
              <input
                type="text"
                placeholder="Deliverable title (optional)"
                value={quickAddTitle}
                disabled={Boolean(quickAddRequest)}
                onChange={(e) => setQuickAddTitle(e.target.value)}
                style={{ minWidth: 200 }}
              />
              <button type="button" className="aps-secondary" onClick={quickAddFromTemplate} disabled={quickAddBusy || !quickAddTemplateId}>
                <ClipboardList size={13} /> {quickAddBusy ? "Saving…" : quickAddRequest ? "Retry saved output generation" : quickAddTemplateId === MANUAL_ACTIVITY_DELIVERABLE ? "Continue to work activities" : "Generate activities"}
              </button>
            </div>
            {quickAddRequest ? <p className="aps-note" role="status">Quick Add request retained: {quickAddRequest.resumeDeliverableId || quickAddRequest.requestId}. Retry resumes this output, not a new creation. If its checklist was edited, review the saved activities before continuing.</p> : null}
            {quickAddTemplateId === MANUAL_ACTIVITY_DELIVERABLE ? <p className="aps-manual-deliverable-choice">Use this option when no standard deliverable applies. It creates an <strong>Other</strong> deliverable without a generated checklist, then opens Work Activities with a blank row ready for your project-specific activity.</p> : null}
          </div>
        ) : null}
        {deliverables.length ? (
          <div className="aps-deliverables-list">
            {deliverables.map((d) => {
              const linkedCount = activities.filter((a) => a.deliverableId === d.id).length;
              return (
                <div key={d.id} className="aps-deliverable-row" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", borderRadius: 8, background: "#0f2a1a", marginBottom: 8 }}>
                  <div>
                    <strong style={{ color: "#fffdf8" }}>{d.title}</strong>
                    <div style={{ color: "#9db894", fontSize: 11.5 }}>{deliverableTypeLabel(d)} · {linkedCount} activit{linkedCount === 1 ? "y" : "ies"}{d.due_date ? ` · Due ${d.due_date}` : ""}</div>
                  </div>
                  <span style={{ color: "#cfe0c8", fontSize: 11, textTransform: "uppercase", letterSpacing: ".03em" }}>{(d.status || "not_started").replaceAll("_", " ")}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="aps-note">No deliverables added yet. Choose a template to generate a standard work breakdown, or choose <strong>Other</strong> to enter project-specific work activities yourself in the next step.</p>
        )}
      </section> : null}

      {activeStage === "activities" ? <section className="aps-card aps-stage-panel" id="aps-section-activities">
        <fieldset className="aps-activity-editor-controls" disabled={activitiesBusy}>
        {conflictPending ? <p className="aps-note" role="alert">Another editor changed saved activities. Your input is retained here and in the device draft. Reload and reconcile the current rows before saving; stale changes cannot be forced over another editor’s work.</p> : null}
        {activitiesDraftAvailable && !activitiesDraftRestored ? (
          <div style={{ background: "#fbf6e6", border: "1px solid #ece0bc", borderLeft: "3px solid #c9962a", borderRadius: 8, padding: "10px 14px", marginBottom: 14, fontSize: 12.5 }}>
            <strong>Unsaved activities found from a previous session.</strong> Restoring will replace what's currently shown below with your unsaved draft — review carefully if someone else may have edited this project since.
            <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
              <button type="button" className="aps-secondary" disabled={deletionResult?.unverified} onClick={() => { setActivities(activitiesDraftAvailable.map(hydrateActivityDraft)); setSelectedActivityKeys(new Set()); setDeletionResult(null); setActivitiesDraftRestored(true); }}>Restore draft</button>
              <button type="button" className="aps-secondary" onClick={() => { if (activitiesDraftKey) window.localStorage.removeItem(activitiesDraftKey); setActivitiesDraftAvailable(null); }}>Discard draft</button>
            </div>
          </div>
        ) : null}
        <div className="aps-card-head">
          <h2>
            <ClipboardList size={16} /> Work activities
          </h2>
        </div>
        <p className="aps-note">
          Assign each activity to one or more allocated staff members, set each
          person&apos;s approved hours, and confirm delivery dates. This remains a
          draft until Senior Ecologist approval is recorded in the final stage.
        </p>
        {deliverables.some((deliverable) => deliverable.deliverable_type === "other_manual_activities") ? <p className="aps-manual-activity-note"><strong>Custom activity plan:</strong> enter the project-specific work activities below. You can add, reorder and remove rows before allocating staff, hours and dates.</p> : null}
        <div className="aps-activity-selection-toolbar" aria-label="Work activity selection">
          <label className="aps-activity-select-all">
            <input type="checkbox" ref={selectAllActivitiesRef} checked={allActivitiesSelected} disabled={!activities.length}
              onChange={(event) => setSelectedActivityKeys(event.target.checked ? new Set(activities.map(activitySelectionKey)) : new Set())} />
            Select all activities
          </label>
          <span className="aps-activity-selection-count" role="status"> {selectedActivities.length} selected </span>
          <button type="button" className="aps-secondary" disabled={!selectedActivities.length} onClick={() => setSelectedActivityKeys(new Set())}>Clear selection</button>
          <button type="button" className="aps-activity-delete-selected" disabled={!selectedActivities.length} onClick={() => removeActivities(selectedActivities)}>
            <Trash2 size={14} /> Delete selected ({selectedActivities.length}){deletingActivities ? ` · Deleting… ${deleteProgress}` : ""}
          </button>
        </div>
        {deletionResult ? <p className={`aps-activity-deletion-result ${deletionResult.warning ? "warning" : "success"}`} role={deletionResult.warning ? "alert" : "status"}>{deletionResult.text}</p> : null}
        {scheduleNeedsRefresh ? <button type="button" className="aps-secondary" onClick={retryScheduleRefresh}>Refresh schedule</button> : null}
        {activities.map((row, i) => {
          const assignees = activityAssignees(row);
          const assignedStaffIds = new Set(assignees.map((assignee) => assignee.staffUserId));
          const availableAssigneeIds = allocatedStaffIds.filter((staffUserId) => !assignedStaffIds.has(staffUserId));
          const totalAllocatedHours = assignees.reduce((total, assignee) => total + (Number(assignee.allocatedHours) || 0), 0);
          const missingAllocatedHours = assignees.some((assignee) => !(Number(assignee.allocatedHours) > 0));
          const acknowledgedCount = acknowledgedAssigneeCount(assignees);
          const responseAssignees = assignees.filter((assignee) => assignee.responseNote);
          return (
          <div
            key={activitySelectionKey(row)}
            className={`aps-row aps-selectable-activity ${selectedActivityKeys.has(activitySelectionKey(row)) ? "is-selected" : ""}`}
            style={{ display: "flex", alignItems: "flex-start", gap: 8, opacity: dragIndex === i ? 0.5 : 1 }}
            draggable={!activitiesBusy}
            onDragStart={() => setDragIndex(i)}
            onDragEnd={() => setDragIndex(null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); reorderActivities(dragIndex, i); setDragIndex(null); }}
          >
            <span style={{ cursor: "grab", color: "#8a927c", paddingTop: 10, flexShrink: 0 }} title="Drag to reorder"><GripVertical size={15} /></span>
            <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 12, fontWeight: 700, color: "#6b755f", paddingTop: 11, flexShrink: 0, minWidth: 20 }}>{i + 1}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
            <input
              placeholder="Activity title"
              value={row.title}
              style={{ width: "100%", boxSizing: "border-box" }}
              onChange={(e) =>
                setActivities(
                  activities.map((r, j) =>
                    j === i ? { ...r, title: e.target.value } : r,
                  ),
                )
              }
            />
            <select
              value={row.taskCategory}
              onChange={(e) =>
                setActivities(
                  activities.map((r, j) =>
                    j === i ? { ...r, taskCategory: e.target.value } : r,
                  ),
                )
              }
            >
              <option value="">Task category…</option>
              {row.taskCategory && !TASK_CATEGORIES.includes(row.taskCategory) ? (
                <option value={row.taskCategory}>{row.taskCategory} (legacy)</option>
              ) : null}
              {TASK_CATEGORIES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <div className="aps-assignee-picker">
              <label className="aps-field" htmlFor={`activity-assignee-${i}`}>
                Add staff member
                <select
                  id={`activity-assignee-${i}`}
                  value=""
                  onChange={(e) => {
                    const staffUserId = e.target.value;
                    if (!staffUserId || assignedStaffIds.has(staffUserId)) return;
                    updateActivityAssignees(i, [...assignees, {
                      staffUserId,
                      allocatedHours: "",
                      acceptanceStatus: "awaiting_response",
                      responseNote: "",
                    }]);
                  }}
                >
                  <option value="">+ Add staff member</option>
                  {availableAssigneeIds.map((staffUserId) => (
                    <option key={staffUserId} value={staffUserId}>{staffNameAndEmail(staffUserId)}</option>
                  ))}
                </select>
              </label>
              {assignees.length ? (
                <ul className="aps-assignee-chips" aria-label={`Staff assigned to ${row.title || `activity ${i + 1}`}`}>
                  {assignees.map((assignee) => (
                    <li key={assignee.staffUserId} className="aps-assignee-chip">
                      <span>{staffNameAndEmail(assignee.staffUserId)}</span>
                      <label className="aps-assignee-hours">
                        <span>Allocated hours</span>
                        <input
                          type="number"
                          min="0"
                          step="0.25"
                          inputMode="decimal"
                          value={assignee.allocatedHours}
                          placeholder="TBC"
                          aria-label={`Allocated hours for ${staffNameAndEmail(assignee.staffUserId)}`}
                          onChange={(e) => updateActivityAssignees(i, assignees.map((current) => (
                            current.staffUserId === assignee.staffUserId
                              ? { ...current, allocatedHours: e.target.value, allocatedHoursTbc: e.target.value === "" }
                              : current
                          )))}
                        />
                      </label>
                      <button
                        type="button"
                        className="aps-assignee-remove"
                        aria-label={`Remove ${staffNameAndEmail(assignee.staffUserId)} from ${row.title || "this activity"}`}
                        onClick={() => updateActivityAssignees(i, assignees.filter((current) => current.staffUserId !== assignee.staffUserId))}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="aps-assignee-empty">No staff assigned yet. Add an allocated project team member.</p>}
              <p className={`aps-assignee-summary ${assignees.length && !missingAllocatedHours ? "ready" : "incomplete"}`} role="status">
                {assignees.length
                  ? <><strong>{assignees.length} staff member{assignees.length === 1 ? "" : "s"}</strong> · {assignees.some((assignee) => assignee.allocatedHours === "") ? `${totalAllocatedHours || 0} known hours + TBC` : `${totalAllocatedHours || 0} budgeted hour${totalAllocatedHours === 1 ? "" : "s"}`}{missingAllocatedHours ? " · confirm allocated hours" : ""}</>
                  : "Add at least one staff member and their allocated hours."}
              </p>
            </div>
            <textarea
              className="aps-activity-detail"
              rows={5}
              placeholder="Activity detail, deliverable or handover expectation"
              value={row.detail || ""}
              onChange={(e) =>
                setActivities(
                  activities.map((r, j) =>
                    j === i ? { ...r, detail: e.target.value } : r,
                  ),
                )
              }
            />
            <div className="aps-two">
              <label className="aps-field">
                Start date
                <input
                  type="date"
                  aria-label={`Start date for ${row.title || "activity"}`}
                  value={row.startDate || ""}
                  onChange={(e) =>
                    setActivities(
                      activities.map((r, j) =>
                        j === i ? { ...r, startDate: e.target.value } : r,
                      ),
                    )
                  }
                />
              </label>
              <label className="aps-field">
                Due date
                <input
                  type="date"
                  aria-label={`Due date for ${row.title || "activity"}`}
                  value={row.dueDate || ""}
                  onChange={(e) =>
                    setActivities(
                      activities.map((r, j) =>
                        j === i ? { ...r, dueDate: e.target.value } : r,
                      ),
                    )
                  }
                />
              </label>
            </div>
            <div className="aps-activity-state">
              <span className={`aps-activity-response ${assignees.length && acknowledgedCount === assignees.length ? "accepted" : "awaiting_response"}`}>
                Staff: {acknowledgedCount}/{assignees.length} acknowledged
              </span>
              <span className={`aps-activity-delivery ${row.status || "not_commenced"}`}>
                Delivery: {(row.status || "not_commenced").replaceAll("_", " ")} · {row.progressPercent ?? 0}%
              </span>
              {responseAssignees.length ? (
                <ul className="aps-assignee-responses" aria-label={`Staff responses for ${row.title || `activity ${i + 1}`}`}>
                  {responseAssignees.map((assignee) => <li key={assignee.staffUserId}><strong>{staffNameAndEmail(assignee.staffUserId)}:</strong> {assignee.responseNote}</li>)}
                </ul>
              ) : null}
              <small>Set delivery status and completion in the next <strong>Schedule</strong> step.</small>
              <label className="aps-check"><input type="checkbox" checked={row.locked === true} onChange={(e) => setActivities(activities.map((r, j) => j === i ? { ...r, locked: e.target.checked } : r))} /> Lock staff updates</label>
              <label className="aps-check"><input type="checkbox" checked={row.milestone === true} onChange={(e) => setActivities(activities.map((r, j) => j === i ? { ...r, milestone: e.target.checked } : r))} /> Milestone (shown as a diamond on the Gantt)</label>
            </div>
            </div>
            <button
              type="button"
              className="aps-remove"
              aria-label={`Delete ${row.title || "this activity"}`}
              onClick={() => removeActivities([row])}
            >
              <Trash2 size={14} />
            </button>
            <input className="aps-activity-selection-checkbox" type="checkbox" aria-label={`Select activity ${i + 1}: ${row.title || "Untitled activity"}`}
              checked={selectedActivityKeys.has(activitySelectionKey(row))}
              onChange={(event) => { const checked = event.target.checked; setSelectedActivityKeys((current) => { const next = new Set(current); if (checked) next.add(activitySelectionKey(row)); else next.delete(activitySelectionKey(row)); return next; }); }} />
          </div>
          );
        })}
        <button
          className="aps-add"
          onClick={() =>
            setActivities([
              ...activities,
              createBlankActivity(deliverables.find((deliverable) => deliverable.deliverable_type === "other_manual_activities")?.id || ""),
            ])
          }
        >
          <Plus size={13} /> Add activity
        </button>
        </fieldset>
      </section> : null}

      {/* Schedule — compact until a project lead chooses to edit the full delivery plan. */}
      {activeStage === "schedule" ? <><section className="aps-card aps-schedule-card aps-stage-panel" id="aps-section-schedule">
        <div className="aps-card-head">
          <button type="button" className="aps-schedule-toggle" onClick={() => setScheduleExpanded((open) => !open)} aria-expanded={scheduleExpanded}>
            <span><Calendar size={16} /> Schedule &amp; Gantt (auto-generated from Work activities)</span>
            <small>{schedule.length} key date{schedule.length === 1 ? "" : "s"} · {scheduleExpanded ? "Hide schedule" : "View, edit or add a non-staff milestone (e.g. an invoice date)"}</small>
          </button>
        </div>
        {!scheduleExpanded ? <p className="aps-schedule-summary">Open the schedule to review key dates, linked staff, delivery status and Gantt progress.</p> : null}
        {scheduleExpanded ? <div className="aps-schedule-editor">
          {schedule.map((row, i) => {
            const linkedStaff = [...new Set(
              activities
                .filter((activity) => activity.scheduleItemId === row.id)
                .flatMap((activity) => activityAssignees(activity).map((assignee) => assignee.staffUserId))
                .filter(Boolean),
            )].map((staffUserId) => staffRecord(staffUserId)?.name || staffRecord(staffUserId)?.email || "Allocated staff");
            return <div key={row.id || i} className="aps-schedule-row">
              <div className="aps-schedule-row-head"><strong>Key date {i + 1}</strong><span className={`aps-delivery-state ${row.status || "not_commenced"}`}>{ACTIVITY_STATUS[row.status || "not_commenced"]?.label || "Not yet commenced"}</span></div>
              <div className="aps-schedule-fields">
                <label className="aps-field">Schedule item<input placeholder="Schedule item" value={row.title} onChange={(e) => setSchedule(schedule.map((r, j) => j === i ? { ...r, title: e.target.value } : r))} /></label>
                <label className="aps-field">Delivery detail<input placeholder="Key deliverable or date context" value={row.detail} onChange={(e) => setSchedule(schedule.map((r, j) => j === i ? { ...r, detail: e.target.value } : r))} /></label>
                <label className="aps-field">Start date<input type="date" value={row.startDate} onChange={(e) => setSchedule(schedule.map((r, j) => j === i ? { ...r, startDate: e.target.value } : r))} /></label>
                <label className="aps-field">Key / due date<input type="date" value={row.endDate} onChange={(e) => setSchedule(schedule.map((r, j) => j === i ? { ...r, endDate: e.target.value } : r))} /></label>
                <label className="aps-field">Status<select value={row.status || "not_commenced"} onChange={(e) => updateScheduleStatus(i, e.target.value)}>{Object.entries(ACTIVITY_STATUS).map(([value, meta]) => <option key={value} value={value}>{meta.label}</option>)}</select></label>
                <label className="aps-field">Completion %<input type="number" min="0" max="100" step="5" value={row.progressPercent ?? 0} onChange={(e) => updateScheduleProgress(i, e.target.value)} /></label>
              </div>
              <div className="aps-schedule-assignment"><Users size={14} /><span><strong>Assigned staff:</strong> {linkedStaff.length ? linkedStaff.join(", ") : "No linked work activity yet"}</span></div>
              <div className="aps-schedule-actions">
                <label className="aps-check"><input type="checkbox" checked={row.milestone} onChange={(e) => setSchedule(schedule.map((r, j) => j === i ? { ...r, milestone: e.target.checked } : r))} /> Milestone</label>
                <label className="aps-check"><input type="checkbox" checked={row.locked === true} onChange={(e) => setSchedule(schedule.map((r, j) => j === i ? { ...r, locked: e.target.checked } : r))} /> Lock staff updates</label>
                <button type="button" className="aps-remove" title="Delete schedule item" aria-label={`Delete ${row.title || "schedule item"}`} onClick={() => setSchedule(schedule.filter((_, j) => j !== i))}><Trash2 size={14} /> Delete</button>
              </div>
            </div>;
          })}
          <button className="aps-add" onClick={() => setSchedule([...schedule, { title: "", detail: "", startDate: "", endDate: "", milestone: false, progressPercent: 0, status: "not_commenced", locked: false }])}><Plus size={13} /> Add key date</button>
        </div> : null}
      </section>

      <ProjectGantt schedule={schedule} />
      </> : null}

      {activeStage === "qa" ? <section className="aps-stage-panel" id="aps-section-qa" aria-label="Project QA process setup">
        <div hidden={qaVisibility !== "visible"} inert={qaVisibility !== "visible" ? "" : undefined}>
        {qaIdentity.authorised && projectId && project.id ? <ProjectQADashboard
          key={qaMountKey}
          projectId={projectId}
          embedded
          setupMode
          onWorkspaceChange={updateQaState}
        /> : null}
        </div>
        {qaVisibility !== "visible" || !qaIdentity.authorised || !project.id ? <p className="aps-note" role="status">{!projectId || !project.id ? "Save the project before configuring its QA pathway." : qaVisibility === "loading" ? "Checking QA access…" : qaVisibility === "error" ? "Could not check QA access. Refresh before continuing." : "QA setup is restricted by Portal Management. Ask an authorised QA administrator to configure this project. Existing server approval gates still apply."}</p> : null}
      </section> : null}

      {activeStage === "review" ? (() => {
        const namedActivities = activities.filter((a) => (a.title || "").trim());
        const checks = [
          { label: "Deliverables Added", pass: deliverables.length > 0 },
          { label: "Activities Allocated", pass: namedActivities.length > 0 && namedActivities.every((activity) => activityAssignees(activity).length > 0) },
          { label: "Activity Hours Budgeted", pass: namedActivities.length > 0 && namedActivities.every((activity) => activityAssignees(activity).every((assignee) => Number(assignee.allocatedHours) > 0)) },
          { label: "Team Assigned", pass: allocations.some((a) => a.staffUserId) },
          { label: "Dates Assigned", pass: namedActivities.length > 0 && namedActivities.every((a) => a.dueDate || a.startDate) },
          { label: "QA configuration saved (technical approvals remain separate)", pass: qaVisibility === "visible" && qaSetup.configured },
          { label: qaVisibility === "visible" ? "QA G0 commencement approved and current server readiness confirmed" : "Current QA G0 readiness not verified — authorised QA access required", pass: qaVisibility === "visible" && qaCommencementReady },
        ];
        const readiness = Math.round((checks.filter((c) => c.pass).length / checks.length) * 100);
        const totalBudget = allocations.reduce((sum, a) => sum + (Number(a.allocatedHours) || 0) * (Number(a.hourlyRate) || 0), 0);

        return (
          <section className="aps-card aps-stage-panel" id="aps-section-review">
            <div className="aps-card-head">
              <h2><ClipboardCheck size={16} /> Review &amp; Readiness</h2>
            </div>
            <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 16 }}>
              <div><div style={{ color: "#8a927c", fontSize: 11, textTransform: "uppercase" }}>Deliverables</div><div style={{ fontSize: 20, fontWeight: 700 }}>{deliverables.length}</div></div>
              <div><div style={{ color: "#8a927c", fontSize: 11, textTransform: "uppercase" }}>Activities</div><div style={{ fontSize: 20, fontWeight: 700 }}>{namedActivities.length}</div></div>
              <div><div style={{ color: "#8a927c", fontSize: 11, textTransform: "uppercase" }}>Team Members</div><div style={{ fontSize: 20, fontWeight: 700 }}>{allocations.filter((a) => a.staffUserId).length}</div></div>
              <div><div style={{ color: "#8a927c", fontSize: 11, textTransform: "uppercase" }}>Budget</div><div style={{ fontSize: 20, fontWeight: 700 }}>{totalBudget ? `$${totalBudget.toLocaleString("en-AU", { maximumFractionDigits: 0 })}` : "—"}</div></div>
              <div><div style={{ color: "#8a927c", fontSize: 11, textTransform: "uppercase" }}>Readiness</div><div style={{ fontSize: 20, fontWeight: 700, color: readiness === 100 ? "#2c6a34" : "#c98a1e" }}>{readiness}%</div></div>
            </div>
            <div>
              {checks.map((c) => (
                <div key={c.label} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", color: c.pass ? "#2c6a34" : "#a5772b" }}>
                  {c.pass ? <Check size={15} /> : <AlertCircle size={15} />} {c.label}
                </div>
              ))}
            </div>
            <p className="aps-note" style={{ marginTop: 12 }}>
              This reflects the saved project baseline. Submit it for Senior Ecologist review when the readiness checks pass. An administrator may instead record a reasoned override for an accepted project; it activates the live tracker and sends each saved, assigned work activity to the relevant staff member immediately.
            </p>
          </section>
        );
      })() : null}

      <footer className="aps-stage-actions">
        <button
          type="button"
          className="aps-secondary"
          disabled={stageIndex === 0 || activitiesBusy || gateBusy}
          onClick={() => goToStage(PROJECT_SETUP_STAGES[stageIndex - 1]?.key || "details")}
        >
          <ArrowLeft size={14} /> Previous stage
        </button>
        <div className="aps-stage-actions__right">
          {activeStage === "qa" ? (
            <button type="button" className="aps-primary" disabled={activitiesBusy || qaVisibility === "loading" || qaVisibility === "error"} onClick={() => saveStage(true)}>
              <CheckCircle2 size={14} /> Continue to Review &amp; activate
            </button>
          ) : activeStage !== "review" ? (
            <>
              <button type="button" className="aps-secondary" disabled={activitiesBusy || (activeStage === "details" && Boolean(monthlyBudgetBaseline && !monthlyBudgetBaseline.uniform))} onClick={() => saveStage(false)}>
                <Save size={14} /> {stageSaving ? "Saving…" : "Save progress"}
              </button>
              <button type="button" className="aps-primary" disabled={activitiesBusy || (activeStage === "details" && Boolean(monthlyBudgetBaseline && !monthlyBudgetBaseline.uniform))} onClick={() => saveStage(true)}>
                <CheckCircle2 size={14} /> {stageSaving ? "Saving…" : activeStage === "activities" ? "Save activities & continue to Schedule" : `Complete stage${nextStage ? " & continue" : ""}`}
              </button>
            </>
          ) : project.activities_approval_status === "approved" ? (
            <>
              <button type="button" className="aps-secondary" disabled={gateBusy} onClick={() => runApprovalGate("retry_notifications")}>Retry assignment notifications</button>
              {onOpenTracker ? <button type="button" className="aps-primary" onClick={onOpenTracker}><ClipboardList size={14} /> Open live tracker</button> : null}
              {onOpenCloseOut ? <button type="button" className="aps-secondary" onClick={() => onOpenCloseOut(projectId, project.name)}><ClipboardCheck size={14} /> Project close-out</button> : null}
            </>
          ) : project.activities_approval_status === "pending_se_review" ? (
            <>
              <button type="button" className="aps-secondary" disabled={gateBusy} onClick={() => runApprovalGate("reset")}>Return to draft</button>
              <button type="button" className="aps-primary" disabled={gateBusy} onClick={() => runApprovalGate("approve")}>
                <CheckCircle2 size={14} /> {gateBusy ? "Activating…" : "Record approval & activate"}
              </button>
              <button
                type="button"
                className="aps-secondary"
                disabled={gateBusy}
                onClick={() => {
                  const reason = window.prompt("Administrator override reason (recorded in the project approval audit trail):");
                  if (reason !== null) runApprovalGate("administrator_override", reason);
                }}
              >
                Administrator override
              </button>
            </>
          ) : (
            <>
              <button type="button" className="aps-primary" disabled={gateBusy || !setupReadyForReview} onClick={() => runApprovalGate("request_review")}>
                <ClipboardCheck size={14} /> {gateBusy ? "Submitting…" : "Submit for Senior Ecologist review"}
              </button>
              <button
                type="button"
                className="aps-secondary"
                disabled={gateBusy}
                onClick={() => {
                  const reason = window.prompt("Administrator override reason (recorded in the project approval audit trail). All saved assigned work activities will be sent to staff immediately:");
                  if (reason !== null) runApprovalGate("administrator_override", reason);
                }}
              >
                Override & activate
              </button>
            </>
          )}
        </div>
      </footer>

    </div>
  );
}
