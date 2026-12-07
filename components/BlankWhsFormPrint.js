"use client";

import React, { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server.browser";
import { FORM_SCHEMAS } from "../lib/formSchemas";
import { SERVICE_REQUEST_TYPES } from "../lib/serviceRequestTypes";
import { PSYCHOSOCIAL_CONTACT_PROMPT, PSYCHOSOCIAL_EMERGENCY_NOTICE, PSYCHOSOCIAL_PRIVACY_NOTICE, PSYCHOSOCIAL_SUMMARY_PROMPT, PSYCHOSOCIAL_URGENCY_OPTIONS } from "../lib/psychosocialSupportFields";
import { buildGeneralEcologicalSwmsHtml, createBlankGeneralEcologicalSwmsDetails, GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL } from "../lib/generalEcologicalSwmsTemplate";
import DailyRiskAssessmentForm from "./DailyRiskAssessmentForm";
import PreMobilisationChecklistForm from "./PreMobilisationChecklistForm";
import PsychosocialSelfRiskAssessment from "./PsychosocialSelfRiskAssessment";
import FirstAidKitChecks from "./FirstAidKitChecks";
import OfficeRiskAssessmentForm from "./OfficeRiskAssessmentForm";
import BiologicalHazardForm from "./BiologicalHazardForm";

// Static rendering deliberately runs no effects: it cannot restore, clear, save,
// fetch or submit a user's draft. Bespoke forms opt into complete blank layouts.
const bespoke = {
  daily_risk_assessment: DailyRiskAssessmentForm,
  pre_mobilisation: PreMobilisationChecklistForm,
  psychosocial_self_risk_assessment: PsychosocialSelfRiskAssessment,
  first_aid_kit: FirstAidKitChecks,
  office_risk_assessment: OfficeRiskAssessmentForm,
  biological_hazard_register: BiologicalHazardForm,
};

function BlankSchema({ schema }) {
  return <main className="blank-schema"><h1>{schema.label}</h1>{schema.sections.map(section => <section key={section.title}><h2>{section.title}</h2><div className="blank-schema-grid">{section.fields.map(([key,label,type]) => <div key={key} className={type === "textarea" ? "wide" : ""}><strong>{label}</strong>{type === "checkbox" ? <div>☐</div> : type === "signature_rows" ? <div className="blank-lines">Name / acknowledgement / date and time / signature</div> : type === "signature" || type === "image" || type === "textarea" ? <div className="blank-lines" /> : type?.startsWith("select:") ? <div>{type.slice(7).split(",").map(option => <span key={option}>☐ {option} &nbsp; </span>)}</div> : <div className="blank-line" />}</div>)}</div></section>)}</main>;
}

// Only definitions are passed here, never the current request, session or draft.
// Request title and reason are the two common controls in StaffServiceRequests;
// all type-specific fields and options come from the same live definitions.
function BlankServiceRequest({ request, logoUrl }) {
  return <main className="blank-request">
    <header className="blank-request-header">
      <img src={logoUrl} alt="Ecology Consulting" />
      <div><span>STAFF SUPPORT · BLANK FORM</span><h1>{request.label}</h1></div>
    </header>
    <p className="blank-request-notice">For manual preparation only. A printed or saved copy is not a submission or approval. Submit the request through Service Requests for administrator review.</p>
    <p className="blank-request-hint">{request.hint}</p>
    <p className="blank-request-required">* Required in the online request</p>
    <div className="blank-request-grid">
      <div className="blank-request-field full"><strong>Staff member (for paper identification)</strong><div className="blank-request-line" /></div>
      <div className="blank-request-field full"><strong>Request title *</strong><div className="blank-request-line" /></div>
      <div className="blank-request-field full"><strong>Reason (optional)</strong><small>Avoid including sensitive medical details.</small><div className="blank-request-writing" /></div>
      {request.fields.map(field => <div className={`blank-request-field${field.full ? " full" : ""}`} key={field.id}>
        <strong>{field.label}{field.required ? " *" : ""}</strong>
        {field.type === "select" ? <div className="blank-request-options">{field.options.map(option => <span key={option}>☐ {option}</span>)}</div> : field.type === "textarea" ? <div className="blank-request-writing" /> : <div className="blank-request-line" />}
      </div>)}
    </div>
  </main>;
}

// A separate template: only constant UI copy is rendered, never a case, user or
// in-page draft. The portal's restricted access cannot protect a paper/PDF copy.
function BlankPsychosocialSupport({ logoUrl }) {
  return <main className="blank-request blank-psychosocial">
    <header className="blank-request-header">
      <img src={logoUrl} alt="Ecology Consulting" />
      <div><span>CONFIDENTIAL SUPPORT · BLANK FORM</span><h1>Psychosocial support request</h1></div>
    </header>
    <p className="blank-request-notice">For manual preparation only. A printed or saved copy is not a submission or approval. Submit through the confidential support request in the portal for restricted review.</p>
    <p>{PSYCHOSOCIAL_PRIVACY_NOTICE}</p>
    <p>Keep completed paper or saved PDF copies confidential and secure; the portal's restricted access protections do not apply to these copies.</p>
    <p className="blank-request-notice">{PSYCHOSOCIAL_EMERGENCY_NOTICE}</p>
    <div className="blank-request-grid">
      <div className="blank-request-field full"><strong>Urgency</strong><div className="blank-request-options">{PSYCHOSOCIAL_URGENCY_OPTIONS.map(option => <span key={option.value}>☐ {option.label}</span>)}</div></div>
      <div className="blank-request-field full"><strong>{PSYCHOSOCIAL_CONTACT_PROMPT}</strong><div className="blank-request-line" /></div>
      <div className="blank-request-field full"><strong>{PSYCHOSOCIAL_SUMMARY_PROMPT} *</strong><div className="blank-request-writing" /></div>
    </div>
    <p className="blank-request-required">* Required in the online request</p>
  </main>;
}

const PRINT_CSS = `
@page { size: A4; margin: 12mm; }
html,body{margin:0;background:#fff;color:#17261c;font:12px/1.4 Arial,sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact}
.blank-heading{border-bottom:2px solid #2f7d3f;margin:0 0 12px;padding:0 0 8px;font-size:11px}.blank-heading strong{font-size:15px}.blank-heading p{margin:3px 0}
.blank-schema{max-width:1000px;margin:auto}.blank-schema h1{font-size:22px}.blank-schema h2{font-size:14px;background:#e7f2e7;padding:7px}.blank-schema-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.blank-schema-grid .wide{grid-column:1/-1}.blank-schema strong{display:block;font-size:11px}.blank-line{border-bottom:1px solid #777;height:25px}.blank-lines{border:1px solid #aaa;min-height:48px;margin-top:4px;padding:4px}
.blank-request{color:#173b25;max-width:1000px;margin:auto}.blank-request-header{display:flex;align-items:center;justify-content:space-between;gap:18px;border-bottom:3px solid #2f7d3f;padding-bottom:10px}.blank-request-header img{width:175px;max-height:56px;object-fit:contain;object-position:left center}.blank-request-header div{text-align:right}.blank-request-header span{font-size:9px;letter-spacing:.12em;color:#577262;font-weight:bold}.blank-request h1{font-size:22px;margin:2px 0;text-transform:capitalize}.blank-request-notice{background:#eef5ed;border-left:3px solid #2f7d3f;padding:8px 10px;margin:12px 0;font-size:11px}.blank-request-hint{margin:8px 0}.blank-request-required{font-size:10px;color:#516357;margin:8px 0}.blank-request-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px 16px}.blank-request-field{break-inside:avoid;min-width:0}.blank-request-field.full{grid-column:1/-1}.blank-request-field strong{display:block;font-size:11px}.blank-request-field small{display:block;font-size:10px;color:#516357}.blank-request-line{height:23px;border-bottom:1px solid #789080}.blank-request-writing{height:48px;border:1px solid #a5b8aa;margin-top:4px}.blank-request-options{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:5px}.blank-request-options span{white-space:nowrap}
.blank-psychosocial .blank-request-writing{height:140px}
.blank-choices{display:block;border:1px solid #aaa;min-height:24px;padding:4px 6px;white-space:normal;font-size:10px}.blank-signature{height:44px;border:1px solid #888;background:white}.blank-copy input:not([type=checkbox]):not([type=radio]),.blank-copy textarea{background:#fff!important;color:#111!important;min-height:25px!important;border:1px solid #aaa!important}.blank-copy textarea{min-height:44px!important}.blank-copy input::placeholder,.blank-copy textarea::placeholder{color:transparent!important}
.blank-copy .sig-hint,.blank-copy .pmc-print-only,.blank-copy .pmc-proceed,.blank-copy .dra-back,.blank-copy .ora-back,.blank-copy .pmc-toolbar,.blank-copy .pmc-submit-area,.blank-copy .dra-add-row,.blank-copy .sf-actions,.blank-copy .psa-actions,.blank-copy .fak-submit{display:none!important}
.blank-copy .pmc-outcomes{display:flex!important}.blank-copy .pmc-table textarea,.blank-copy .pmc-field textarea,.blank-copy .pmc-signature-field .sig{display:block!important}.blank-copy .pmc-section,.blank-copy .pmc-table-wrap,.blank-copy .fak-section,.blank-copy .psa-section,.blank-copy .ora-section{break-inside:auto!important;overflow:visible!important}.blank-copy .fak-scroll,.blank-copy .dra-tbl-scroll{overflow:visible!important}.blank-copy .fak table,.blank-copy .dra-table{min-width:0!important;width:100%!important}.blank-copy tr{break-inside:avoid}.blank-copy thead{display:table-header-group}.blank-copy .ora-category-body{display:block!important}.blank-copy .ora-choice{display:inline-block!important;border:1px solid #aaa;padding:3px 6px}.blank-copy .ora-category-head{display:block!important;background:#e7f2e7;padding:7px;font-weight:bold}.blank-copy .ora-category-head small,.blank-copy .ora-progress{display:none!important}.blank-copy .fak-alert{display:block!important}.blank-copy .fak-action{grid-template-columns:repeat(4,1fr)!important}.blank-copy .fak td input:not([type=checkbox]){min-width:0!important;width:100%!important}.blank-copy .fak-ok label{min-width:0!important;min-height:0!important}.blank-copy .fak-ok input{width:14px!important;height:14px!important}
`;

function prepareBlankDocument(doc) {
  // Convert interactive controls to useful handwriting spaces / option lists.
  doc.querySelectorAll("input").forEach(input => {
    if (input.type === "checkbox" || input.type === "radio") { input.checked = false; input.removeAttribute("checked"); }
    else if (input.type === "file") { const space=doc.createElement("div"); space.className="blank-lines"; space.textContent="Photograph / attachment reference:"; input.replaceWith(space); }
    else { input.value=""; input.removeAttribute("value"); input.removeAttribute("placeholder"); }
  });
  doc.querySelectorAll("textarea").forEach(area => { area.value=""; area.textContent=""; area.removeAttribute("placeholder"); });
  doc.querySelectorAll("select").forEach(select => {
    const box=doc.createElement("div"); box.className="blank-choices";
    box.textContent=Array.from(select.options).filter(option => option.value && !/^select[.….]*$/i.test(option.textContent.trim())).map(option => `☐ ${option.textContent.trim()}`).join("   ");
    if(!box.textContent) box.innerHTML="&nbsp;";
    select.replaceWith(box);
  });
  doc.querySelectorAll("canvas").forEach(canvas => { const box=doc.createElement("div"); box.className="blank-signature"; canvas.replaceWith(box); });
  doc.querySelectorAll("button").forEach(button => {
    if (button.classList.contains("ora-choice")) { const choice=doc.createElement("span"); choice.className="ora-choice"; choice.textContent=`☐ ${button.textContent.trim()}`; button.replaceWith(choice); }
    else if (button.classList.contains("ora-category-head")) { const heading=doc.createElement("div"); heading.className="ora-category-head"; heading.textContent=button.querySelector("strong")?.textContent || button.textContent; button.replaceWith(heading); }
    else button.remove();
  });
  // This count describes unfilled online rows, not actual findings on a blank paper form.
  doc.querySelectorAll(".fak-alert").forEach(node => { if (/inventory items? (is|are) not marked OK/i.test(node.textContent)) node.remove(); });
}

export default function BlankWhsFormPrint({ formKey = null }) {
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const key = formKey || selected;
  const schema = FORM_SCHEMAS[key];
  const request = Object.prototype.hasOwnProperty.call(SERVICE_REQUEST_TYPES, key) ? SERVICE_REQUEST_TYPES[key] : null;
  const isPsychosocial = key === "psychosocial_support_request";
  const printable = isPsychosocial || request || (schema && schema.kind !== "request");
  const print = async () => {
    if (!printable) return;
    setError("");
    const popup=window.open("", "_blank");
    if (!popup) { setError("Allow pop-ups to print or save a blank form as PDF."); return; }
    popup.opener=null;
    try {
      if (key === "ecological_field_swms") {
        const blank=createBlankGeneralEcologicalSwmsDetails();
        blank.team=blank.team.map(() => ({name:"",role:"",signature:"",date:""}));
        popup.document.open(); popup.document.write(buildGeneralEcologicalSwmsHtml(blank)); popup.document.close();
      } else {
        const Component=bespoke[key];
        const markup=renderToStaticMarkup(isPsychosocial ? <BlankPsychosocialSupport logoUrl={GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL} /> : request ? <BlankServiceRequest request={request} logoUrl={GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL} /> : Component ? <Component blankPrint /> : <BlankSchema schema={schema} />);
        // Only app CSS is copied; fresh static JSX above supplies all form content.
        const links=Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(link => `<link rel="stylesheet" href="${link.href.replace(/&/g,"&amp;").replace(/"/g,"&quot;")}">`).join("");
        const guidance=key === 'biological_hazard_register' ? '<p>All category-specific sections are shown; complete those relevant to the selected event category.</p>' : key === 'first_aid_kit' ? '<p>All three kit inventories are provided; mark and complete the kits actually checked.</p>' : '';
        const heading=request || isPsychosocial ? '' : `<header class="blank-heading"><strong>Blank form — for manual completion</strong><p>Uncontrolled when printed. Follow current WHS procedures; a blank copy is not a submission or permission to proceed.</p>${guidance}</header>`;
        popup.document.open(); popup.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Blank form</title>${links}<style>${PRINT_CSS}</style></head><body class="blank-copy">${heading}${markup}</body></html>`); popup.document.close();
        prepareBlankDocument(popup.document);
      }
      await Promise.all(Array.from(popup.document.images).map(image => image.complete ? Promise.resolve() : new Promise(resolve => { image.onload=resolve; image.onerror=resolve; setTimeout(resolve,4000); })));
      await Promise.all(Array.from(popup.document.querySelectorAll('link[rel="stylesheet"]')).map(link => link.sheet ? Promise.resolve() : new Promise(resolve => { link.onload=resolve; link.onerror=resolve; setTimeout(resolve,3000); })));
      if (popup.document.fonts?.ready) await popup.document.fonts.ready;
      popup.focus(); popup.print();
    } catch { popup.close(); setError("The blank form could not be prepared for printing. Please try again."); }
  };
  return <div className="blank-whs-toolbar" style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",margin:"12px 0",padding:"12px",background:"#eef5ed",color:"#173b25",border:"1px solid #b9cfba",borderRadius:8}}>
    <style>{'@media print { .blank-whs-toolbar { display: none !important; } }'}</style>
    {!formKey && <label>Blank form <select value={selected} onChange={event => setSelected(event.target.value)} style={{marginLeft:8,padding:8,maxWidth:"100%"}}><option value="">Choose a form…</option><optgroup label="WHS & EC forms">{Object.entries(FORM_SCHEMAS).filter(([,item])=>item.kind!=="request").map(([itemKey,item])=><option value={itemKey} key={itemKey}>{item.label}</option>)}</optgroup><optgroup label="Service requests">{Object.entries(SERVICE_REQUEST_TYPES).map(([itemKey,item])=><option value={itemKey} key={itemKey}>{item.label}</option>)}</optgroup><optgroup label="Confidential support"><option value="psychosocial_support_request">Psychosocial support request</option></optgroup></select></label>}
    <button type="button" aria-label={formKey === "psychosocial_support_request" ? "Print / Save blank psychosocial support PDF" : undefined} disabled={!printable} onClick={print} style={{padding:"9px 12px",background:"#fff",color:"#175536",border:"1px solid #609476",borderRadius:6,cursor:"pointer",fontWeight:700}}>Print / Save blank PDF</button>
    <span style={{fontSize:12}}>Opens a fresh blank copy; your draft stays unchanged. Choose Save as PDF in the print dialog.</span>
    {error && <span role="alert" style={{color:"#982e24"}}>{error}</span>}
  </div>;
}
