import { FORM_SCHEMAS } from "./formSchemas";
import { GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL } from "./generalEcologicalSwmsTemplate";
import { QUICKSAND_REGULAR, QUICKSAND_BOLD } from "./siteErpPrintFonts";

const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const validImage = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;
const isScalar = value => value === null || typeof value !== "object";
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// Treat uploaded data as data, never HTML or an image URL to fetch. The print
// button also waits for image decoding and refuses to print a corrupt raster.
function scalar(value) {
  if (value === null) return '<span class="erp-empty">Not recorded (null)</span>';
  if (value === undefined) return '<span class="erp-empty">Not recorded</span>';
  if (value === "") return '<span class="erp-empty">Blank</span>';
  if (typeof value === "boolean") return value ? "Yes (true)" : "No (false)";
  if (typeof value === "string" && /^data:image\//i.test(value)) {
    if (!validImage.test(value)) throw new Error("A stored image uses an unsupported or invalid format. The record was not printed; contact the WHS administrator.");
    return `<img class="erp-image" src="${escapeHtml(value)}" alt="Stored image or signature">`;
  }
  return escapeHtml(value);
}

function tree(value) {
  if (isScalar(value) || value === undefined) return `<div class="erp-value">${scalar(value)}</div>`;
  const rows = [];
  // JSON-quoted object keys and numeric array indexes distinguish, for example,
  // ["a / b"] from ["a"]["b"] and an object key "0" from array index 0.
  const pathLabel = path => "$" + path.map(part => typeof part === "number" ? `[${part}]` : `[${JSON.stringify(part)}]`).join("");
  const walk = (item, path) => {
    if (isScalar(item) || item === undefined) {
      rows.push(`<tr><th scope="row">${escapeHtml(pathLabel(path))}</th><td class="erp-value">${scalar(item)}</td></tr>`);
      return;
    }
    const entries = Array.isArray(item) ? item.map((entry, index) => [index, entry]) : Object.entries(item);
    if (!entries.length) {
      rows.push(`<tr><th scope="row">${escapeHtml(pathLabel(path))}</th><td><span class="erp-empty">${Array.isArray(item) ? "Empty list" : "Empty object"}</span></td></tr>`);
      return;
    }
    entries.forEach(([key, entry]) => walk(entry, [...path, key]));
  };
  walk(value, []);
  return `<table class="erp-nested"><tbody>${rows.join("")}</tbody></table>`;
}

function blankField(type) {
  if (type === "checkbox") return '<span class="erp-box" aria-hidden="true"></span> <span>Mark if acknowledged</span>';
  if (type?.startsWith("select:")) return `<div class="erp-options">${type.slice(7).split(",").map(option => `<span><i class="erp-box" aria-hidden="true"></i> ${escapeHtml(option)}</span>`).join("")}</div>`;
  if (type === "date") return '<div class="erp-writing">dd/mm/yyyy</div>';
  if (type === "textarea") return '<div class="erp-writing erp-writing-long"></div>';
  if (type === "signature") return '<div class="erp-writing erp-writing-signature"></div>';
  if (type === "image") return '<div class="erp-writing erp-writing-image">Image / attachment reference</div>';
  return '<div class="erp-writing"></div>';
}

