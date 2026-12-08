/*
 * Printable staff induction checklist.
 *
 * buildStaffInductionHtml(template, record, logoUrl) returns a complete HTML
 * document, with no embedded JavaScript. `template.phases[].sections[].items[]`
 * supplies only structural titles, subtitles and item IDs/titles. `record` is
 * null (or undefined) for a genuinely blank paper form, or a saved object with
 * employee_name, position, commencement_date and answers keyed by item ID.
 * Answers contain done (boolean), date (ISO YYYY-MM-DD or null), notes and
 * link. Only done === true is checked; missing/false answers remain unchecked.
 * Dates in ISO form display as dd/mm/yyyy without timezone conversion. Other
 * non-empty date strings are shown verbatim so malformed data is not silently
 * replaced or lost. Missing fields are left blank; no dates, approvals or
 * signatures are invented. Links are escaped plain text, not active links.
 *
 * logoUrl may be an absolute HTTPS URL without credentials, a root-relative
 * path, an HTTP loopback URL used for local development, or a bounded base64
 * PNG. Other values are ignored. All rendered values are escaped;
 * no record/template properties beyond the above allowlist are emitted.
 *
 * To use in a user-initiated preview: open a popup, document.write() this HTML,
 * close the document, then attach a listener to #print-button that calls
 * popup.print(). The button is hidden in the print version. The caller should
 * handle blocked popups and wait for the user to request printing.
 */

const htmlText = (value) => (typeof value === 'string' ? value : '')
  .replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);

const own = (object, key) => object != null && typeof object === 'object'
  && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;

function displayDate(value) {
  if (typeof value !== 'string' || !value) return '';
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return value;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) return value;
  return `${parts[3]}/${parts[2]}/${parts[1]}`;
}

function safeLogoUrl(value) {
  if (typeof value !== 'string' || !value || /[\u0000-\u0020\u007f\\]/.test(value)) return '';
  if (value.length <= 200000 && /^data:image\/png;base64,[a-z0-9+/]+={0,2}$/i.test(value)) return value;
  // A single slash makes this path same-origin. Reject protocol-relative URLs.
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  try {
    const parsed = new URL(value);
    const secureOrLocal = parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname));
    return secureOrLocal && parsed.hostname && !parsed.username && !parsed.password
      ? parsed.href : '';
  } catch {
    return '';
  }
}

function validateTemplate(template) {
  if (!template || !Array.isArray(template.phases)) throw new TypeError('A staff induction template with phases is required.');
  for (const phase of template.phases) {
    if (!phase || typeof phase.title !== 'string' || !Array.isArray(phase.sections)) {
      throw new TypeError('Each phase must have a title and sections.');
    }
    for (const section of phase.sections) {
      if (!section || typeof section.title !== 'string' || !Array.isArray(section.items)) {
        throw new TypeError('Each section must have a title and items.');
      }
      for (const item of section.items) {
        if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') {
          throw new TypeError('Each checklist item must have a string id and title.');
        }
      }
    }
  }
}

