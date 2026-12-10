// This inventory describes the existing deployed form sources; it is not an
// approval register. Blank print uses BlankWhsFormPrint, not saved submissions.
const INVENTORY = {
  daily_risk_assessment: {
    implementation: "Bespoke online form",
    sources: ["components/DailyRiskAssessmentForm.js"],
    note: "The related Daily Toolbox Talk PDF is a separate reference, not the online form.",
  },
  psychosocial_self_risk_assessment: {
    implementation: "Bespoke online form",
    sources: ["components/PsychosocialSelfRiskAssessment.js"],
    note: "The blank contains no assessment or staff response.",
  },
  journey_plan: {
    implementation: "Schema-driven online form",
    sources: ["lib/formSchemas.js", "components/StaffForms.js"],
  },
  pre_mobilisation: {
    implementation: "Bespoke online form",
    sources: ["components/PreMobilisationChecklistForm.js", "lib/preMobilisationChecklist.js"],
    note: "The older vehicle checklist PDF is a legacy reference, not the current online form.",
  },
  site_erp: {
    implementation: "Schema-driven online form",
    sources: ["lib/formSchemas.js", "components/StaffForms.js"],
    note: "The related SSERP PDF is a separate reference, not the online form.",
  },
  injury_incident: {
    implementation: "Schema-driven online form",
    sources: ["lib/formSchemas.js", "components/StaffForms.js"],
  },
  office_risk_assessment: {
    implementation: "Bespoke online form",
    sources: ["components/OfficeRiskAssessmentForm.js", "lib/officeRiskChecklist.js"],
    note: "The office risk HTML is a separate reference, not the online form.",
  },
  job_safety_analysis: {
    implementation: "Schema-driven online form",
    sources: ["lib/formSchemas.js", "components/StaffForms.js"],
    note: "The General Field Surveys JSA PDF is a separate reference, not this blank individual JSA form.",
  },
  first_aid_kit: {
    implementation: "Bespoke online form",
    sources: ["components/FirstAidKitChecks.js"],
    note: "The blank includes all three kit inventories. The individual kit PDFs are separate references.",
  },
  ecological_field_swms: {
    implementation: "Bespoke online form and controlled print renderer",
    sources: ["components/GeneralEcologicalSwmsForm.js", "lib/generalEcologicalSwmsTemplate.js"],
    note: "This prints the base blank SWMS, without a selected activity addendum.",
  },
  biological_hazard_register: {
    implementation: "Bespoke online form",
    sources: ["components/BiologicalHazardForm.js", "lib/biologicalHazardRegister.js"],
    note: "The staff card currently carries a DRAFT revision label; this catalogue does not verify its approval status.",
  },
};

// Unknown future forms are visible but cannot be printed from this catalogue
// until their blank implementation has been deliberately mapped and tested.
export function buildWhsMasterCatalogue(schemas, cardMeta) {
  return Object.entries(schemas)
    .filter(([, schema]) => schema.kind === "whs")
    .map(([key, schema]) => {
      const mapped = INVENTORY[key];
      return {
        key,
        label: schema.label,
        group: schema.group,
        cardCode: cardMeta[key]?.code || "",
        cardRevision: cardMeta[key]?.rev || "",
        printable: Boolean(mapped),
        implementation: mapped?.implementation || "Source mapping not yet reviewed",
        sources: mapped?.sources || [],
        note: mapped ? (mapped.note || "") : "This form needs an inventory and blank-print review before it can be printed here.",
      };
    });
}
