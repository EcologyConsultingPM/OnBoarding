// Links organise existing master controls; they never create approvals.
export const ESTABLISHMENT_REGULATORY_TASK = "00.07.01";
export const REGULATORY_CONSIDERATIONS = Object.freeze([
  { id: "accreditation", title: "BAM accreditation & professional practice", taskId: "00.03.03", evidence: "Named assessor, current accreditation, applicable professional obligations and codes of practice." },
  { id: "methodology", title: "BAM methodology", taskId: "02.2.01", evidence: "Assessment pathway, applicable BAM version, codes of practice and relevant technical requirements." },
  { id: "licence", title: "Scientific licence & BAM-C data", taskId: "02.2.05", evidence: "Actual licence, scope, currency, conditions, personnel coverage and applicable data, record-keeping, reporting and submission requirements. BAM-C requirements apply only where relevant." },
  { id: "ethics", title: "Animal ethics · ACEC & ARA", taskId: "02.2.06", evidence: "Reasoned applicability assessment; where applicable, approved application, Animal Research Authority and project-specific conditions." },
  { id: "permits", title: "Survey licences, permits & approval conditions", taskId: "02.2.07", evidence: "Required approvals, authorised activities and conditions; obtain approvals before the relevant work commences." },
  { id: "guidance", title: "Current technical guidelines", taskId: "02.2.08", evidence: "Applicable current survey guidelines, standards, species protocols and reference versions." },
  { id: "specialists", title: "Specialist & subcontractor requirements", taskId: "00.03.06", evidence: "Competency, engagement scope, authorised activities, deliverables, supervision and acceptance requirements." },
]);
export const ANIMAL_ETHICS_EVIDENCE = Object.freeze([
  ["Applicability", "Retained decision on whether the proposed care/use of animals requires animal ethics approval."],
  ["ACEC approval & ARA", "Approved application and Animal Research Authority covering the actual project activities."],
  ["Approved methods", "Survey techniques and procedures covered by the approved application."],
  ["Approved locations", "Survey locations within the approved project scope."],
  ["Authorised personnel", "Principal Investigator, Associate Investigators and Other Participants; required modifications approved before changed personnel undertake activities."],
  ["Subcontractor coverage", "Project ARA coverage or the subcontractor's own appropriate ARA covering the engaged survey techniques."],
  ["Competency & supervision", "Training, experience, competency and appropriate supervision records."],
  ["Commencement notification", "Required commencement/completion details, personnel and survey methods, with submitted notification evidence."],
  ["Conditions, changes & reporting", "Approval conditions, animal welfare requirements, approved modifications and required annual/final/animal-use records and reporting."],
]);