const css = `
@font-face{font-family:ERPQuicksand;src:url('${QUICKSAND_REGULAR}') format('woff2');font-style:normal;font-weight:400}
@font-face{font-family:ERPQuicksand;src:url('${QUICKSAND_BOLD}') format('woff2');font-style:normal;font-weight:700}
@page{size:A4;margin:12mm 13mm}
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#44546a;font:10pt/1.42 ERPQuicksand,Arial,sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact}body{max-width:190mm;margin:20px auto;padding:0 10px}.erp-header{display:flex;justify-content:space-between;align-items:center;gap:18px;border-bottom:3px solid #2e783e;padding:0 0 9px}.erp-logo{display:block;max-width:42%;width:165px;max-height:62px;object-fit:contain;object-position:left}.erp-identity{text-align:right;font-weight:700;font-size:10pt}.erp-identity span{font-weight:400;font-size:9pt}.erp-title{margin:14px 0 8px}.erp-kicker{text-transform:uppercase;color:#2e783e;font-weight:700;font-size:8.5pt;letter-spacing:.08em}.erp-title h1{font-size:19pt;line-height:1.2;margin:3px 0;color:#2e783e}.erp-notice{background:#f5f7f4;border-left:4px solid #4894cc;margin:9px 0 14px;padding:8px 10px}.erp-section{margin:12px 0}.erp-section h2{background:#2e783e;color:white;padding:7px 9px;margin:0;font-size:12pt;break-after:avoid}.erp-table,.erp-nested{border-collapse:collapse;width:100%;table-layout:fixed}.erp-table th,.erp-table td,.erp-nested th,.erp-nested td{border:1px solid #c9d0cc;text-align:left;vertical-align:top;padding:6px 8px;overflow-wrap:anywhere;white-space:pre-wrap}.erp-table thead{display:table-header-group}.erp-table thead th{background:#4894cc;color:#fff;font-size:9pt}.erp-table thead th:first-child,.erp-table tbody th{width:37%}.erp-table tbody th,.erp-nested th{background:#f5f7f4;font-weight:700}.erp-nested th{width:34%}.erp-nested{margin:2px 0}.erp-value{white-space:pre-wrap;overflow-wrap:anywhere}.erp-empty{color:#66736d;font-style:italic}.erp-image{display:block;max-width:100%;max-height:75mm;object-fit:contain;object-position:left;break-inside:avoid}.erp-writing{min-height:18px;color:#66736d;font-size:8pt}.erp-writing-long{min-height:38px}.erp-writing-signature{min-height:43px}.erp-writing-image{min-height:55px}.erp-options{display:flex;flex-wrap:wrap;gap:5px 12px}.erp-box{display:inline-block;width:10px;height:10px;border:1px solid #44546a;vertical-align:baseline}.erp-footer{border-top:1px solid #c9d0cc;margin-top:16px;padding-top:8px;font-size:8.5pt;color:#44546a}.erp-footer p{margin:3px 0}.erp-section h2,.erp-header{break-inside:avoid}.erp-section h2{break-after:avoid}.erp-section tr:has(.erp-image){break-inside:avoid}
.erp-header{background:#f4f7f2;border-bottom:2px solid #2e783e;padding:8px 10px}.erp-title{text-align:center}.erp-kicker{color:#286d9c}
.erp-box-checked{font-size:10px;line-height:9px;font-weight:bold}.erp-image-page .erp-route-image{width:auto;height:auto;max-width:100%;max-height:235mm;margin-top:8px}
@media print{body{margin:0;max-width:none;padding:0}.erp-image-page{break-before:page;page-break-before:always;break-inside:avoid;page-break-inside:avoid}}
@media print{.erp-table tr:has(.erp-writing),.erp-table tr:has(.erp-options),.erp-table tr:has(.erp-box){break-inside:avoid;page-break-inside:avoid}}
@media screen and (max-width:560px){body{margin:12px auto;padding:0 12px}.erp-header{align-items:flex-start;flex-direction:column}.erp-logo{max-width:70%}.erp-identity{text-align:left}.erp-title h1{font-size:16pt}.erp-table,.erp-table tbody,.erp-table tr,.erp-table tbody th,.erp-table tbody td{display:block;width:100%!important}.erp-table thead{display:none}.erp-table tbody th{border-bottom:0}.erp-table tr{margin-bottom:6px}.erp-nested{display:table}.erp-nested tbody{display:table-row-group}.erp-nested tr{display:table-row}.erp-nested th,.erp-nested td{display:table-cell;width:auto!important}}
`;
const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;

