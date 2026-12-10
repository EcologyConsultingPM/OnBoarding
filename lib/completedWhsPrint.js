import { FORM_SCHEMAS } from "./formSchemas";
import { OFFICE_RISK_CHECKLIST } from "./officeRiskChecklist";
import { PRE_MOBILISATION_SECTIONS, PRE_FIELDWORK_BIOLOGICAL_SECTION } from "./preMobilisationChecklist";
import { buildGeneralEcologicalSwmsHtml, normaliseGeneralEcologicalSwmsDetails, GENERAL_ECOLOGICAL_SWMS_TEMPLATE_HASH, GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL } from "./generalEcologicalSwmsTemplate";
import { buildSiteErpPrintHtml } from "./siteErpPrint";

const LABELS = {
  daily_risk_assessment: "Daily Risk Assessment", office_risk_assessment: "Office Risk Assessment",
  injury_incident: "Injury / Incident", near_miss: "Near Miss", site_erp: "Site Emergency Response Plan",
  journey_plan: "Journey Plan", pre_mobilisation: "Pre-Mobilisation Checklist", toolbox_talk: "Toolbox Talk",
  hazard_report: "Hazard Report", job_safety_analysis: "Job Safety Analysis", first_aid_kit: "First Aid Kit Check",
  ecological_field_swms: "Ecological Field Survey SWMS", first_aid_check: "First Aid Kit Check",
  incident_report: "Incident Report", whs_draft: "Controlled WHS draft",
};
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const humanize = key => String(key).replace(/_/g, " ").replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase());
const image = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;
const scalar = value => value === null || typeof value !== "object";
const logo = GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL;
const safeValue = value => {
  if (value == null) return '<span class="cp-empty">Not recorded (null)</span>';
  if (value === "") return '<span class="cp-empty">Blank</span>';
  if (typeof value === "boolean") return value ? "Yes (true)" : "No (false)";
  if (typeof value === "string" && /^data:image\//i.test(value)) {
    if (!image.test(value)) throw new Error("A stored image uses an unsupported or invalid format. The record was not printed; contact the WHS administrator.");
    return `<img class="cp-image" src="${escapeHtml(value)}" alt="Stored image or signature">`;
  }
  return escapeHtml(value);
};
const css = `
.cp { font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; color:#243038; font-size:10pt; line-height:1.45; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
.cp *, .cp *::before, .cp *::after {box-sizing:border-box}
.cp .cp-header{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:10px 12px;border-bottom:3px solid #2f7d3f;background:#f4f7f2;color:#244c32;break-inside:avoid}
.cp .cp-logo{display:block;width:170px;max-width:42%;max-height:65px;object-fit:contain;object-position:left center}
.cp .cp-identity{min-width:0;text-align:right;font-size:10pt;font-weight:bold;overflow-wrap:anywhere}
.cp .cp-identity span{font-size:9pt;font-weight:normal}
.cp .cp-title{margin:16px 0;overflow-wrap:anywhere}
.cp h1{font-size:20pt;line-height:1.2;margin:2px 0;color:#174b30} .cp .cp-eyebrow{font-size:9pt;text-transform:uppercase;letter-spacing:.08em;font-weight:bold;color:#2f7d3f}
.cp p{margin:5px 0 12px} .cp .cp-note{padding:9px;background:#f4f7f2;border-left:3px solid #2f7d3f;color:#46554b} .cp h2{font-size:13pt;background:#2f7d3f;color:white;margin:18px 0 0;padding:7px 10px;break-after:avoid} .cp h3{font-size:11pt;background:#eaf2e8;color:#174b30;margin:12px 0 0;padding:6px 9px;break-after:avoid;overflow-wrap:anywhere} .cp h4{font-size:10pt;color:#174b30;margin:10px 0 3px;break-after:avoid;overflow-wrap:anywhere}
.cp table{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 8px} .cp th,.cp td{border:1px solid #cdd5db;padding:6px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap} .cp th{background:#eef4ea;color:#174b30;font-weight:bold} .cp th:first-child{width:30%} .cp thead{display:table-header-group} .cp tr{break-inside:avoid;page-break-inside:avoid}
.cp .cp-value{white-space:pre-wrap;overflow-wrap:anywhere} .cp .cp-image{display:block;max-width:100%;max-height:170mm;object-fit:contain;object-position:left;break-inside:avoid} .cp .cp-empty{color:#64716a;font-style:italic} .cp .cp-warning{color:#76491a;background:#fff5e2;padding:8px}
.cp footer{margin-top:18px;border-top:1px solid #aebeb2;padding:9px 0;color:#385723;font-size:9pt;break-inside:avoid;overflow-wrap:anywhere} .cp .cp-footer-note{margin-top:6px;color:#58675d} .cp .cp-entry{break-inside:auto}
@media screen{.cp-swms-viewport{width:100%;overflow-x:auto}}
@media screen and (max-width:520px){.cp .cp-header{align-items:flex-start;flex-direction:column;gap:7px}.cp .cp-logo{max-width:65%}.cp .cp-identity{text-align:left}.cp h1{font-size:17pt}.cp table,.cp tbody,.cp tr,.cp th,.cp td{display:block;width:100%}.cp th:first-child{width:100%}.cp tr{margin-bottom:8px}.cp th{border-bottom:0}}
@media print{.cp-swms-viewport{display:contents}.cp{margin:0}.cp .cp-header{margin-top:0} .cp h2,.cp h3{break-after:avoid}}`;
const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;

