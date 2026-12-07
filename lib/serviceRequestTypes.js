// Canonical client-side fields used by Service Requests and its blank paper copies.
// Keep these shared so printed requests follow the actual workflow, not the legacy WHS schemas.
import { CalendarDays, Globe, GraduationCap, LifeBuoy, ListTodo, Package } from "lucide-react";

export const SERVICE_REQUEST_TYPES = {
  leave: {
    label: "Leave request",
    Icon: CalendarDays,
    hint: "Provide the dates and handover detail so your manager can assess the request quickly.",
    fields: [
      {
        id: "leave_type",
        label: "Leave type",
        type: "select",
        required: true,
        options: [
          "Annual leave",
          "Personal / carer’s leave",
          "Long service leave",
          "Other",
        ],
      },
      {
        id: "start_date",
        label: "First day of leave",
        type: "date",
        required: true,
      },
      {
        id: "end_date",
        label: "Last day of leave",
        type: "date",
        required: true,
      },
      {
        id: "total_days",
        label: "Working days requested",
        type: "number",
        step: "0.5",
      },
      {
        id: "handover",
        label: "Handover or project coverage",
        type: "textarea",
        full: true,
        placeholder:
          "List affected work, deadlines and any handover arrangements.",
      },
    ],
  },
  training: {
    label: "Training request",
    Icon: GraduationCap,
    hint: "Describe the proposed learning activity, timing, cost and expected benefit to Ecology Consulting.",
    fields: [
      { id: "course", label: "Course or accreditation", required: true },
      { id: "provider", label: "Provider" },
      { id: "preferred_date", label: "Preferred date", type: "date" },
      {
        id: "estimated_cost",
        label: "Estimated cost (AUD)",
        type: "number",
        step: "0.01",
      },
      { id: "project_or_client", label: "Related project or client" },
      {
        id: "business_benefit",
        label: "Business benefit and application",
        type: "textarea",
        full: true,
        required: true,
        placeholder:
          "Explain how the training supports your role, a competency requirement or current work.",
      },
    ],
  },
  task: {
    label: "Task request",
    Icon: ListTodo,
    hint: "Describe the task, project connection, priority and delivery date. Task requests are not assigned until approved.",
    fields: [
      { id: "project_related", label: "Is this project related?", type: "select", required: true, options: ["Yes", "No"] },
      { id: "project", label: "Project" },
      { id: "category", label: "Task category", required: true },
      { id: "estimated_hours", label: "Estimated hours", type: "number", step: "0.25", required: true },
      { id: "due_date", label: "Required completion date", type: "date" },
      { id: "priority", label: "Priority", type: "select", required: true, options: ["Low", "Normal", "High", "Urgent"] },
      { id: "preferred_assignee", label: "Preferred assignee (optional)" },
      { id: "task_details", label: "Task details, deliverable and dependencies", type: "textarea", full: true, required: true, placeholder: "Describe the task, expected output, relevant files and any dependencies." },
    ],
  },
  other: {
    label: "Other request",
    Icon: LifeBuoy,
    hint: "Use this for a support request that does not fit the leave, training, equipment or task categories.",
    fields: [
      { id: "priority", label: "Priority", type: "select", required: true, options: ["Low", "Normal", "High", "Urgent"] },
      { id: "required_by", label: "Required by", type: "date" },
      { id: "request_details", label: "Request details", type: "textarea", full: true, required: true, placeholder: "Explain what support is needed and any relevant context." },
    ],
  },
  remote_issue: {
    label: "Remote / delivery issue",
    Icon: Globe,
    hint: "Raise a remote-work or international-delivery matter — a client coordination question, a handover, or an issue needing admin follow-up.",
    fields: [
      { id: "issue_type", label: "Type", type: "select", required: true, options: ["Client coordination", "Handover", "Delivery issue", "Time-zone / availability", "Other"] },
      { id: "project", label: "Project or client (if applicable)" },
      { id: "priority", label: "Priority", type: "select", required: true, options: ["Low", "Normal", "High", "Urgent"] },
      { id: "issue_details", label: "Details", type: "textarea", full: true, required: true, placeholder: "Describe the coordination need, handover or issue and any admin follow-up required." },
    ],
  },
  equipment: {
    label: "Equipment request",
    Icon: Package,
    hint: "Include the specific item, use case and timing needed for a safe and effective review.",
    fields: [
      { id: "item", label: "Equipment required", required: true },
      {
        id: "project_or_use",
        label: "Project or intended use",
        required: true,
      },
      {
        id: "priority",
        label: "Priority",
        type: "select",
        required: true,
        options: ["Routine", "Required soon", "Urgent safety or delivery need"],
      },
      { id: "required_by", label: "Required by", type: "date" },
      {
        id: "estimated_cost",
        label: "Estimated cost (AUD)",
        type: "number",
        step: "0.01",
      },
      {
        id: "specification",
        label: "Specification, delivery details or alternatives",
        type: "textarea",
        full: true,
        placeholder:
          "Include model, sizing, supplier link, location or other useful review information.",
      },
    ],
  },
};