// Blank accepts no record or user state. Saved output uses the identical schema,
// then transcribes any remaining data and record metadata without guessing.
export function buildSiteErpPrintHtml(record = null) {
  const blank = record === null;
  if (!blank && (!record || typeof record !== "object" || Array.isArray(record))) throw new Error("No saved SSERP record is available to print.");
  const schema = FORM_SCHEMAS.site_erp;
  const details = !blank && record.details && typeof record.details === "object" && !Array.isArray(record.details) ? record.details : {};
  const known = new Set(schema.sections.flatMap(section => section.fields.map(field => field[0])));
  const imagePages = [];
  const fieldValue = (key, label, type) => {
    if (blank) return blankField(type);
    if (!own(details, key)) return '<span class="erp-empty">Not recorded</span>';
    const value = details[key];
    if (type === "checkbox" && typeof value === "boolean") {
      return value
        ? '<span class="erp-box erp-box-checked" aria-hidden="true">&#10003;</span> <span>Marked — Yes (true)</span>'
        : '<span class="erp-box" aria-hidden="true"></span> <span>Not marked — No (false)</span>';
    }
    if (type === "image" && typeof value === "string" && /^data:image\//i.test(value)) {
      const image = scalar(value).replace('class="erp-image"', 'class="erp-image erp-route-image"');
      imagePages.push(`<section class="erp-section erp-image-page"><h2>${escapeHtml(label)}</h2>${image}</section>`);
      return '<span>See full-page image below.</span>';
    }
    return tree(value);
  };
  const sections = schema.sections.map(section => `<section class="erp-section"><h2>${escapeHtml(section.title)}</h2><table class="erp-table"><thead><tr><th scope="col">Field</th><th scope="col">${blank ? "Complete on paper" : "Recorded value"}</th></tr></thead><tbody>${section.fields.map(([key, label, type]) => `<tr data-field="${escapeHtml(key)}"><th scope="row">${escapeHtml(label)}</th><td>${fieldValue(key, label, type)}</td></tr>`).join("")}</tbody></table></section>`).join("");
  let extra = "";
  if (!blank) {
    const unknown = Object.fromEntries(Object.entries(details).filter(([key]) => !known.has(key)));
    if (record.details !== undefined && (record.details === null || typeof record.details !== "object" || Array.isArray(record.details))) unknown["Stored details (non-object)"] = record.details;
    if (Object.keys(unknown).length) extra = `<section class="erp-section"><h2>Additional saved fields (including legacy fields)</h2>${tree(unknown)}</section>`;
    const metadata = Object.fromEntries(Object.entries(record).filter(([key]) => key !== "details" && key !== "submission_key"));
    extra += `<section class="erp-section"><h2>Record metadata</h2>${tree(metadata)}</section>`;
  }
  const notice = blank ? "Blank form — unsubmitted. For manual completion only; a paper or PDF copy is not a submission." : "Saved record — read-only transcription. Missing and blank values are identified. Additional saved fields and metadata are reproduced below; external references are shown as text and are not fetched. Printing does not submit, review or change this record.";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${csp}<title>${escapeHtml(schema.label)} — ${blank ? "Blank unsubmitted form" : "Saved record"}</title><style>${css}</style></head><body><header class="erp-header"><img class="erp-logo" src="${escapeHtml(GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL)}" alt="Ecology Consulting"><div class="erp-identity">Ecology Consulting Pty Ltd<br><span>ecologyconsulting.au &nbsp;|&nbsp; ABN 68 647 633 163</span></div></header><div class="erp-title"><h1>${escapeHtml(schema.label)}</h1><div class="erp-kicker">WHS &amp; EC Forms · ${blank ? "Blank / unsubmitted" : "Saved record"}</div></div><p class="erp-notice">${notice}</p>${sections}${extra}${imagePages.join("")}<footer class="erp-footer"><p>34 Atchison St, Wollongong NSW 2500 &nbsp;|&nbsp; 42 Goulburn St, Crookwell NSW 2583 &nbsp;|&nbsp; 473 Townsend St, Albury NSW 2640</p><p>Uncontrolled when printed. ${blank ? "Blank / unsubmitted." : "Saved record; store and share only with authorised people."}</p></footer></body></html>`;
}
