import { DRAFT_INDUCTION_PHASES } from "./blankInductionDraft.mjs";

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"})[char]);

// Deliberately whitelist only shared structural labels and item titles. Do not
// carry across progress, dates, notes, links, comments, mentors, staff or IDs.
export function blankInductionContent(phases) {
  const source = Array.isArray(phases) ? phases : [];
  const hasItems = source.some(phase => (phase.sections || []).some(section => (section.items || []).some(item => typeof item?.title === "string" && item.title.trim())));
  const chosen = source.length ? source : DRAFT_INDUCTION_PHASES;
  const draftSections = new Map(DRAFT_INDUCTION_PHASES.flatMap(phase => phase.sections.map(section => [section.title, section.items])));
  const clean = chosen.map(phase => ({
    label: String(phase.label || ""),
    subtitle: String(phase.subtitle || ""),
    sections: (phase.sections || []).map(section => ({
      title: String(section.title || ""),
      items: hasItems
        ? (section.items || []).map(item => typeof item?.title === "string" ? item.title : "").filter(Boolean)
        : (draftSections.get(section.title) || []).slice(),
    })),
  }));
  return { phases: clean, isDraft: !hasItems };
}

export function buildBlankInductionHtml(phases, logoUrl) {
  const { phases: clean, isDraft } = blankInductionContent(phases);
  const status = isDraft ? "DRAFT FOR REVIEW" : "BLANK CHECKLIST";
  const warning = isDraft
    ? "The portal’s shared checklist currently has no configured steps. The headings reflect its structure; the steps below are proposed wording for review, not an approved checklist or evidence of completion."
    : "Blank copy of the current shared onboarding checklist. No staff progress, dates, notes, or signatures are included.";
  const sections = clean.map(phase => `<section class="phase"><h2>${escapeHtml(phase.label)}${phase.subtitle ? `<small>${escapeHtml(phase.subtitle)}</small>` : ""}</h2>${phase.sections.map(section => `<div class="group"><h3>${escapeHtml(section.title)}</h3>${section.items.length ? `<table class="items"><thead><tr><th class="done">Done</th><th>Item</th><th class="date">Date</th><th class="notes">Notes</th></tr></thead><tbody>${section.items.map(item => `<tr><td class="check"><span class="box" aria-label="Blank checkbox"></span></td><td>${escapeHtml(item)}</td><td></td><td></td></tr>`).join("")}</tbody></table>` : '<p class="empty">No checklist steps are currently configured for this section.</p>'}</div>`).join("")}</section>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Blank staff induction checklist</title><style>
@page { size:A4 landscape; margin:12mm 13mm; }
* { box-sizing:border-box; } body { margin:0; background:#edf0ee; font-family:Arial,Helvetica,sans-serif; color:#243038; font-size:11px; line-height:1.35; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
.toolbar { max-width:1100px; margin:16px auto 0; padding:0 16px; } .toolbar button { background:#2f7d3f; border:1px solid #2f7d3f; color:white; border-radius:3px; padding:9px 13px; font-weight:bold; cursor:pointer; }
.paper { width:min(1100px, calc(100% - 32px)); background:#fff; margin:12px auto 24px; padding:30px 42px; box-shadow:0 2px 12px #17352420; } .shell { width:100%; border-collapse:collapse; } .shell > thead { display:table-header-group; } .shell > tfoot { display:table-footer-group; } .shell > tbody > tr { break-inside:auto; } .shell > thead > tr > td, .shell > tfoot > tr > td, .shell > tbody > tr > td { padding:0; border:0; }
.header { display:flex; align-items:center; justify-content:space-between; border-bottom:2px solid #2f7d3f; padding:4px 0 7px; } .header img { width:142px; height:auto; } .header-meta { text-align:right; font-size:9px; color:#5b6b76; } .footer { display:flex; justify-content:space-between; border-top:1px solid #cdd5db; padding-top:5px; color:#82909b; font-size:8px; }
h1 { font-size:21px; color:#244c32; margin:14px 0 4px; } .strap { font-size:10px; letter-spacing:.04em; font-weight:bold; color:#a46f21; } .warning { padding:8px 10px; margin:9px 0 12px; background:${isDraft ? "#fff6df" : "#eef5ef"}; border-left:3px solid ${isDraft ? "#b88931" : "#2f7d3f"}; }
.identity { width:100%; border-collapse:collapse; margin:0 0 12px; } .identity td { width:50%; border:1px solid #cdd5db; padding:8px; height:30px; } .identity b { font-size:9px; } h2 { background:#2f7d3f; color:white; font-size:13px; padding:6px 10px; margin:8px 0 0; break-after:avoid; } h2 small { font-size:10px; font-weight:normal; margin-left:10px; } h3 { font-size:11px; color:#244c32; background:#e9f0e9; margin:0; padding:5px 8px; break-after:avoid; } .group { margin:0 0 3px; break-inside:avoid; page-break-inside:avoid; } .items { width:100%; border-collapse:collapse; table-layout:fixed; } .items th, .items td { border:1px solid #cdd5db; padding:4px 7px; text-align:left; vertical-align:top; } .items th { background:#f3f6f3; color:#44574c; font-size:10px; } .items tr { break-inside:avoid; page-break-inside:avoid; } .items thead { display:table-header-group; } .done { width:6%; } .date { width:14%; } .notes { width:26%; } .check { text-align:center!important; } .box { display:inline-block; width:10px; height:10px; border:1px solid #627969; } .empty { margin:0; padding:7px; border:1px solid #cdd5db; color:#5b6b76; } .signoff { break-inside:avoid; margin-top:12px; } .signoff h2 { margin-bottom:0; } .signoff td { height:33px; } .signoff p { font-size:9px; margin:7px 0; }
@media print { body { background:white; } .toolbar { display:none; } .paper { box-shadow:none; width:auto; padding:0; margin:0; } .shell > thead > tr > td { padding-bottom:4mm; } .shell > tfoot > tr > td { padding-top:2mm; } }
</style></head><body><div class="toolbar"><button id="print-button" type="button">Print / Save as PDF</button></div><div class="paper"><table class="shell"><thead><tr><td><div class="header"><img src="${escapeHtml(logoUrl)}" alt="Ecology Consulting"><div class="header-meta">STAFF INDUCTION<br>${status}</div></div></td></tr></thead><tfoot><tr><td><div class="footer"><span>Ecology Consulting Pty Ltd · ABN 68 647 633 163 · ecologyconsulting.au</span><span>${status} · Uncontrolled when printed</span></div></td></tr></tfoot><tbody><tr><td><h1>Staff Induction Checklist</h1><div class="strap">${status} · NO STAFF DATA</div><p class="warning">${escapeHtml(warning)}</p><table class="identity"><tr><td><b>Employee name:</b> ______________________________________________</td><td><b>Position / role:</b> ______________________________________________</td></tr><tr><td><b>Commencement date:</b> __________________________________________</td><td><b>Induction facilitator:</b> _________________________________________</td></tr></table>${sections}<section class="signoff"><h2>Induction sign-off</h2><p>Complete the fields below after the checklist has been reviewed and completed.</p><table class="identity"><tr><td><b>Employee name:</b> ______________________________________________</td><td><b>Employee signature:</b> ____________________________  <b>Date:</b> __________</td></tr><tr><td><b>Facilitator name:</b> ______________________________________________</td><td><b>Facilitator signature:</b> ___________________________  <b>Date:</b> __________</td></tr></table></section></td></tr></tbody></table></div></body></html>`;
}