export function buildStaffInductionHtml(template, record, logoUrl) {
  validateTemplate(template);
  const blank = record == null;
  const answers = blank ? null : own(record, 'answers');
  const value = (key) => blank ? '' : own(record, key);
  const logo = safeLogoUrl(logoUrl);
  const state = blank ? 'BLANK FORM' : 'SAVED CHECKLIST SNAPSHOT';
  const explanation = blank
    ? 'Blank paper checklist. No saved employee details or progress are included.'
    : 'This snapshot shows recorded checklist information. A tick means the item was marked done; an empty box means it was not marked done. This is not a signature or sign-off.';

  const sections = template.phases.map((phase) => `
    <section class="phase">
      <h2>${htmlText(phase.title)}${typeof phase.subtitle === 'string' && phase.subtitle ? `<small>${htmlText(phase.subtitle)}</small>` : ''}</h2>
      ${phase.sections.map((section) => `
        <section class="section">
          <h3>${htmlText(section.title)}</h3>
          <table class="items">
            <colgroup><col class="col-done"><col class="col-task"><col class="col-date"><col class="col-notes"><col class="col-link"></colgroup>
            <thead><tr><th scope="col">Done</th><th scope="col">Checklist item</th><th scope="col">Date</th><th scope="col">Notes</th><th scope="col">Link / reference</th></tr></thead>
            <tbody>${section.items.map((item) => {
              const answer = blank ? null : own(answers, item.id);
              const checked = own(answer, 'done') === true;
              const date = displayDate(own(answer, 'date'));
              const notes = own(answer, 'notes');
              const link = own(answer, 'link');
              return `<tr class="item-row"><td class="check-cell"><span class="checkbox${checked ? ' checked' : ''}" role="img" aria-label="${checked ? 'Checked' : 'Unchecked'}">${checked ? '✓' : ''}</span></td><th scope="row">${htmlText(item.title)}</th><td class="value">${htmlText(date)}</td><td class="value">${htmlText(notes)}</td><td class="value">${htmlText(link)}</td></tr>`;
            }).join('')}</tbody>
          </table>
        </section>`).join('')}
    </section>`).join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Staff Induction Checklist</title><style>
@page { size:A4 landscape; margin:12mm 13mm; }
* { box-sizing:border-box; }
body { margin:0; background:#edf0ee; color:#243038; font:11px/1.4 Arial,Helvetica,sans-serif; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
.toolbar { max-width:1100px; margin:16px auto 0; padding:0 16px; }
.toolbar button { background:#2f7d3f; color:#fff; border:1px solid #2f7d3f; border-radius:3px; padding:9px 13px; font-weight:bold; cursor:pointer; }
.toolbar button:focus-visible { outline:3px solid #0b7778; outline-offset:2px; }
.paper { width:min(1100px, calc(100% - 32px)); margin:12px auto 24px; padding:30px 42px; background:#fff; box-shadow:0 2px 12px #17352420; }
.shell { width:100%; border-collapse:collapse; table-layout:fixed; }
.shell > thead { display:table-header-group; } .shell > tfoot { display:table-footer-group; }
.shell > tbody > tr { break-inside:auto; page-break-inside:auto; }
.shell > thead > tr > td, .shell > tfoot > tr > td, .shell > tbody > tr > td { padding:0; border:0; }
.header { display:grid; grid-template-columns:1fr 1.5fr 1fr; align-items:center; gap:12px; background:linear-gradient(105deg,#e3f3df,#cae8d1); border-bottom:2px solid #2f7d3f; padding:8px 10px; }
.brand { color:#244c32; font-size:15px; font-weight:bold; }
.brand img { display:block; max-width:142px; max-height:55px; width:auto; height:auto; }
.corporate { color:#385723; font-size:9px; font-weight:bold; text-align:center; }
.header-meta { color:#385723; font-size:9px; text-align:right; font-weight:bold; }
.footer { display:flex; justify-content:space-between; gap:12px; border-top:1px solid #cdd5db; padding-top:5px; color:#385723; font-size:8px; font-weight:bold; font-variant:small-caps; }
h1 { margin:14px 0 3px; color:#244c32; font-size:21px; }
.status { color:#176e70; font-size:10px; font-weight:bold; letter-spacing:.04em; }
.notice { background:#eef5f1; border-left:3px solid #18817e; margin:8px 0 11px; padding:7px 10px; }
.identity { width:100%; border-collapse:collapse; table-layout:fixed; margin:0 0 12px; }
.identity th, .identity td { border:1px solid #cdd5db; padding:7px 8px; text-align:left; vertical-align:top; }
.identity th { background:#f3f6f3; width:13%; color:#44574c; font-size:10px; }
.identity td { height:29px; overflow-wrap:anywhere; white-space:pre-wrap; }
h2 { background:#2f7d3f; color:#fff; font-size:13px; margin:9px 0 0; padding:6px 9px; break-after:avoid; page-break-after:avoid; }
h2 small { font-size:10px; font-weight:normal; margin-left:10px; }
h3 { background:#e7f1ed; color:#244c32; font-size:11px; margin:0; padding:5px 8px; break-after:avoid; page-break-after:avoid; }
.section { margin:0 0 3px; }
.items { width:100%; border-collapse:collapse; table-layout:fixed; break-inside:auto; page-break-inside:auto; }
.items thead { display:table-header-group; }
.items th, .items td { border:1px solid #cdd5db; padding:4px 6px; text-align:left; vertical-align:top; overflow-wrap:anywhere; }
.items thead th { background:#f3f6f3; color:#44574c; font-size:10px; }
.items tbody th { font-weight:normal; }
.items tr { break-inside:avoid; page-break-inside:avoid; }
.items tbody td { height:22px; }
.col-done { width:6%; } .col-task { width:29%; } .col-date { width:13%; } .col-notes { width:28%; } .col-link { width:24%; }
.value { white-space:pre-wrap; } .check-cell { text-align:center!important; }
.checkbox { display:inline-flex; width:12px; height:12px; align-items:center; justify-content:center; border:1px solid #627969; color:#185b37; font-size:11px; font-weight:bold; line-height:1; }
@media print {
  body { background:#fff; }
  .toolbar { display:none!important; }
  .paper { width:auto; margin:0; padding:0; box-shadow:none; }
  .shell > thead > tr > td { padding-bottom:4mm; }
  .shell > tfoot > tr > td { padding-top:2mm; }
}
</style></head><body>
<div class="toolbar"><button id="print-button" type="button">Print / Save as PDF</button></div>
<div class="paper"><table class="shell">
<thead><tr><td><div class="header"><div class="brand">${logo ? `<img src="${htmlText(logo)}" alt="Ecology Consulting">` : 'Ecology Consulting'}</div><div class="corporate">ECOLOGY CONSULTING PTY LTD<br>ecologyconsulting.au | ABN 68 647 633 163</div><div class="header-meta">STAFF INDUCTION<br>${state}</div></div></td></tr></thead>
<tfoot><tr><td><div class="footer"><span>34 Atchison St, Wollongong NSW 2500 | 42 Goulburn St, Crookwell NSW 2583 | 473 Townsend St, Albury NSW 2640</span><span>Staff induction | ${state} | Uncontrolled when printed</span></div></td></tr></tfoot>
<tbody><tr><td><h1>Staff Induction Checklist</h1><div class="status">${state}</div><p class="notice">${explanation}</p>
<table class="identity"><tbody>
<tr><th scope="row">Employee name</th><td>${htmlText(value('employee_name'))}</td><th scope="row">Position</th><td>${htmlText(value('position'))}</td></tr>
<tr><th scope="row">Commencement date</th><td colspan="3">${htmlText(displayDate(value('commencement_date')))}</td></tr>
</tbody></table>${sections}
</td></tr></tbody></table></div></body></html>`;
}
