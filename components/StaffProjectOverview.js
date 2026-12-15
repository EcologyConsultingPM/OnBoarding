"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FolderKanban,
  ListChecks,
  Loader2,
  LockKeyhole,
  RefreshCw,
  Search,
  ShieldCheck,
  UsersRound,
  Wallet,
} from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import { PROJECT_SOURCES_CHANGED } from "../lib/projectSourceSignals";
import { parseStaffProjectLocation, staffProjectReturnHref, staffProjectWorkHref } from "../lib/staffProjectNavigation";
import WorkspaceNav from "./WorkspaceNav";
import styles from "./StaffProjectOverview.module.css";

const STATUS_LABELS = {
  active: "Active",
  not_commenced: "Not commenced",
  need_info: "Information required",
  paused_other: "Paused",
  qa_review: "In QA review",
  completed: "Completed",
  complete: "Completed",
  pending: "Awaiting response",
  pending_acceptance: "Awaiting response",
  accepted: "Accepted",
  actioned: "Accepted",
  assigned: "Assigned",
  in_progress: "In progress",
  draft: "Draft",
  submitted: "Awaiting review",
  reviewed: "Awaiting approval",
  approved: "Approved",
  closed: "Closed",
  not_started: "Not started",
  changes_requested: "Changes requested",
  na_approved: "N/A approved",
};
const TABS = [
  { id: "overview", label: "Brief", Icon: FolderKanban },
  { id: "team", label: "Project team", Icon: UsersRound },
  { id: "activities", label: "Work activities", Icon: ListChecks },
  { id: "schedule", label: "Schedule", Icon: CalendarDays },
  { id: "qa", label: "Project QA", Icon: ShieldCheck },
];
const PAGE_SIZE = 25;
const EMPTY_VISIBILITY = { activities: false, tracker: false, qa: false };
const number = (value) =>
  value !== null &&
  value !== undefined &&
  value !== "" &&
  Number.isFinite(Number(value))
    ? Number(value)
    : null;
const label = (value) =>
  STATUS_LABELS[value] || String(value || "Not recorded").replaceAll("_", " ");
const percent = (value) =>
  number(value) === null ? null : Math.max(0, Math.min(100, Number(value)));
export function financialTone(remaining, budget) {
  const balance = number(remaining);
  const baseline = number(budget);
  if (balance === null || baseline === null) return "unavailable";
  if (balance < 0) return "over";
  if (baseline === 0 || balance / baseline <= 0.1) return "watch";
  return "healthy";
}

