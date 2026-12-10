// Pure request boundary rules. No React, database or historical-record mutation.
const field = (label, type = "text", required = false, options) => ({ label, type, required, options });
const priorities = ["Low", "Normal", "High", "Urgent"];
export const SERVICE_REQUEST_SCHEMA = {
  leave: {
    leave_type: field("Leave type", "select", true, ["Annual leave", "Personal / carer’s leave", "Long service leave", "Other"]),
    start_date: field("First day of leave", "date", true), end_date: field("Last day of leave", "date", true),
    total_days: field("Working days requested", "number"), handover: field("Handover or project coverage"),
  },
  training: {
    course: field("Course or accreditation", "text", true), provider: field("Provider"), preferred_date: field("Preferred date", "date"),
    estimated_cost: field("Estimated cost (AUD)", "number"), project_or_client: field("Related project or client"),
    business_benefit: field("Business benefit and application", "text", true),
  },
  task: {
    project_related: field("Is this project related?", "select", true, ["Yes", "No"]), project: field("Project"),
    category: field("Task category", "text", true), estimated_hours: field("Estimated hours", "number", true),
    due_date: field("Required completion date", "date"), priority: field("Priority", "select", true, priorities),
    preferred_assignee: field("Preferred assignee"), task_details: field("Task details, deliverable and dependencies", "text", true),
  },
  other: {
    priority: field("Priority", "select", true, priorities), required_by: field("Required by", "date"),
    request_details: field("Request details", "text", true),
  },
  remote_issue: {
    issue_type: field("Type", "select", true, ["Client coordination", "Handover", "Delivery issue", "Time-zone / availability", "Other"]),
    project: field("Project or client"), priority: field("Priority", "select", true, priorities), issue_details: field("Details", "text", true),
  },
  equipment: {
    item: field("Equipment required", "text", true), project_or_use: field("Project or intended use", "text", true),
    priority: field("Priority", "select", true, ["Routine", "Required soon", "Urgent safety or delivery need"]),
    required_by: field("Required by", "date"), estimated_cost: field("Estimated cost (AUD)", "number"),
    specification: field("Specification, delivery details or alternatives"),
  },
};

export function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
const empty = (value) => value == null || (typeof value === "string" && !value.trim());
export function isNonNegativeNumber(value) {
  return !empty(value) && ["string", "number"].includes(typeof value) && Number.isFinite(Number(value)) && Number(value) >= 0;
}
export function serviceRequestPriority(value = "normal") {
  const clean = String(value).trim().toLowerCase();
  const equipment = { routine: "normal", "required soon": "high", "urgent safety or delivery need": "urgent" };
  return Object.hasOwn(equipment, clean) ? equipment[clean] : ["low", "normal", "high", "urgent"].includes(clean) ? clean : null;
}

// Return the first field-specific error. Preserve original entered labels/data.
export function validateServiceRequestDetails(requestType, details) {
  if (!Object.hasOwn(SERVICE_REQUEST_SCHEMA, requestType)) return "Choose a valid request type.";
  if (!details || typeof details !== "object" || Array.isArray(details)) return "Provide the request details as an object.";
  const schema = { ...SERVICE_REQUEST_SCHEMA[requestType], reason: field("Reason") };
  for (const [key, rule] of Object.entries(schema)) {
    const value = details[key];
    if (empty(value)) {
      if (rule.required) return `Add ${rule.label.toLowerCase()} before submitting.`;
      continue;
    }
    if (rule.type === "number") {
      if (!isNonNegativeNumber(value)) return `${rule.label} must be a finite, non-negative number.`;
    } else if (typeof value !== "string") return `${rule.label} must be text.`;
    else if (rule.type === "select" && !rule.options.includes(value)) return `Choose a valid ${rule.label.toLowerCase()}.`;
    else if (rule.type === "date" && !isCalendarDate(value)) return `${rule.label} must be a real calendar date (YYYY-MM-DD).`;
    else if (value.length > 12000) return `${rule.label} must be 12,000 characters or fewer.`;
  }
  if (Object.keys(details).length > 30) return "Provide no more than 30 request detail fields.";
  for (const [key, value] of Object.entries(details)) {
    if (!Object.hasOwn(schema, key) && value != null && (typeof value !== "string" || value.length > 12000)) return "Additional request details must be text of 12,000 characters or fewer.";
  }
  if (requestType === "leave" && details.end_date < details.start_date) return "Last day of leave must be on or after the first day of leave.";
  return null;
}

export function validateServiceRequestSubmission(body) {
  const error = validateServiceRequestDetails(body.request_type, body.details);
  if (error) return error;
  for (const priority of [body.priority, body.details.priority]) {
    if (!empty(priority) && (typeof priority !== "string" || !serviceRequestPriority(priority))) return "Choose a valid priority.";
  }
  for (const dueDate of [body.dueDate, body.details.due_date, body.details.required_by]) {
    if (!empty(dueDate) && !isCalendarDate(dueDate)) return "Required completion date must be a real calendar date (YYYY-MM-DD).";
  }
  for (const estimatedHours of [body.estimatedHours, body.details.estimated_hours]) {
    if (!empty(estimatedHours) && !isNonNegativeNumber(estimatedHours)) return "Estimated hours must be a finite, non-negative number.";
  }
  return null;
}
