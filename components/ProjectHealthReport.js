"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, BarChart3, CheckCircle2, ChevronRight, ListFilter, Loader2, WalletCards } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import { PROJECT_SOURCES_CHANGED } from "../lib/projectSourceSignals";
import ProjectTrackerExport from "./ProjectTrackerExport";
import { PortfolioActivityList, usePortfolioWork } from "./ProjectTrackerMiniOverview";
import styles from "./ProjectHealthReport.module.css";

// Keep these presentation rules aligned with ProjectTrackerExport; the report
// must remain usable independently of the optional export-button component.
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
function displayHours(value) { return value == null ? "—" : `${new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1 }).format(value)} h`; }
function budgetBurn(project) { const budget = financialNumber(project.financials?.overallBudget); const spend = financialSpend(project.financials); return budget != null && budget > 0 && spend != null ? spend / budget * 100 : null; }
function compareDescending(left, right) { return left == null ? right == null ? 0 : 1 : right == null ? -1 : right - left; }
function completeAverage(values) { return !values.length || values.some((value) => value == null) ? null : values.reduce((sum, value) => sum + value, 0) / values.length; }

export default function ProjectHealthReport({ view = "health", onManageProject, onOpenProjectTracker }) {
  const portfolio = view === "portfolio";
  const { session } = useAuth();
  const [projects, setProjects] = useState([]);
  const [financialReady, setFinancialReady] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ client: "", health: "", sort: "risk_first" });
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastLoaded, setLastLoaded] = useState("");
  const actorScope = `${session?.user?.id || ""}:${portfolio}`;
  const [dataScope, setDataScope] = useState(actorScope);
  const lastRefresh = useRef(0);
  const headers = useCallback(() => ({ Authorization: `Bearer ${session?.access_token || ""}` }), [session?.access_token]);
  const work = usePortfolioWork(session, portfolio, refreshKey);
  const refresh = useCallback(() => setRefreshKey((value) => value + 1), []);
  const workByProject = useMemo(() => new Map(work.projects.map((project) => [project.id, project.activities])), [work.projects]);

  useEffect(() => {
    if (!session?.access_token) { setProjects([]); setLastLoaded(""); setFinancialReady(false); setLoading(false); return; }
    const controller = new AbortController();
    let active = true;
    if (dataScope !== actorScope) { setProjects([]); setLastLoaded(""); setFinancialReady(false); }
    setDataScope(actorScope);
    setLoading(true);
    setError("");
    (async () => {
      try {
        const endpoint = portfolio ? "/api/admin/project-tracker?view=portfolio" : "/api/admin/project-tracker";
        const response = await fetch(endpoint, { headers: headers(), cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (active && [401, 403].includes(response.status)) { setProjects([]); setFinancialReady(false); setLastLoaded(""); }
        if (!response.ok) throw new Error(body.error || "Could not load project data.");
        if (!Array.isArray(body.projects)) throw new Error("Project financial data could not be verified.");
        if (active) { setProjects(body.projects); setFinancialReady(Boolean(body.financialReady)); setLastLoaded(new Date().toISOString()); }
      } catch (loadError) {
        if (active) setError(loadError.message || "Could not load project data.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; controller.abort(); };
  }, [headers, session?.access_token, actorScope, portfolio, refreshKey]);

  useEffect(() => {
    if (!session?.access_token) return;
    const boundedRefresh = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastRefresh.current < 750) return;
      lastRefresh.current = Date.now();
      refresh();
    };
    const storage = event => { if (event.key === PROJECT_SOURCES_CHANGED) boundedRefresh(); };
    const events = [PROJECT_SOURCES_CHANGED, "project-activities-updated", "project-schedule-updated", "ec:project-tracker-updated", "ec:portal-data-changed", "focus"];
    events.forEach(event => window.addEventListener(event, boundedRefresh));
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", boundedRefresh);
    const timer = setInterval(boundedRefresh, 60000);
    return () => {
      clearInterval(timer);
      events.forEach(event => window.removeEventListener(event, boundedRefresh));
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", boundedRefresh);
    };
  }, [session?.user?.id, Boolean(session?.access_token), refresh]);

  const clients = useMemo(() => [...new Set(projects.map((project) => project.clientName).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [projects]);
  const rows = useMemo(() => projects.filter((project) => (!filters.client || project.clientName === filters.client) && (!filters.health || project.health === filters.health)).sort((left, right) => {
    if (filters.sort === "client") return `${left.clientName} ${left.name}`.localeCompare(`${right.clientName} ${right.name}`);
    if (filters.sort === "completion_desc") return right.taskCompletion - left.taskCompletion;
    if (filters.sort === "completion_asc") return left.taskCompletion - right.taskCompletion;
    if (filters.sort === "spend_desc") return compareDescending(financialSpend(left.financials), financialSpend(right.financials));
    if (filters.sort === "profit_desc") return compareDescending(financialNumber(left.financials?.estimatedProfit), financialNumber(right.financials?.estimatedProfit));
    const rank = { "At Risk": 0, Watch: 1, "On Track": 2 }; return (rank[left.health] ?? 9) - (rank[right.health] ?? 9) || left.name.localeCompare(right.name);
  }), [filters, projects]);
  const summary = useMemo(() => ({
    active: projects.length,
    atRisk: projects.filter((project) => project.health === "At Risk").length,
    onTrack: projects.filter((project) => project.health === "On Track").length,
    watch: projects.filter((project) => project.health === "Watch").length,
    averageProfit: completeAverage(projects.map((project) => financialNumber(project.financials?.estimatedProfit))),
    availableHours: projects.some((project) => financialNumber(project.financials?.remainingHours) == null) ? null : projects.reduce((sum, project) => sum + financialNumber(project.financials?.remainingHours), 0),
    averageUtilisation: completeAverage(projects.map((project) => financialNumber(project.financials?.utilisationPercent))),
    budgetBurn: completeAverage(projects.map(budgetBurn)),
    averageDeliveryDays: (() => { const values = projects.map((project) => project.activitySummary?.averageDeliveryDays).filter((value) => Number.isFinite(value)); return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; })(),
    followUps: projects.reduce((sum, project) => sum + Number(project.activitySummary?.paused || 0) + Number(project.activitySummary?.overdue || 0) + Number(project.activitySummary?.atRiskAllocations || 0), 0),
  }), [projects]);
  const attention = useMemo(() => ({ overHours: projects.filter((project) => (project.financials?.remainingHours ?? 0) < 0).length, threshold: projects.reduce((sum, project) => sum + Number(project.activitySummary?.watchAllocations || 0), 0), paused: projects.reduce((sum, project) => sum + Number(project.activitySummary?.paused || 0), 0) }), [projects]);

  const reportClass = `phr ${styles.root}`;
  if (!session?.access_token) return <section className={reportClass}><p className="phr-empty">Sign in to view project data.</p></section>;
  if (dataScope !== actorScope || loading && !projects.length) return <section className={reportClass}><div className="phr-loading" role="status"><Loader2 className="spin" size={18} /> Calculating active project health…</div></section>;
  if (error && (!portfolio || !projects.length)) return <section className={reportClass}><p className="phr-error" role="alert"><AlertCircle size={15} /> {error}</p><button type="button" className="phr-refresh" onClick={refresh}>Retry portfolio refresh</button>{portfolio && work.error ? <p className="phr-notice" role="alert">Project activities are unavailable. {work.error}</p> : null}</section>;
  return (
    <section className={reportClass} aria-label={portfolio ? "Portfolio Tracker Overview" : "Project Health Report"}>
      <header className="phr-hero">
        <div>
          <span className="phr-hero-kicker"><BarChart3 size={16} /> Portfolio control · project tracker snapshot</span>
          <h1>{portfolio ? "Portfolio tracker overview" : "Project Health Report"}</h1>
          <p>{portfolio ? "Review active projects, quoted spend, remaining budgets and hours. Open a project to review its tracker or update its setup." : "Screen the delivery, financial and resource condition of every active Project Tracker. Budget remaining uses charge-out rates; estimated profit is the approved budget less recorded internal labour and mileage costs."}</p>
        </div>
        <ProjectTrackerExport scope="portfolio" portfolioView={portfolio} />
      </header>
      <p className="phr-freshness" role="status">{loading ? "Refreshing project financials…" : lastLoaded ? `Financials loaded ${new Date(lastLoaded).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })}${error ? " · previous figures retained, not current" : ""}` : "Financial snapshot timestamp unavailable"}{portfolio ? ` · ${work.loading ? "Refreshing activities…" : work.error ? "Activities unavailable" : work.lastLoaded ? `Activities loaded ${new Date(work.lastLoaded).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })}` : "Activity snapshot timestamp unavailable"}` : <button type="button" className="phr-refresh" onClick={refresh} disabled={loading}>Refresh report</button>}</p>
      {error ? <p className="phr-error" role="alert"><AlertCircle size={15} /> Financial refresh failed. {error} Previous figures are retained; refresh before relying on balances.</p> : null}
      <div className="phr-notes" aria-label="Financial scope and data quality notes">
        {!financialReady ? <div className="phr-notice" role="note"><AlertCircle size={16} /> Financial tracker fields are awaiting the approved additive tracker migration. Project delivery health remains available from current activity records.</div> : null}
        <p role="note" className="phr-scope-note">{financialScopeNote}</p>
        {projects.flatMap((project) => financialNotes(project).map((note, index) => <p key={`${project.id}-${index}`} role="note" className="phr-notice"><AlertCircle size={16} /> {note}</p>))}
      </div>
      <div className="phr-summary extended">
        <SumCard label="Active projects" value={summary.active} icon={<WalletCards size={18} />} />
        <SumCard label="At risk" value={summary.atRisk} tone="risk" icon={<AlertTriangle size={18} />} />
        <SumCard label="On track" value={summary.onTrack} tone="good" icon={<CheckCircle2 size={18} />} />
        <SumCard label="Average est. profit" value={money(summary.averageProfit)} icon={<WalletCards size={18} />} />
        <SumCard label="Average utilisation" value={summary.averageUtilisation == null ? "Unavailable" : `${Math.round(summary.averageUtilisation)}%`} tone={summary.averageUtilisation == null ? "" : summary.averageUtilisation >= 90 ? "risk" : summary.averageUtilisation >= 80 ? "gold" : "good"} icon={<BarChart3 size={18} />} />
        <SumCard label="Average delivery" value={summary.averageDeliveryDays == null ? "—" : `${Math.round(summary.averageDeliveryDays)} days`} icon={<CheckCircle2 size={18} />} />
        <SumCard label="Available hours" value={displayHours(summary.availableHours)} tone={summary.availableHours < 0 ? "risk" : ""} icon={<BarChart3 size={18} />} />
        <SumCard label="Follow-ups required" value={summary.followUps} tone={summary.followUps ? "gold" : "good"} icon={<AlertCircle size={18} />} />
      </div>
      {portfolio ? <>
        <section className="phr-controls" aria-label="Portfolio tracker filters">
          <div className="phr-controls-title"><ListFilter size={15} /><span>Filter active projects</span><b>{rows.length} of {projects.length}</b></div>
          <div className="phr-controls-fields">
            <label>Client<select value={filters.client} onChange={(event) => setFilters({ ...filters, client: event.target.value })}><option value="">All clients</option>{clients.map((client) => <option key={client} value={client}>{client}</option>)}</select></label>
            <label>Health<select value={filters.health} onChange={(event) => setFilters({ ...filters, health: event.target.value })}><option value="">All health states</option><option value="On Track">On track</option><option value="Watch">Watch</option><option value="At Risk">At risk</option></select></label>
            <label>Sort by<select value={filters.sort} onChange={(event) => setFilters({ ...filters, sort: event.target.value })}><option value="risk_first">Risk first</option><option value="completion_desc">Completion · high to low</option><option value="completion_asc">Completion · low to high</option><option value="spend_desc">Charge-out spend · high to low</option><option value="profit_desc">Estimated profit · high to low</option><option value="client">Client / project · A–Z</option></select></label>
            <button type="button" className="phr-clear-controls" onClick={() => setFilters({ client: "", health: "", sort: "risk_first" })}>Clear</button>
          </div>
        </section>
        <div className="phr-grid phr-grid--portfolio">
          <section className="phr-table-card">
            <div className="phr-table-title"><div><span className="phr-kicker">Active project health</span><h2>Portfolio tracker overview</h2></div><span>{financialReady ? "Financials active" : "Delivery health active"}</span></div>
            <p className="phr-work-note">Current work includes active, paused, information-required and QA-review activities. Next shows the first two not-commenced activities in work-plan order, not a forecast; ties use creation time and ID, and unordered activities come last.</p>
            <button type="button" className="phr-refresh" onClick={refresh} disabled={loading || work.loading}>Refresh portfolio</button>
            {work.error ? <p className="phr-notice" role="alert">Project activities are unavailable. {work.error} <button type="button" className="phr-refresh" onClick={refresh}>Try again</button></p> : null}
            {rows.length ? <>
              <p className="phr-scroll-hint">Scroll horizontally to see all columns when needed.</p>
              <div className="phr-table-wrap" role="region" aria-label="Portfolio tracker table; scroll horizontally if needed" tabIndex={0}>
                <table className="phr-table" role="table">
                  <caption>Active project portfolio health</caption>
                  <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Client</th><th scope="col" role="columnheader">Project</th><th scope="col" role="columnheader">Current work</th><th scope="col" role="columnheader">Next two activities</th><th scope="col" role="columnheader">Completion</th><th scope="col" role="columnheader">Quote spend</th><th scope="col" role="columnheader">Remaining budget</th><th scope="col" role="columnheader">Est. profitability</th><th scope="col" role="columnheader">Remaining hours</th><th scope="col" role="columnheader">Health</th><th scope="col" role="columnheader">Actions</th></tr></thead>
                  <tbody role="rowgroup">{rows.map((project) => {
                    const budgetRemaining = financialRemaining(project.financials);
                    const profitability = project.financials?.estimatedProfit;
                    return <tr key={project.id} role="row">
                      <td role="cell" data-label="Client">{project.clientName}</td>
                      <td role="cell" data-label="Project" className="phr-proj"><strong>{project.name}</strong><small>{project.teamCount} allocated staff · {project.trackerVisible ? "Tracker visible" : "Tracker not enabled"}</small></td>
                      <td role="cell" data-label="Current work"><PortfolioActivityList activities={workByProject.get(project.id)} kind="current" loading={work.loading} error={work.error} /></td>
                      <td role="cell" data-label="Next two activities"><PortfolioActivityList activities={workByProject.get(project.id)} kind="next" loading={work.loading} error={work.error} /></td>
                      <td role="cell" data-label="Completion"><div className="phr-bar"><div className="phr-bar-fill" style={{ width: `${project.taskCompletion}%`, background: project.health === "At Risk" ? "#dc776f" : project.health === "Watch" ? "#d5a939" : "#78bd74" }} /></div><span className="phr-pct">{project.taskCompletion}%</span></td>
                      <td role="cell" data-label="Quote spend">{money(financialSpend(project.financials))}</td>
                      <td role="cell" data-label="Remaining budget" className={budgetRemaining != null && budgetRemaining < 0 ? "phr-negative" : ""}>{money(budgetRemaining)}</td>
                      <td role="cell" data-label="Est. profitability" className={profitability != null && profitability < 0 ? "phr-negative" : ""}>{money(profitability)}</td>
                      <td role="cell" data-label="Remaining hours" className={(project.financials?.remainingHours ?? 0) < 0 ? "phr-negative" : ""}>{displayHours(project.financials?.remainingHours)}</td>
                      <td role="cell" data-label="Health"><HealthBadge health={project.health} /></td>
                      <td role="cell" data-label="Actions"><div className="phr-actions"><button type="button" onClick={() => onOpenProjectTracker?.(project.id)}>Review tracker <ChevronRight size={13} /></button><button type="button" onClick={() => onManageProject?.(project.id)}>Edit project</button></div></td>
                    </tr>;
                  })}</tbody>
                </table>
              </div>
            </> : <p className="phr-empty">No active projects match the selected filters.</p>}
          </section>
        </div>
      </> : <div className="phr-grid phr-grid--health">
        <aside className="phr-side">
          <section><span className="phr-kicker">Needs attention</span><h2>Portfolio actions</h2><Attention label={`${attention.overHours} project${attention.overHours === 1 ? " has" : "s have"} exceeded planned hours`} tone="risk" /><Attention label={`${attention.threshold} allocation${attention.threshold === 1 ? " is" : "s are"} approaching threshold`} tone="gold" /><Attention label={`${attention.paused} delivery entr${attention.paused === 1 ? "y is" : "ies are"} paused, overdue or awaiting information`} tone="good" /></section>
          <section><span className="phr-kicker">Health drivers</span><h2>Portfolio pressure</h2><Driver label="Budget burn" value={summary.budgetBurn} tone="gold" /><Driver label="Task progress" value={average(projects.map((project) => project.taskCompletion))} tone="good" /><Driver label="On-track projects" value={projects.length ? Math.round((summary.onTrack / projects.length) * 100) : 0} tone="moss" /></section>
        </aside>
      </div>}
    </section>
  );
}
function SumCard({ label, value, tone = "", icon }) { return <div className={`phr-sum-card ${tone}`}><span className="phr-sum-icon">{icon}</span><div><div className="phr-sum-label">{label}</div><div className="phr-sum-value">{value}</div></div></div>; }
function HealthBadge({ health }) { const risk = health === "At Risk"; return <span className={`phr-health ${risk ? "risk" : health === "Watch" ? "watch" : "ok"}`}>{risk ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}{health}</span>; }
function Attention({ label, tone }) { return <div className={`phr-attention ${tone}`}><span>{tone === "risk" ? <AlertTriangle size={14} /> : tone === "gold" ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}</span><p>{label}</p></div>; }
function Driver({ label, value, tone }) { return <div className={`phr-driver ${tone}`}><div><span>{label}</span><b>{value == null ? "Unavailable" : `${Math.round(value)}%`}</b></div>{value == null ? null : <i><strong style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></i>}</div>; }
function average(values) { return values.length ? values.reduce((sum, value) => sum + Number(value || 0), 0) / values.length : 0; }
