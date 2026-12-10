import ProjectQADashboard from "../../components/ProjectQADashboard";
import catalogue from "../../lib/qa/catalogue.json";
export const metadata = {
  title: "Internal QA design preview",
  description: "Illustrative, read-only preview of the Ecology Consulting project QA workspace. No authenticated identity or live project changes.",
  robots: {
    index: false,
    follow: false
  }
};

// Preview IDs deliberately do not represent real project/user UUIDs. This route
// never creates an actor, invokes the live API, or supplies mutation capabilities.
const staff = [{
  id: "illustrative-manager",
  name: "Alex Morgan",
  role: "Project Manager"
}, {
  id: "illustrative-senior",
  name: "Jordan Lee",
  role: "Overseeing Senior Ecologist"
}, {
  id: "illustrative-approver",
  name: "Casey Taylor",
  role: "Delegated Technical Authority"
}, {
  id: "illustrative-ecologist",
  name: "Sam Nguyen",
  role: "Project Ecologist"
}];
const evidence = (id, title, documentVersion = "2.0") => ({
  id,
  title,
  documentVersion,
  type: "Illustrative controlled document",
  classification: "internal",
  authorId: "illustrative-manager",
  addedAt: "2026-12-08T03:15:00.000Z"
});
const tasks = Object.fromEntries(catalogue.stages.flatMap(stage => stage.sections.flatMap(section => section.tasks.map((definition, index) => {
  const established = ["00", "01"].includes(stage.id);
  const planningAccepted = stage.id === "02" && ["02.1", "02.2", "02.3", "02.4", "02.5"].includes(section.id);
  const planning = stage.id === "02";
  const status = established || planningAccepted ? "closed" : planning ? ["in_progress", "submitted", "awaiting_approval", "assigned", "amendments_required", "not_started"][index % 6] : "not_started";
  const allocated = established || planning;
  return [definition.id, {
    id: definition.id,
    status,
    version: allocated ? 2 : 1,
    ownerId: allocated ? "illustrative-manager" : null,
    reviewerId: allocated ? "illustrative-senior" : null,
    approverId: allocated && (status === "awaiting_approval" || index % 4 === 0) ? "illustrative-approver" : null,
    dueDate: planning ? index % 6 === 0 ? "2026-12-09" : `2026-12-${String(11 + index % 9).padStart(2, "0")}` : null,
    completedAt: ["closed", "submitted", "awaiting_approval"].includes(status) ? "2026-12-08T04:00:00.000Z" : null,
    reviewedAt: ["closed", "awaiting_approval"].includes(status) ? "2026-12-09T00:20:00.000Z" : null,
    approvedAt: status === "closed" && index % 4 === 0 ? "2026-12-09T02:00:00.000Z" : null,
    closedAt: status === "closed" ? "2026-12-09T02:30:00.000Z" : null,
    evidence: allocated && status !== "not_started" ? [evidence(`${definition.id}:illustrative-e1`, `${section.title} — illustrative evidence reference`)] : [],
    comments: status === "amendments_required" ? [{
      id: `${definition.id}:illustrative-c1`,
      text: "Confirm the current activity-specific methodology and update the controlled briefing record before resubmission.",
      blocking: true,
      actorId: "illustrative-senior",
      at: "2026-12-09T01:10:00.000Z",
      resolvedAt: null,
      verifiedAt: null
    }] : [],
    history: [],
    snapshots: status === "closed" ? [{
      version: 2,
      status: "closed",
      at: "2026-12-09T02:30:00.000Z",
      source: "Illustrative accepted evidence snapshot"
    }] : []
  }];
}))));
const gates = Object.fromEntries(["G0", "G1", "G2", "G3", "G4", "GF"].map((id, index) => [id, {
  id,
  version: index === 0 ? 2 : 1,
  status: index === 0 ? "approved" : "not_started",
  ownerId: "illustrative-manager",
  reviewerId: "illustrative-senior",
  approverId: "illustrative-approver",
  dueDate: ["2026-12-07", "2026-12-15", "2026-12-21", "2027-01-08", "2027-01-15", "2027-01-22"][index],
  completedAt: index === 0 ? "2026-12-07T00:00:00.000Z" : null,
  reviewedAt: index === 0 ? "2026-12-07T01:00:00.000Z" : null,
  approvedAt: index === 0 ? "2026-12-07T02:30:00.000Z" : null,
  ready: false,
  blockers: index === 0 ? [] : id === "G1" ? ["Current methodology acknowledgement outstanding for Sam Nguyen / vegetation survey.", "Equipment readiness confirmation outstanding for the vegetation survey event."] : id === "G2" ? ["G1 fieldwork release is required.", "Field data handover and independent validation remain outstanding."] : id === "G3" ? ["G2 validated data acceptance is required.", "GIS and applicable BAM-C checks have not been accepted."] : id === "G4" ? ["G3 assessment acceptance is required.", "Independent report review and verified comment close-out remain outstanding."] : ["Prior applicable gates must be approved.", "Final verification and assessor certification remain outstanding."],
  evidence: index === 0 ? [evidence("G0:illustrative-e1", "Illustrative commencement reconciliation package", "1.0")] : [],
  comments: [],
  releases: [],
  snapshots: []
}]));
const workspace = {
  projectId: "illustrative-project-only",
  projectType: "BDAR",
  templateVersion: "EC-QA-2026-12-10.1",
  version: 12,
  previewStageId: "02",
  governance: {
    projectManagerId: "illustrative-manager",
    seniorEcologistId: "illustrative-senior",
    assessorId: "illustrative-approver",
    delegatingAuthorityIds: ["illustrative-senior"]
  },
  delegations: {
    "illustrative-delegation": {
      id: "illustrative-delegation",
      delegateId: "illustrative-approver",
      scopes: ["stage:00", "stage:02", "gate:G0", "gate:G1"],
      effectiveFrom: "2026-12-01T00:00:00.000Z",
      expiresAt: "2027-06-30T00:00:00.000Z",
      acceptedAt: "2026-12-02T00:00:00.000Z",
      competenceEvidence: "Illustrative technical competence record",
      revokedAt: null
    }
  },
  plans: {
    "illustrative-plan": {
      id: "illustrative-plan",
      title: "Seasonal vegetation survey & fieldwork methodology",
      version: 2,
      status: "approved",
      ownerId: "illustrative-manager",
      reviewerId: "illustrative-senior",
      approverId: "illustrative-approver",
      approvedAt: "2026-12-09T02:00:00.000Z",
      dueDate: "2026-12-15",
      evidence: [evidence("illustrative-plan:e1", "Illustrative controlled fieldwork methodology", "2.0")],
      references: [{
        id: "illustrative-reference",
        title: "Illustrative project technical reference register",
        authority: "Applicable technical authority — example record",
        version: "2026 illustrative",
        clause: "Survey methodology and sampling effort",
        effectiveDate: "2026-01-01",
        accessedAt: "2026-12-04",
        reviewerId: "illustrative-senior"
      }],
      requirements: [{
        userId: "illustrative-manager",
        activityId: "vegetation-survey",
        readiness: {
          planVersion: 2,
          competenceExpiresAt: "2027-06-30T00:00:00.000Z",
          competenceEvidence: "Illustrative verified competence record",
          whs: true,
          access: true,
          equipment: true,
          emergency: true,
          actorId: "illustrative-senior",
          at: "2026-12-09T03:00:00.000Z"
        }
      }, {
        userId: "illustrative-ecologist",
        activityId: "vegetation-survey",
        readiness: {
          planVersion: 2,
          competenceExpiresAt: "2027-06-30T00:00:00.000Z",
          whs: true,
          access: true,
          equipment: false,
          emergency: true
        }
      }]
    }
  },
  acknowledgements: [{
    id: "illustrative-acknowledgement",
    userId: "illustrative-manager",
    planId: "illustrative-plan",
    planVersion: 2,
    activityId: "vegetation-survey",
    issuedAt: "2026-12-09T02:00:00.000Z",
    acknowledgedAt: "2026-12-09T03:30:00.000Z",
    declaration: "Illustrative declaration: I have read the current methodology and understand my allocated vegetation survey activity."
  }],
  issues: {
    "illustrative-issue": {
      id: "illustrative-issue",
      title: "Confirm equipment verification before the next vegetation survey event",
      severity: "major",
      stageId: "02",
      raisedBy: "illustrative-senior",
      raisedAt: "2026-12-09T04:00:00.000Z",
      resolvedAt: null,
      verifiedAt: null
    }
  },
  gates,
  tasks,
  release: {
    status: "draft",
    certification: null,
    submissions: [],
    archives: []
  },
  calendar: [{
    id: "illustrative-kickoff",
    title: "Project team methodology briefing",
    date: "2026-12-14",
    type: "Project meeting",
    status: "assigned"
  }, {
    id: "illustrative-milestone",
    title: "Client progress meeting",
    date: "2026-12-18",
    type: "Client meeting",
    status: "assigned"
  }],
  audit: [{
    id: "illustrative-audit-3",
    action: "raise_issue",
    actorId: "illustrative-senior",
    entityId: "illustrative-issue",
    version: 12,
    at: "2026-12-09T04:00:00.000Z",
    description: "Illustrative equipment readiness issue retained before mobilisation."
  }, {
    id: "illustrative-audit-2",
    action: "acknowledge_plan",
    actorId: "illustrative-manager",
    entityId: "illustrative-plan",
    version: 11,
    at: "2026-12-09T03:30:00.000Z",
    description: "Illustrative personal vegetation-survey acknowledgement recorded for plan v2."
  }, {
    id: "illustrative-audit-1",
    action: "approve_plan",
    actorId: "illustrative-approver",
    entityId: "illustrative-plan",
    version: 10,
    at: "2026-12-09T02:00:00.000Z",
    description: "Illustrative technical acceptance of the current methodology version."
  }]
};
const project = {
  id: "illustrative-project-only",
  name: "Coastal woodland biodiversity assessment",
  project_number: "EC-2026-041 · example",
  client_name: "Example Shire Council",
  primaryContact: {
    name: "Illustrative client contact",
    email: "Example contact — not a live address"
  }
};
export default function QAPreviewPage() {
  return <div style={{
    maxWidth: 1580,
    margin: "0 auto",
    padding: "24px 12px",
    minHeight: "100vh"
  }}><a href="/staff-projects-preview" style={{ display: "inline-block", marginBottom: 14, color: "#3B7438", fontSize: 13 }}>View staff project brief design →</a><ProjectQADashboard readOnly initialWorkspace={workspace} initialProject={project} initialStaff={staff} /></div>;
}
