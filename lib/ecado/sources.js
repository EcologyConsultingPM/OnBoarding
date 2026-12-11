/**
 * Ecado data-source contract.
 *
 * This module is intentionally data-only. The collector uses these mappings to
 * read approved business tables and normalise their columns for the rule engine.
 * Keep disabled feeds explicit: an absent feed is reported as a data gap rather
 * than being mistaken for a clean register.
 */

const source = (table, fields, options = {}) => ({
  table,
  fields,
  enabled: options.enabled !== false,
  updatedAtColumn: options.updatedAtColumn || "updated_at",
  requiredFor: options.requiredFor || [],
  ...(options.filter ? { filter: options.filter } : {}),
  ...(options.derived ? { derived: true } : {}),
});

export const SOURCES = {
  projects: source("projects", {
    id: "id", name: "name", status: "status", manager: "project_lead_user_id",
    client: "client_name", startDate: "start_date", endDate: "end_date",
    budgetHours: "budget_hours", budgetDollars: "budget_dollars",
    deletedAt: "deleted_at",
  }, { requiredFor: ["project health", "delivery oversight"] }),
  activities: source("project_activities", {
    id: "id", projectId: "project_id", name: "title", status: "status",
    // Work Activities are the authoritative delivery plan. The earlier mapping
    // referenced retired `assigned_to`, `survey_window_end` and `actual_date`
    // columns, which made the entire feed fail rather than return live work.
    // A planned due date is the actual delivery deadline where no separate
    // survey-window field exists; `completed_at` prevents completed rows from
    // being flagged as outstanding.
    dueDate: "due_date", assignedTo: "staff_user_id", surveyWindowEnd: "due_date",
    actualDate: "completed_at", startDate: "start_date", progressPercent: "progress_percent", detail: "detail",
  }, { requiredFor: ["activity deadlines", "survey windows"] }),
  incidents: source("incident_reports", {
    id: "id", ref: "safework_reference", status: "status", notifiable: "notifiable",
    occurredAt: "incident_date", investigationDueDate: "investigation_due_date",
  }, { requiredFor: ["WHS incident escalation"] }),
  serviceRequests: source("service_requests", {
    id: "id", type: "request_type", status: "status", owner: "assigned_to",
    raisedAt: "created_at", dueDate: "due_date",
    decisionStatus: "decision_status", details: "details", staffEmail: "created_by", projectId: "project_id", name: "title",
  }, { requiredFor: ["internal service-request oversight"] }),
  regulatoryChanges: source("regulatory_updates", {
    id: "id", instrument: "title", status: "status", detectedAt: "detected_at",
  }, { filter: { status: "new" }, requiredFor: ["regulatory review"] }),
  deliverables: source("project_deliverables", {
    id: "id", projectId: "project_id", name: "title", status: "status",
    // Deliverables do not yet have an assignee or a separate completion field.
    // Keep those values explicit as unavailable instead of making the query
    // fail; due-date oversight can still run from the live register.
    dueDate: "due_date", owner: null, percentComplete: null, clientCommitted: null,
  }, { requiredFor: ["deliverable oversight"] }),
  allocations: source("project_allocations", {
    id: "id", projectId: "project_id", staffEmail: "staff_user_id",
    allocatedHours: "allocated_hours", status: "active",
  }, { requiredFor: ["team-allocation reference"] }),
  // A week-by-week workload is calculated from active Work Activities and
  // approved staff capacity profiles. It is not a separate database table:
  // the collector treats this as a read-only, derived feed so Ecado can assess
  // capacity from the same planned dates and hours that power both portals.
  capacity: source("project_activities + staff_capacity_profiles", {
    staffEmail: null, weekStarting: null, allocatedHours: null, capacityHours: null,
  }, { derived: true, requiredFor: ["weekly capacity oversight"] }),
  // Leave and training dates live in service_requests.details. Lifecycle status
  // and the retained decision are separate; archived approved requests remain
  // visible as approved absences, while cancellations never consume capacity.
  leave: source("service_requests", {
    id: "id", staffEmail: "created_by", status: "status", decisionStatus: "decision_status", details: "details", type: "request_type",
  }, { derived: true, requiredFor: ["approved leave and training", "leave and capacity oversight"] }),
  finances: source("project_budget_sources + project_tracker_entries", {
    projectId: null, approvedBudget: null, actualHours: null, chargeOutSpend: null, internalCost: null,
  }, { derived: true, requiredFor: ["approved budgets", "recorded spend and internal cost"] }),
  correctiveActions: source("corrective_actions", {
    id: "id", ref: "reference", status: "status", dueDate: "due_date", owner: "assigned_to",
  }, { enabled: false, requiredFor: ["corrective-action oversight"] }),
  certifications: source("staff_certifications", {
    id: "id", staffEmail: "staff_user_id", competency: "competency", expiryDate: "expiry_date",
  }, { requiredFor: ["competency expiry oversight"] }),
  quotes: source("quote_drafts", {
    id: "id", ref: "quote_number", name: "project_name", status: "status",
    dueDate: "client_required_by", owner: "assigned_to", urgency: "urgency",
    sentAt: "quote_sent_on", quoteSent: "quote_sent", transferredAt: "transferred_at",
  }, { requiredFor: ["quote and client-deadline oversight"] }),
};

export const SAFETY_CRITICAL_FEEDS = ["incidents", "regulatoryChanges"];