// Every stored key is rendered, including blank/false values, uneven array rows,
// nested objects and legacy keys. Labels enhance (never replace) the saved key.
function documentBody(record, type, warning = "") {
  const detail = record.details;
  const fieldLabels = Object.fromEntries((FORM_SCHEMAS[type]?.sections || []).flatMap(s => s.fields || []).map(([key, label]) => [key, label]));
  const officeLabels = Object.fromEntries(OFFICE_RISK_CHECKLIST.flatMap(s => s.items.map(i => [i.id, `${s.title} — ${i.label}`])));
  const preLabels = Object.fromEntries([...PRE_MOBILISATION_SECTIONS.flatMap(s => s.rows.map(r => [r.id, `${s.title} — ${r.check}`])), ...PRE_FIELDWORK_BIOLOGICAL_SECTION.rows.map(r => [r.id, `${PRE_FIELDWORK_BIOLOGICAL_SECTION.title} — ${r.check}`])]);
  const label = (key, path) => {
    let text = humanize(key);
    if (path.length === 1 && path[0] === "details" && fieldLabels[key]) text = fieldLabels[key];
    if (type === "office_risk_assessment" && detail?.version === 2 && path.join(".") === "details.checks" && officeLabels[key]) text = `${key} — ${officeLabels[key]}`;
    return text === key ? text : `${text} (${key})`;
  };
  const render = (value, path) => {
    if (scalar(value)) return `<div class="cp-value">${safeValue(value)}</div>`;
    if (Array.isArray(value)) {
      if (!value.length) return '<div class="cp-empty">Empty list</div>';
      return value.map((item, index) => {
        let desc = "";
        if (type === "pre_mobilisation" && detail?.documentRevision === 4 && ["details.checks", "details.biologicalChecks"].includes(path.join(".")) && preLabels[item?.id]) desc = ` — ${escapeHtml(preLabels[item.id])}`;
        return `<div class="cp-entry"><h4>Entry ${index + 1}${desc}</h4>${render(item, [...path, String(index)])}</div>`;
      }).join("");
    }
    const entries = Object.entries(value);
    if (!entries.length) return '<div class="cp-empty">Empty object</div>';
    let html = "", scalarRows = [];
    const flush = () => { if (scalarRows.length) { html += `<table><tbody>${scalarRows.join("")}</tbody></table>`; scalarRows = []; } };
    for (const [key, val] of entries) {
      const title = escapeHtml(label(key, path));
      if (scalar(val)) scalarRows.push(`<tr><th scope="row">${title}</th><td class="cp-value">${safeValue(val)}</td></tr>`);
      else { flush(); html += `<h3>${title}</h3>${render(val, [...path, key])}`; }
    }
    flush(); return html;
  };
  const meta = Object.fromEntries(Object.entries(record).filter(([key]) => key !== "details" && key !== "submission_key"));
  // submission_key is an internal idempotency hash, not a form response.
  const firstAidNote = type === "first_aid_check" ? '<p class="cp-note">Inventory item references are reproduced as saved. Item descriptions are not stored with the current inventory entries; do not infer descriptions for older records.</p>' : "";
  return `<header class="cp-header"><img class="cp-logo" src="${escapeHtml(logo)}" alt="Ecology Consulting"><div class="cp-identity">Ecology Consulting Pty Ltd<br><span>ecologyconsulting.au &nbsp;|&nbsp; ABN 68 647 633 163</span></div></header><div class="cp-title"><div class="cp-eyebrow">Ecology Consulting · WHS record</div><h1>${escapeHtml(LABELS[type] || humanize(type || "WHS form"))}</h1><div>${escapeHtml(record.title || "Saved record")}</div></div>${warning}<p class="cp-note">Confidential authorised record. This read-only transcription includes saved keys, blank and unselected values; it is not an original form-layout facsimile. It does not submit, review or change the record. External attachment or image references are reproduced as text, not fetched. Embedded images that cannot be displayed stop printing.</p>${firstAidNote}<h2>Record metadata</h2>${render(meta, ["metadata"])}<h2>Full stored submission</h2>${render(detail, ["details"])}<footer><div>34 Atchison St, Wollongong NSW 2500 &nbsp;|&nbsp; 42 Goulburn St, Crookwell NSW 2583 &nbsp;|&nbsp; 473 Townsend St, Albury NSW 2640</div><div class="cp-footer-note">Ecology Consulting · Saved record · Uncontrolled when printed. Store and share only with authorised people.</div></footer>`;
}