export function formatOverviewHours(value) {
  const amount = number(value);
  return amount === null
    ? "Unavailable"
    : `${amount.toLocaleString("en-AU", { maximumFractionDigits: 1 })} h`;
}
export function formatOverviewBudget(value) {
  const amount = number(value);
  return amount === null
    ? "Unavailable"
    : new Intl.NumberFormat("en-AU", {
        style: "currency",
        currency: "AUD",
        maximumFractionDigits: 2,
      }).format(amount);
}
export function formatOverviewDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(String(value).slice(0, 10)))
    return "Not set";
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? "Not set"
    : date.toLocaleDateString("en-AU", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
}
function Badge({ value, children }) {
  const tone = [
    "approved",
    "completed",
    "closed",
    "accepted",
    "actioned",
  ].includes(value)
    ? "green"
    : ["need_info", "changes_requested", "paused_other", "historical_approval"].includes(value)
      ? "earth"
      : "blue";
  return (
    <span className={`${styles.badge} ${styles[tone]}`}>
      {children || label(value)}
    </span>
  );
}
function Progress({ value, text }) {
  const progress = percent(value);
  return (
    <div className={styles.progress}>
      <div>
        <span>{text}</span>
        <strong>{progress === null ? "Unavailable" : `${progress}%`}</strong>
      </div>
      {progress !== null ? (
        <div className={styles.track}>
          <span style={{ width: `${progress}%` }} />
        </div>
      ) : null}
    </div>
  );
}
function Empty({ children }) {
  return <p className={styles.empty}>{children}</p>;
}
function DateRange({ start, end }) {
  return (
    <span>
      {formatOverviewDate(start)} <span aria-hidden="true">–</span>{" "}
      {formatOverviewDate(end)}
    </span>
  );
}
function QASummary({ qa }) {
  if (!qa || qa.state === "unavailable")
    return (
      <Empty>
        QA status is unavailable. The project overview remains available.
      </Empty>
    );
  if (qa.state === "hidden")
    return (
      <Empty>Project QA is not visible under your portal permissions.</Empty>
    );
  if (qa.state === "not_configured")
    return (
      <Empty>
        Internal QA has not been configured for this project. No approvals are
        implied.
      </Empty>
    );
  return (
    <>
      <Progress
        value={qa.completionPercent}
        text="Accepted applicable QA controls"
      />
      <div className={styles.smallStats}>
        <span>
          <strong>
            {qa.acceptedTasks ?? "—"} / {qa.applicableTasks ?? "—"}
          </strong>{" "}
          accepted
        </span>
        <span>
          <strong>{qa.naApprovedTasks ?? "—"}</strong> approved N/A
        </span>
        <span>
          <strong>{qa.overdueTasks ?? "—"}</strong> overdue
        </span>
        <span>
          <strong>{qa.openIssues ?? "—"}</strong> open issues
        </span>
      </div>
      <div className={styles.gates}>
        {(qa.gates || []).map((gate) => (
          <div key={gate.id}>
            <strong>{gate.id}</strong>
            <span>{gate.label}</span>
            <Badge value={gate.current === true ? "approved" : ["approved", "closed", "na_approved"].includes(gate.status) ? "historical_approval" : gate.status}>
              {gate.current === true ? "Current approval" : ["approved", "closed", "na_approved"].includes(gate.status) ? "Historical approval — not current" : label(gate.status)}
            </Badge>
          </div>
        ))}
      </div>
    </>
  );
}
export function ProjectBrief({ project, visibility }) {
  const financials = project.financials;
  const hoursTone = financialTone(
    financials?.remainingHours,
    financials?.budgetHours,
  );
  const budgetTone = financialTone(
    financials?.remainingBudget,
    financials?.budget,
  );
  return (
    <>
      <section className={styles.section}>
        <h3>Project brief</h3>
        <p className={styles.description}>
          {project.description ||
            "A project description has not been recorded."}
        </p>
        <dl className={styles.facts}>
          <div>
            <dt>Client</dt>
            <dd>{project.clientName || "Not recorded"}</dd>
          </div>
          <div>
            <dt>Delivery period</dt>
            <dd>
              <DateRange start={project.startDate} end={project.endDate} />
            </dd>
          </div>
          <div>
            <dt>Current team</dt>
            <dd>
              {project.teamCount == null
                ? "Unavailable"
                : `${project.teamCount} member${project.teamCount === 1 ? "" : "s"}`}
            </dd>
          </div>
          <div>
            <dt>Your access</dt>
            <dd>
              {project.isTeamMember
                ? "Project team · assigned actions only"
                : "Project overview · read only"}
            </dd>
          </div>
        </dl>
      </section>
      {visibility.tracker ? (
        <section className={styles.section}>
          <div className={styles.sectionTitle}>
            <div>
              <span className={styles.eyebrow}>Whole-project position</span>
              <h3>Hours & budget</h3>
            </div>
            <Wallet size={19} />
          </div>
          <div className={styles.metrics}>
            <div className={`${styles.financialMetric} ${styles[hoursTone]}`} data-financial-tone={hoursTone}>
              <span>Hours remaining</span>
              <strong>
                {formatOverviewHours(financials?.remainingHours)}
              </strong>
            </div>
            <div className={`${styles.financialMetric} ${styles[budgetTone]}`} data-financial-tone={budgetTone}>
              <span>Budget remaining</span>
              <strong>
                {formatOverviewBudget(financials?.remainingBudget)}
              </strong>
            </div>
            <div>
              <span>Budget hours</span>
              <strong>{formatOverviewHours(financials?.budgetHours)}</strong>
            </div>
            <div>
              <span>Hours recorded</span>
              <strong>{formatOverviewHours(financials?.usedHours)}</strong>
            </div>
            <div>
              <span>Accepted budget</span>
              <strong>{formatOverviewBudget(financials?.budget)}</strong>
            </div>
            <div>
              <span>Recorded spend</span>
              <strong>{formatOverviewBudget(financials?.actualSpend)}</strong>
            </div>
          </div>
          <div className={styles.budgetLegend} role="note" aria-label="Budget status colours">
            <span className={`${styles.legendItem} ${styles.healthy}`}>On track</span>
            <span className={`${styles.legendItem} ${styles.watch}`}>10% or less remaining</span>
            <span className={`${styles.legendItem} ${styles.over}`}>Over budget</span>
          </div>
          <p className={styles.note}>
            Project totals, not your personal allocation. A negative balance
            shows an overrun. Individual rates, internal costs and margins are
            not shown.
          </p>
          {financials?.budgetBasis === "legacy_unverified" ? (
            <p className={styles.warning}>
              Legacy project-register budget · not yet verified against approved
              budget sources.
            </p>
          ) : null}
          {!financials ||
          [
            financials.budget,
            financials.actualSpend,
            financials.budgetHours,
            financials.remainingBudget,
          ].some((value) => number(value) === null) ? (
            <p className={styles.warning}>
              Some tracker values are unavailable. Missing information is not
              shown as zero; ask the Project Manager for an update.
            </p>
          ) : null}
        </section>
      ) : null}
      {visibility.qa ? (
        <section className={styles.section}>
          <h3>QA position</h3>
          <QASummary qa={project.qa} />
        </section>
      ) : null}
    </>
  );
}
export function ProjectTeam({ project }) {
  if (project.availability?.team === "unavailable")
    return (
      <Empty>
        The current project team is unavailable. Please refresh or contact the
        Project Manager.
      </Empty>
    );
  return (
    <section className={styles.section}>
      <h3>Current project team</h3>
      <p className={styles.note}>
        Current project roles and accepted work assignments. Past timesheet
        contributors are not automatically current team members.
      </p>
      {project.team?.length ? (
        <ul className={styles.team}>
          {project.team.map((person) => (
            <li key={person.id}>
              <span className={styles.avatar} aria-hidden="true">
                {String(person.name || "T")
                  .split(" ")
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((part) => part[0])
                  .join("")}
              </span>
              <div>
                <strong>
                  {person.name}
                  {person.isMe ? <span className={styles.you}>You</span> : null}
                </strong>
                <span>
                  {(person.roles || []).join(" · ") || "Project team"}
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No current team members have been recorded.</Empty>
      )}
    </section>
  );
}
export function ProjectActivities({ project, readOnly, visibility, returnHref }) {
  if (project.availability?.activities === "unavailable")
    return (
      <Empty>
        Work activities are unavailable. A failed read is not an empty work
        plan.
      </Empty>
    );
  const activities = project.activities || [];
  return (
    <section className={styles.section}>
      <h3>Work activities</h3>
      <p className={styles.note}>
        Everyone can see the delivery plan. Progress, acceptance and amendments
        stay in the controlled assigned-work workspace.
      </p>
      {activities.length ? (
        <div className={styles.tableWrap}>
          <table>
            <thead>
              <tr>
                <th>Activity / category</th>
                <th>Assigned people</th>
                <th>Dates</th>
                <th>Status / progress</th>
                <th>Your action</th>
              </tr>
            </thead>
            <tbody>
              {activities.map((activity) => (
                <tr key={activity.id}>
                  <td>
                    <strong>{activity.title}</strong>
                    <small>{activity.category || "Category not set"}</small>
                  </td>
                  <td>
                    {activity.assignees?.length
                      ? activity.assignees.map((person) => (
                          <span className={styles.assignee} key={person.id}>
                            {person.name}
                            <small>{label(person.acceptanceStatus)}</small>
                          </span>
                        ))
                      : "Unassigned"}
                  </td>
                  <td>
                    <small>
                      Start {formatOverviewDate(activity.startDate)}
                    </small>
                    <small>Due {formatOverviewDate(activity.dueDate)}</small>
                  </td>
                  <td>
                    <Badge value={activity.status} />
                    <small>
                      {percent(activity.progressPercent) === null
                        ? "Progress unavailable"
                        : `${percent(activity.progressPercent)}% complete`}
                    </small>
                  </td>
                  <td>
                    {!readOnly &&
                    (activity.canUpdate === true || activity.canViewOwnWork === true) &&
                    visibility.tracker ? (
                      <a
                        className={styles.textLink}
                        href={staffProjectWorkHref("/staff/project-tracker", project.id, returnHref)}
                      >
                        {activity.locked ? "View my locked work" : "Open my work"} <ChevronRight size={14} />
                      </a>
                    ) : (
                      <span className={styles.viewOnly}>
                        <LockKeyhole size={14} /> {activity.isMine && !activity.canUpdate && !activity.locked ? "Awaiting acceptance · view only" : "View only"}
                      </span>
                    )}
                    {activity.locked ? <small className={styles.lockedNote}>Locked for project-lead review</small> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>No active work activities have been recorded.</Empty>
      )}
    </section>
  );
}
export function ProjectSchedule({ project }) {
  if (project.availability?.schedule === "unavailable")
    return (
      <Empty>
        The project schedule is unavailable. Please refresh or contact the
        Project Manager.
      </Empty>
    );
  return (
    <section className={styles.section}>
      <div className={styles.sectionTitle}>
        <h3>Project schedule</h3>
        <span className={styles.viewOnly}>
          <LockKeyhole size={13} /> Read only
        </span>
      </div>
      <p className={styles.note}>
        Project dates and milestones are maintained by the Project Manager.
        Activity due dates remain visible in Work activities.
      </p>
      {project.schedule?.length ? (
        <ol className={styles.schedule}>
          {project.schedule.map((item) => (
            <li key={item.id}>
              <span
                className={`${styles.scheduleDot} ${item.milestone ? styles.milestone : ""}`}
                aria-hidden="true"
              />
              <div>
                <div className={styles.scheduleTitle}>
                  <strong>{item.title}</strong>
                  {item.milestone ? (
                    <Badge value="approved">Milestone</Badge>
                  ) : null}
                </div>
                <DateRange start={item.startDate} end={item.endDate} />
                <div className={styles.scheduleMeta}>
                  <Badge value={item.status} />
                  <span>
                    {percent(item.progressPercent) === null
                      ? "Progress unavailable"
                      : `${percent(item.progressPercent)}% complete`}
                  </span>
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <Empty>No active schedule items have been recorded.</Empty>
      )}
    </section>
  );
}
export function ProjectQA({ project, readOnly, returnHref }) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionTitle}>
        <h3>Project-specific QA</h3>
        {!readOnly &&
        project.isTeamMember &&
        project.qa?.state === "configured" ? (
          <a
            className={styles.textLink}
            href={staffProjectWorkHref("/staff/qa", project.id, returnHref)}
          >
            Open my QA workspace <ChevronRight size={14} />
          </a>
        ) : null}
      </div>
      <p className={styles.note}>
        This summary does not grant completion, review or approval authority.
        Each controlled action still requires its assigned person and current
        delegation.
      </p>
      <QASummary qa={project.qa} />
      {project.qa?.state === "configured" && project.qa.stages?.length ? (
        <div className={styles.stageList}>
          {project.qa.stages.map((stage) => (
            <div key={stage.id}>
              <div>
                <strong>
                  {stage.id} · {stage.title}
                </strong>
                <small>
                  {stage.accepted ?? "—"} / {stage.applicable ?? "—"} applicable
                  controls accepted
                  {stage.naApproved ? ` · ${stage.naApproved} N/A` : ""}
                </small>
              </div>
              <Progress value={stage.completionPercent} text="Accepted" />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export default function StaffProjectOverview({ previewData = null }) {
  const { session } = useAuth();
  const readOnly = Boolean(previewData);
  const actorId = session?.user?.id || "";
  const token = useRef(session?.access_token || "");
  token.current = session?.access_token || "";
  const initialLocation = useRef(null);
  if (initialLocation.current === null) initialLocation.current = parseStaffProjectLocation(typeof window === "undefined" || readOnly ? "" : window.location.search);
  const previousActor = useRef(actorId);
  const [projects, setProjects] = useState(previewData?.projects || []);
  const [selectedId, setSelectedId] = useState(previewData?.project?.id || initialLocation.current.projectId);
  const [project, setProject] = useState(previewData?.project || null);
  const [visibility, setVisibility] = useState(
    previewData?.visibility || EMPTY_VISIBILITY,
  );
  const [search, setSearch] = useState(initialLocation.current.search);
  const [query, setQuery] = useState(initialLocation.current.search);
  const [offset, setOffset] = useState(initialLocation.current.offset);
  const [pagination, setPagination] = useState(
    previewData?.pagination || { total: 0, hasMore: false },
  );
  const [tab, setTab] = useState(initialLocation.current.tab);
  const [listLoading, setListLoading] = useState(!readOnly);
  const [detailLoading, setDetailLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [updatedAt, setUpdatedAt] = useState(previewData?.updatedAt || "");
  const [dataActor, setDataActor] = useState(actorId);
  const listGeneration = useRef(0);
  const detailGeneration = useRef(0);
  const lastRefresh = useRef(0);

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = setTimeout(() => {
      setOffset(0);
      setQuery(search.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [search, query]);
  useEffect(() => {
    if (readOnly || previousActor.current === actorId) return;
    previousActor.current = actorId;
    listGeneration.current += 1;
    detailGeneration.current += 1;
    setProjects([]);
    setProject(null);
    setSelectedId("");
    setVisibility(EMPTY_VISIBILITY);
    setUpdatedAt("");
    setDataActor(actorId);
  }, [actorId, readOnly]);
  useEffect(() => {
    if (readOnly || !actorId || !token.current) return;
    const controller = new AbortController();
    const generation = ++listGeneration.current;
    setListLoading(true);
    setListError("");
    const params = new URLSearchParams({
      offset: String(offset),
      limit: String(PAGE_SIZE),
    });
    if (query) params.set("search", query);
    fetch(`/api/staff/project-overview?${params}`, {
      headers: { Authorization: `Bearer ${token.current}` },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok)
          throw new Error(body.error || "Could not load active projects.");
        if (
          !Array.isArray(body.projects) ||
          !body.pagination ||
          !body.visibility
        )
          throw new Error("The project overview response was incomplete.");
        if (controller.signal.aborted || generation !== listGeneration.current)
          return;
        setProjects(body.projects);
        setPagination(body.pagination);
        setVisibility(body.visibility);
        setUpdatedAt(body.updatedAt || "");
        // An explicit target is resolved by the detail API, independently of
        // directory pagination/search. Never silently substitute another project.
        setSelectedId((current) => current || body.projects[0]?.id || "");
      })
      .catch((error) => {
        if (controller.signal.aborted || generation !== listGeneration.current)
          return;
        setListError(error.message || "Could not load active projects.");
        setProjects([]);
      })
      .finally(() => {
        if (!controller.signal.aborted && generation === listGeneration.current)
          setListLoading(false);
      });
    return () => controller.abort();
  }, [actorId, offset, query, readOnly, refreshKey]);
  useEffect(() => {
    if (readOnly || !actorId || !token.current || !selectedId) return;
    const controller = new AbortController();
    const generation = ++detailGeneration.current;
    setDetailLoading(true);
    setDetailError("");
    setProject((current) => (current?.id === selectedId ? current : null));
    fetch(
      `/api/staff/project-overview?projectId=${encodeURIComponent(selectedId)}`,
      {
        headers: { Authorization: `Bearer ${token.current}` },
        cache: "no-store",
        signal: controller.signal,
      },
    )
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok)
          throw new Error(body.error || "Could not load this project.");
        if (!body.project || body.project.id !== selectedId || !body.visibility)
          throw new Error("The project detail response was incomplete.");
        if (
          controller.signal.aborted ||
          generation !== detailGeneration.current
        )
          return;
        setProject(body.project);
        setVisibility(body.visibility);
        setUpdatedAt(body.updatedAt || "");
      })
      .catch((error) => {
        if (
          controller.signal.aborted ||
          generation !== detailGeneration.current
        )
          return;
        setDetailError(error.message || "Could not load this project.");
        setProject(null);
      })
      .finally(() => {
        if (
          !controller.signal.aborted &&
          generation === detailGeneration.current
        )
          setDetailLoading(false);
      });
    return () => controller.abort();
  }, [actorId, selectedId, readOnly, refreshKey]);
  useEffect(() => {
    if (readOnly || !actorId) return;
    const refresh = () => {
      if (
        document.visibilityState !== "visible" ||
        Date.now() - lastRefresh.current < 750
      )
        return;
      lastRefresh.current = Date.now();
      setRefreshKey((value) => value + 1);
    };
    const storage = (event) => {
      if (event.key === PROJECT_SOURCES_CHANGED) refresh();
    };
    const sourceEvents = [
      PROJECT_SOURCES_CHANGED,
      "staff-calendar-source-changed",
      "staff-capacity-source-changed",
      "project-activities-updated",
      "project-schedule-updated",
      "ec:project-tracker-updated",
      "ec:portal-data-changed",
    ];
    sourceEvents.forEach((event) => window.addEventListener(event, refresh));
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", refresh);
    const timer = setInterval(refresh, 60000);
    return () => {
      clearInterval(timer);
      sourceEvents.forEach((event) =>
        window.removeEventListener(event, refresh),
      );
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [actorId, readOnly]);

  const visibleTabs = TABS.filter(
    (item) =>
      !["activities", "schedule", "qa"].includes(item.id) ||
      (item.id === "qa" ? visibility.qa : visibility.activities),
  );
  const activeTab = visibleTabs.some((item) => item.id === tab)
    ? tab
    : "overview";
  const returnHref = staffProjectReturnHref({ projectId: selectedId, tab: activeTab, search: query, offset });
  useEffect(() => {
    if (readOnly || dataActor !== actorId || !returnHref || window.location.pathname !== "/staff/projects") return;
    // Replace only this standalone brief's context, not the root portal history.
    const current = new URL(window.location.href);
    if (`${current.pathname}${current.search}` !== returnHref) window.history.replaceState(window.history.state, "", returnHref);
  }, [actorId, dataActor, readOnly, returnHref]);
  const displayedProjects = readOnly
    ? projects.filter((item) =>
        item.name.toLowerCase().includes(query.toLowerCase()),
      )
    : projects;
  const selectProject = (id) => {
    setSelectedId(id);
    setTab("overview");
    setDetailError("");
    if (readOnly)
      setProject(
        previewData.details?.[id] ||
          previewData.projects.find((item) => item.id === id) ||
          null,
      );
  };
  if (!readOnly && !session?.access_token)
    return (
      <main className={styles.root}>
        <Empty>Sign in to view active project information.</Empty>
      </main>
    );
  if (!readOnly && dataActor !== actorId)
    return (
      <main className={styles.root}>
        <p className={styles.loading} role="status">
          Loading your authorised project overview…
        </p>
      </main>
    );

  return (
    <main className={styles.root} aria-label="Staff project overview">
      {readOnly ? (
        <div className={styles.previewBanner}>
          <LockKeyhole size={15} />
          <span>
            Design preview · illustrative project information · no live data or
            amendments
          </span>
          <a href="/qa-preview">Internal QA design</a>
        </div>
      ) : null}
      <header className={styles.hero}>
        <div>
          <span className={styles.brandline}>
            <img src="/ec-qa-logo.png" alt="Ecology Consulting" />
            <span>
              Staff Portal <i /> Project visibility
            </span>
          </span>
          <h1>Staff projects</h1>
          <p>Project briefs and delivery status. Assigned actions stay in your workspace.</p>
        </div>
        <div className={styles.heroActions}>
          {!readOnly ? (
            <>
              <WorkspaceNav audience="staff" showBack={false} />
              <a
                className={styles.secondaryButton}
                href={returnHref ? `/staff/project-tracker?returnTo=${encodeURIComponent(returnHref)}` : "/staff/project-tracker"}
              >
                My assigned work <ArrowRight size={14} />
              </a>
            </>
          ) : (
            <span className={styles.previewLabel}>Read-only design</span>
          )}
        </div>
      </header>
      <div className={styles.accessNote}>
        <ShieldCheck size={16} />
        <p>
          Browse all active projects. Teams, budgets, schedules and other
          people’s work are view only. Use your assigned workspace for permitted
          activity updates or delegated QA actions.
        </p>
      </div>
      <div className={styles.workspace}>
        <aside className={styles.directory} aria-label="Active projects">
          <div className={styles.directoryHead}>
            <div>
              <span className={styles.eyebrow}>Delivery directory</span>
              <h2>
                Active projects{" "}
                <span>{readOnly ? projects.length : pagination.total}</span>
              </h2>
            </div>
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Refresh active project information"
              disabled={readOnly || listLoading || detailLoading}
              onClick={() => setRefreshKey((value) => value + 1)}
            >
              <RefreshCw size={16} />
            </button>
          </div>
          <label className={styles.search}>
            <Search size={16} />
            <input
              type="search"
              placeholder="Find a project by name"
              aria-label="Search active projects by name"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              maxLength={120}
            />
          </label>
          <p className={styles.directoryHint}>
            All active projects, including those outside your team.
          </p>
          {listError ? (
            <div className={styles.error} role="alert">
              <AlertCircle size={16} />
              {listError}
            </div>
          ) : null}
          {listLoading ? (
            <p className={styles.loading} role="status">
              <Loader2 size={17} className={styles.spin} /> Loading active
              projects…
            </p>
          ) : null}
          <div className={styles.projectList}>
            {displayedProjects.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={selectedId === item.id}
                disabled={listLoading}
                className={`${styles.projectCard} ${selectedId === item.id ? styles.selected : ""}`}
                onClick={() => selectProject(item.id)}
              >
                <div>
                  <span
                    className={
                      item.isTeamMember ? styles.member : styles.readLabel
                    }
                  >
                    {item.isTeamMember ? "Your project team" : "View only"}
                  </span>
                  <ChevronRight size={15} />
                </div>
                <strong>{item.name}</strong>
                    <span className={styles.client}>
                  {item.clientName || "Client not recorded"}
                </span>
                {visibility.tracker ? (
                  <div className={styles.cardBalances}>
                    <span
                      className={`${styles.financialBalance} ${styles[financialTone(item.financials?.remainingHours, item.financials?.budgetHours)]}`}
                      data-financial-tone={financialTone(item.financials?.remainingHours, item.financials?.budgetHours)}
                    >
                      <Clock3 size={12} />
                      {formatOverviewHours(
                        item.financials?.remainingHours,
                      )}{" "}
                      left
                    </span>
                    <span
                      className={`${styles.financialBalance} ${styles[financialTone(item.financials?.remainingBudget, item.financials?.budget)]}`}
                      data-financial-tone={financialTone(item.financials?.remainingBudget, item.financials?.budget)}
                    >
                      {formatOverviewBudget(item.financials?.remainingBudget)}{" "}
                      left
                    </span>
                  </div>
                ) : null}
                {visibility.qa ? (
                  <span className={styles.cardQA}>
                    QA ·{" "}
                    {item.qa?.state === "configured"
                      ? `${item.qa.completionPercent ?? "—"}% accepted`
                      : item.qa?.state === "not_configured"
                        ? "Not configured"
                        : "Unavailable"}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          {!listLoading && !listError && !displayedProjects.length ? (
            <Empty>
              {query
                ? "No active projects match this name."
                : "No active projects are available."}
            </Empty>
          ) : null}
          {!readOnly ? (
            <div className={styles.pagination}>
              <button
                type="button"
                aria-label="Previous project page"
                disabled={offset === 0 || listLoading}
                onClick={() =>
                  setOffset((value) => Math.max(0, value - PAGE_SIZE))
                }
              >
                <ArrowLeft size={14} /> Previous
              </button>
              <span>Page {Math.floor(offset / PAGE_SIZE) + 1}</span>
              <button
                type="button"
                aria-label="Next project page"
                disabled={!pagination.hasMore || listLoading}
                onClick={() => setOffset((value) => value + PAGE_SIZE)}
              >
                Next <ArrowRight size={14} />
              </button>
            </div>
          ) : null}
        </aside>
        <section
          className={styles.detail}
          aria-label="Selected project information"
          aria-busy={detailLoading}
        >
          {detailError ? (
            <div className={styles.error} role="alert">
              <AlertCircle size={16} />
              {detailError}
            </div>
          ) : null}
          {detailLoading ? (
            <p className={styles.loading} role="status">
              <Loader2 size={17} className={styles.spin} /> Refreshing project
              information…
            </p>
          ) : null}
          {project && project.id === selectedId ? (
            <>
              <header className={styles.detailHeader}>
                <div>
                  <span className={styles.eyebrow}>
                    {project.clientName || "Ecology Consulting project"}
                  </span>
                  <h2>{project.name}</h2>
                  <div className={styles.detailBadges}>
                    <Badge value={project.status || "active"} />
                    <span className={styles.viewOnly}>
                      <LockKeyhole size={12} /> Read-only overview
                    </span>
                    {project.isTeamMember ? (
                      <span className={styles.member}>
                        <CheckCircle2 size={12} /> You’re on this team
                      </span>
                    ) : null}
                  </div>
                </div>
              </header>
              <nav
                className={styles.tabs}
                role="tablist"
                aria-label="Project summary sections"
              >
                {visibleTabs.map(({ id, label: tabLabel, Icon }) => (
                  <button
                    key={id}
                    id={`project-tab-${id}`}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === id}
                    aria-controls="project-summary-panel"
                    className={activeTab === id ? styles.activeTab : ""}
                    onClick={() => setTab(id)}
                  >
                    <Icon size={15} />
                    {tabLabel}
                    {id === "team" && project.teamCount != null ? (
                      <span>{project.teamCount}</span>
                    ) : null}
                  </button>
                ))}
              </nav>
              <div
                className={styles.panel}
                id="project-summary-panel"
                role="tabpanel"
                aria-labelledby={`project-tab-${activeTab}`}
              >
                {activeTab === "overview" ? (
                  <ProjectBrief project={project} visibility={visibility} />
                ) : activeTab === "team" ? (
                  <ProjectTeam project={project} />
                ) : activeTab === "activities" ? (
                  <ProjectActivities
                    project={project}
                    readOnly={readOnly}
                    visibility={visibility}
                    returnHref={returnHref}
                  />
                ) : activeTab === "schedule" ? (
                  <ProjectSchedule project={project} />
                ) : (
                  <ProjectQA project={project} readOnly={readOnly} returnHref={returnHref} />
                )}
              </div>
              <footer className={styles.detailFooter}>
                <RefreshCw size={12} />
                <span>
                  {readOnly
                    ? "Illustrative records only"
                    : updatedAt
                      ? `Refreshed ${new Date(updatedAt).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })} · updates on return and while visible`
                      : "Refresh for the latest project information"}
                </span>
              </footer>
            </>
          ) : !detailLoading && !detailError ? (
            <Empty>
              Select an active project to see its brief, team, work plan,
              schedule and QA position.
            </Empty>
          ) : null}
        </section>
      </div>
    </main>
  );
}