export function buildCompletedWhsPrintHtml(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("No saved record is available to print.");
  const type = record.form_type || "";
  const details = record.details;
  if (type === "site_erp") return buildSiteErpPrintHtml(record);
  if (type === "ecological_field_swms" && details?.documentCode === "EC-SWMS00" && details?.templateVersion === 2) {
    const dates = { documentReleaseDate: details.documentReleaseDate, nextReview: details.nextReview };
    const checked = normaliseGeneralEcologicalSwmsDetails(details, { controlledDates: dates });
    if (details.templateHash === GENERAL_ECOLOGICAL_SWMS_TEMPLATE_HASH && !checked.errors.length) {
      const canonical = buildGeneralEcologicalSwmsHtml(checked.details, { controlledDates: dates });
      return canonical.replace("</head>", `${policy}<style>${css}</style></head>`).replace('<table class="gswms__page-shell">', '<div class="cp-swms-viewport" role="region" tabindex="0" aria-label="SWMS: scroll sideways to view the full sheet"><table class="gswms__page-shell">').replace("</body>", `</div><section class="cp" style="break-before:page">${documentBody(record, type)}</section></body>`);
    }
  }
  const warning = type === "ecological_field_swms" ? '<p class="cp-warning">Controlled source template unavailable for this saved revision or incomplete record. The complete stored data is reproduced below; this is not a reconstruction of the original controlled SWMS.</p>' : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${policy}<title>${escapeHtml(LABELS[type] || "WHS saved record")}</title><style>@page{size:A4;margin:13mm}${css}body{box-sizing:border-box;width:100%;margin:24px auto;max-width:190mm;padding:0 16px}@media print{body{margin:0;max-width:none;padding:0}}</style></head><body class="cp">${documentBody(record, type, warning)}</body></html>`;
}
