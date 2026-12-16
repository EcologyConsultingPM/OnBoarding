"use client";

import { Fragment, useMemo, useState } from "react";
import { CheckCircle2, ClipboardCheck, FileDown, Package, Send } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import SignaturePad from "./SignaturePad";
import { WhsCorporateHeader, WhsCorporateFooter } from "./WhsCorporateBrand";
import {
  FIRST_AID_INVENTORY, FIRST_AID_KIT_LABELS, firstAidDueDate,
  displayFirstAidDate, firstAidDateISO, firstAidQuantity,
  firstAidKitDefects, firstAidKitNeedsReplacing, firstAidKitClassLabel,
} from "../lib/firstAidKitChecks.mjs";

// Controlled refs, descriptions and required quantities are validated again by
// the API. Browser edits cannot remove an inventory row from the record.
const INVENTORIES = FIRST_AID_INVENTORY;
const KIT_LABELS = FIRST_AID_KIT_LABELS;
const OUTCOMES = ["Pass — no action", "Restocked on the spot", "Items ordered — kit still serviceable", "Failed — kit removed from service"];
const CHECK_TYPES = ["Scheduled monthly check", "Post-use restock", "Pre-mobilisation spot check", "Annual audit"];
const ISSUES = ["expired", "missing", "used", "failed"];
const ACTIONS = ["restocked_on_spot", "restock_ordered", "removed_from_service"];
const ACTION_LABELS = { restocked_on_spot: "Restocked on the spot", restock_ordered: "Restock ordered", removed_from_service: "Removed from service" };
const ISSUE_LABELS = { expired: "Expired", missing: "Missing / quantity variance", used: "Used", failed: "Bad condition" };
const clean = (value) => String(value || "").trim();
const blankItems = (items) => items.map(({ ref }) => ({ ref, qty_in_kit: "", batch_no: "", batch_not_applicable: false, expiry_date: "", ok: false }));
const initialDetails = () => Object.fromEntries(Object.entries(INVENTORIES).map(([code, items]) => [code, { kit_number: "", outcome: "", items: blankItems(items) }]));
const newKey = () => typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const blankAction = (seed = {}) => ({ kit: "", item_ref: "", item: "", issue: "", action: "", qty_needed: "", action_owner: "", date_required: "", ...seed });
const positiveQuantity = (value) => /^\d+$/.test(clean(value)) && Number(value) > 0 && Number(value) <= 1000000;

const FAK_CSS = `
.fak{max-width:1100px;color:#243038;font:14px/1.45 Arial,'Helvetica Neue',Helvetica,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.fak *{box-sizing:border-box}.fak h2{margin:0}.fak-head{display:flex;justify-content:space-between;gap:12px;align-items:center;margin:18px 0 16px}.fak-title{display:flex;gap:9px;align-items:center;color:#244c32}.fak-sub{margin:4px 0 0;color:#526057;font-size:13px}
.fak-section{border:1px solid #d5dfd4;border-radius:6px;margin-bottom:15px;overflow:hidden;background:#fff}.fak-section h3{margin:0;padding:12px 15px;background:#2f7d3f;color:#fff;font-size:15px}.fak-body{padding:15px;min-width:0}
.fak-help,.fak-alert,.fak-error{padding:10px 12px;border-radius:4px;font-size:13px;line-height:1.45}.fak-help{margin:0 0 13px;background:#f4f7f2;border-left:4px solid #2f7d3f}.fak-alert{margin:12px 0;background:#fff6e9;border-left:4px solid #ae5a1f;color:#683816}.fak-error{margin-bottom:14px;background:#fff0ef;border-left:4px solid #a72f27;color:#7c251f}
.fak-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.fak-grid.two{grid-template-columns:repeat(2,minmax(0,1fr))}.fak-field{display:block;min-width:0}.fak-field>span:first-child{display:block;margin-bottom:5px;font-size:12px;font-weight:700;color:#415447}.fak-date-display{display:block;margin-top:4px;color:#415447;font-size:12px}
.fak input:not([type=checkbox]),.fak select,.fak textarea{width:100%;min-width:0;max-width:100%;min-height:44px;border:1px solid #a7b9ab;border-radius:4px;padding:9px;font:inherit;color:#243038;background:#fff}.fak textarea{min-height:76px}.fak input:focus-visible,.fak select:focus-visible,.fak textarea:focus-visible,.fak button:focus-visible,.fak-scroll:focus-visible{outline:3px solid #3f93cf;outline-offset:2px}.fak input:disabled{background:#f4f7f2;color:#526057}
.fak-picker{border:1px solid #d5dfd4;border-radius:4px;margin:14px 0 0;min-width:0}.fak-picker legend{padding:10px;font-size:12px;font-weight:700}.fak-kit-toggle{display:flex;align-items:center;gap:11px;min-height:52px;padding:8px 11px;border-top:1px solid #e0e7df;cursor:pointer}.fak-kit-toggle input{width:28px;height:28px;accent-color:#2f7d3f}.fak-kit-toggle b{display:block}.fak-kit-toggle small{display:block;color:#59675e}.fak-unused{margin-top:14px;padding:10px;border:1px solid #a7b9ab;border-radius:4px}.fak-unused label{display:flex;align-items:center;gap:10px;min-height:44px}.fak-unused input{width:24px;height:24px;accent-color:#2f7d3f}.fak-unused p{margin:4px 0 0 34px;font-size:12px;color:#526057}
.fak-scroll{position:relative;overflow:auto;border:1px solid #d5dfd4;border-radius:4px}.fak table{border-collapse:collapse;min-width:1100px;width:100%;font-size:12px}.fak thead th{background:#2f7d3f;color:#fff;text-align:left;padding:9px}.fak td,.fak tbody th{border-top:1px solid #e1e8e0;padding:4px;text-align:left;overflow-wrap:anywhere}.fak tbody tr:nth-child(even){background:#f8faf7}.fak td input:not([type=checkbox]){min-width:92px;min-height:39px;padding:6px;font-size:12px}.fak-batch-na{display:flex;align-items:center;gap:5px;margin-top:5px;font-size:11px;cursor:pointer}.fak-batch-na input{width:18px;height:18px;accent-color:#2f7d3f}.fak-condition{width:165px}.fak-ok{padding:0!important;width:60px}.fak-ok label{display:flex;min-width:60px;min-height:52px;align-items:center;justify-content:center;cursor:pointer}.fak-ok input{width:28px;height:28px;accent-color:#2f7d3f}
.fak-outcome{margin-top:12px}.fak-repair{display:grid;grid-template-columns:minmax(0,1.2fr) 90px minmax(0,1fr) 140px;gap:9px;align-items:end;margin:8px 0;padding:10px;border:1px solid #dce5dc;border-radius:4px;background:#f4f7f2}.fak-repair .fak-field>span:first-child{font-size:11px}.fak-kit-removal{margin-top:12px}.fak-defect-label{display:inline-block;margin:2px 3px 2px 0;padding:3px 6px;border-radius:3px;background:#fff0ef;color:#8d3028;font-size:11px;font-weight:700}.fak-scroll caption{text-align:left;padding:9px;color:#415447;font-weight:700}.fak-defect-qty{white-space:nowrap}
.fak-button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:9px 13px;border:1px solid #2f7d3f;border-radius:4px;background:#2f7d3f;color:#fff;font:700 14px/1.4 Arial,Helvetica,sans-serif;cursor:pointer}.fak-button:disabled{opacity:.55}.fak-secondary{background:#fff;color:#175536}.fak-actions{display:flex;justify-content:space-between;gap:10px;align-items:center}.fak-actions p{margin:0;color:#55645a;font-size:13px}.fak-submit{display:flex;justify-content:flex-end;gap:10px;margin-top:15px}.fak-confirm{text-align:center;padding:38px;color:#1d673e}.fak-confirm p{max-width:620px;margin:12px auto 18px;color:#46564b}
.fak-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}.fak-print-value{display:none}
@media(max-width:850px){.fak-repair{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:600px){.fak-head,.fak-actions,.fak-submit{flex-direction:column;align-items:stretch}.fak-grid,.fak-grid.two,.fak-repair{grid-template-columns:1fr}.fak-button{width:100%}}
@media print{
.fak{max-width:none;font-size:10pt}.fak .no-print,.fak button{display:none!important}.fak-head{margin:8px 0}.fak-section{break-inside:auto;overflow:visible;margin-bottom:8px}.fak-section:last-of-type{break-inside:avoid}.fak-section h3{break-after:avoid;padding:6px 8px}.fak-body{padding:7px}.fak-help,.fak-alert,.fak-error{font-size:9pt}.fak-scroll{overflow:visible;border:0}.fak table{min-width:0;width:100%;table-layout:fixed;font-size:9pt}.fak thead{display:table-header-group}.fak tr{break-inside:avoid;page-break-inside:avoid}.fak thead th,.fak td,.fak tbody th{padding:3px;vertical-align:top}.fak thead th:nth-child(1){width:5%}.fak thead th:nth-child(2){width:28%}.fak thead th:nth-child(3){width:8%}.fak thead th:nth-child(4){width:11%}.fak thead th:nth-child(5){width:17%}.fak thead th:nth-child(6){width:16%}.fak thead th:nth-child(7){width:15%}.fak td input:not([type=checkbox]){min-width:0;min-height:24px;padding:2px}.fak-ok label{min-width:0;min-height:0}.fak-ok input,.fak-kit-toggle input{width:14px;height:14px}.fak-kit-toggle{min-height:0;padding:4px}.fak-repair{grid-template-columns:repeat(4,minmax(0,1fr));break-inside:avoid}.fak-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.fak-grid.two{grid-template-columns:repeat(2,minmax(0,1fr))}
.fak-live input:not([type=checkbox]),.fak-live select,.fak-live textarea{display:none!important}.fak-live .fak-print-value{display:block;min-height:20px;padding:3px;border:1px solid #a7b9ab;color:#243038;font:400 9pt/1.35 Arial,Helvetica,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}.fak-live .fak-field>.fak-print-value{font-weight:400}.fak .sig-hint{display:none}
}
`;

function PrintValue({ value }) {
  return <span className="fak-print-value" aria-hidden="true">{value || "\u00a0"}</span>;
}

function InventoryTable({ code, details, onChange }) {
  return <div className="fak-scroll" tabIndex={0} aria-label={`Kit ${code} inventory`}>
    <table>
      <caption>Record the quantity in kit, batch or batch N/A, expiry where applicable and the physical condition of every item.</caption>
      <thead><tr><th>Ref</th><th>Kit contents</th><th>Required</th><th>Qty in kit</th><th>Batch no.</th><th>Expiry</th><th className="fak-condition">Is the item still in good condition?</th></tr></thead>
      <tbody>{INVENTORIES[code].map((item, index) => {
        const value = details.items[index];
        const id = `fak-${code}-${item.ref}`;
        return <Fragment key={item.ref}>
          <tr className={code === "A" && index === 0 ? "fak-module fak-module--cuts-grazes" : "fak-module-hidden"}><th colSpan="7">Cuts &amp; grazes module</th></tr>
          <tr>
            <th scope="row">{item.ref}</th><td>{item.name}</td><td>{item.required}</td>
            <td><label className="fak-sr" htmlFor={`${id}-quantity`}>{item.ref} quantity (blank means zero)</label><input id={`${id}-quantity`} inputMode="numeric" placeholder="0 = none" maxLength={7} value={value.qty_in_kit} onChange={(event) => onChange(index, { qty_in_kit: event.target.value })} /><PrintValue value={firstAidQuantity(value.qty_in_kit) ?? value.qty_in_kit} /></td>
            <td><label className="fak-sr" htmlFor={`${id}-batch`}>{item.ref} batch number</label><input id={`${id}-batch`} maxLength={80} value={value.batch_not_applicable ? "" : value.batch_no} disabled={value.batch_not_applicable} onChange={(event) => onChange(index, { batch_no: event.target.value })} /><PrintValue value={value.batch_not_applicable ? "N/A" : value.batch_no} /><label className="fak-batch-na"><input type="checkbox" checked={value.batch_not_applicable} aria-label={`Batch number N/A for ${item.ref}`} onChange={(event) => onChange(index, event.target.checked ? { batch_not_applicable: true, batch_no: "" } : { batch_not_applicable: false })} />N/A</label></td>
            <td><label className="fak-sr" htmlFor={`${id}-expiry`}>{item.ref} expiry MM/YYYY</label><input id={`${id}-expiry`} maxLength={7} value={value.expiry_date} placeholder="MM/YYYY" onChange={(event) => onChange(index, { expiry_date: event.target.value })} /><PrintValue value={value.expiry_date} /></td>
            <td className="fak-ok"><label htmlFor={`${id}-condition`} title="Is the item still in good condition?"><span className="fak-sr">Is {item.ref} still in good condition?</span><input id={`${id}-condition`} type="checkbox" aria-label={`Is ${item.ref} still in good condition?`} checked={value.ok} onChange={(event) => onChange(index, { ok: event.target.checked })} /></label></td>
          </tr>
        </Fragment>;
      })}</tbody>
    </table>
  </div>;
}

function RepairFields({ action, update }) {
  return <>
    <label className="fak-field"><span>Action</span><select value={action.action} onChange={(event) => update({ action: event.target.value })}><option value="">Select action…</option>{ACTIONS.map((value) => <option key={value} value={value}>{ACTION_LABELS[value]}</option>)}</select><PrintValue value={ACTION_LABELS[action.action]} /></label>
    <label className="fak-field"><span>Qty needed</span><input inputMode="numeric" maxLength={7} placeholder="0" value={action.qty_needed} onChange={(event) => update({ qty_needed: event.target.value })} /><PrintValue value={action.qty_needed} /></label>
    <label className="fak-field"><span>Action owner</span><input maxLength={100} value={action.action_owner} onChange={(event) => update({ action_owner: event.target.value })} /><PrintValue value={action.action_owner} /></label>
    <label className="fak-field"><span>Required date</span><input type="date" value={action.date_required} onChange={(event) => update({ date_required: event.target.value })} /><PrintValue value={displayFirstAidDate(action.date_required)} /></label>
  </>;
}

export default function FirstAidKitChecks({ onSubmitted, blankPrint = false }) {
  const { session } = useAuth(blankPrint);
  const [selected, setSelected] = useState(() => blankPrint ? ["A", "B", "C"] : []);
  const [kits, setKits] = useState(initialDetails);
  const [checkDate, setCheckDate] = useState("");
  const [checkType, setCheckType] = useState("");
  const [checkerName, setCheckerName] = useState("");
  const [checkerPosition, setCheckerPosition] = useState("");
  const [firstKitUnused, setFirstKitUnused] = useState(false);
  const [actions, setActions] = useState([]);
  const [notes, setNotes] = useState("");
  const [signature, setSignature] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(newKey);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(null);
  const nextDue = firstAidDueDate(checkDate);
  const defects = useMemo(() => selected.flatMap((code) => firstAidKitDefects(kits[code], checkDate).map((item) => ({ code, ...item }))), [kits, selected, checkDate]);
  const failedKits = selected.filter((code) => kits[code].outcome === OUTCOMES[3]);
  const setKit = (code, patch) => setKits((current) => ({ ...current, [code]: { ...current[code], ...patch } }));
  const setItem = (code, index, patch) => setKits((current) => ({ ...current, [code]: { ...current[code], items: current[code].items.map((item, i) => i === index ? { ...item, ...patch } : item) } }));
  const updateAction = (key, patch) => setActions((current) => {
    const index = current.findIndex((row) => row.key === key);
    if (index === -1) return [...current, { ...key, ...patch }];
    return current.map((row, i) => i === index ? { ...row, ...patch } : row);
  });
  const toggle = (code) => { setError(""); setSelected((current) => current.includes(code) ? current.filter((item) => item !== code) : [...current, code]); };
  const actionRows = useMemo(() => {
    const rows = defects.map((defect) => {
      const key = `${defect.code}:${defect.ref}`;
      const previous = actions.find((row) => row.key === key) || blankAction();
      const issue = previous.issue || (defect.issues.includes("expired") ? "expired" : defect.issues.includes("missing") ? "missing" : "failed");
      const missing = defect.issues.includes("missing");
      const qtyNeeded = missing ? String(Math.max(0, (firstAidQuantity(INVENTORIES[defect.code].find((item) => item.ref === defect.ref).required) || 0) - (defect.qty || 0))) : "";
      return { key, ...blankAction({ ...previous, kit: defect.code, item_ref: defect.ref, item: defect.name, issue }), ...(previous.qty_needed === "" && missing ? { qty_needed: qtyNeeded } : {}), issues: [...defect.issues, ...(previous.issue === "used" ? ["used"] : [])] };
    });
    for (const code of failedKits) rows.push({ key: `${code}:KIT`, ...blankAction({ action: "removed_from_service", issue: "failed", kit: code, item_ref: "KIT", item: `Kit ${code} — removed from service` }), kitLevel: true });
    return rows;
  }, [actions, defects, failedKits.join(":"), kits]);
  const validation = () => {
    if (!session?.access_token) return "Your session has expired. Sign in again before submitting.";
    if (!selected.length) return "Select at least one kit to check.";
    if (!firstAidDateISO(checkDate) || !nextDue) return "Enter a valid date of check.";
    if (!CHECK_TYPES.includes(checkType)) return "Select a check type.";
    if (clean(checkerName).length < 2 || clean(checkerName).length > 100) return "Enter the checker’s full name.";
    if (clean(checkerPosition).length < 2 || clean(checkerPosition).length > 100) return "Enter the checker’s position.";
    if (!signature.startsWith("data:image/png;base64,") || signature.length < 100 || signature.length > 360000) return "Sign with your finger or mouse before submitting.";
    for (const code of selected) {
      const kit = kits[code];
      if (clean(kit.kit_number).length < 2 || clean(kit.kit_number).length > 80) return `Enter the kit number for Kit ${code}.`;
      if (!OUTCOMES.includes(kit.outcome)) return `Select an outcome for Kit ${code}.`;
      for (const item of kit.items) {
        if (firstAidQuantity(item.qty_in_kit) === null) return `Enter a whole-number quantity for ${item.ref}; leave blank when none remain.`;
        if (clean(item.expiry_date) && !/^(0[1-9]|1[0-2])\/\d{4}$/.test(clean(item.expiry_date))) return `Use a valid MM/YYYY expiry for ${item.ref}.`;
        if (clean(item.batch_no).length > 80 || (item.batch_not_applicable && clean(item.batch_no))) return `Select N/A or enter a valid batch number for ${item.ref}.`;
      }
    }
    for (const row of actionRows) {
      if (!ISSUES.includes(row.issue) || !ACTIONS.includes(row.action) || !positiveQuantity(row.qty_needed) || clean(row.action_owner).length < 2 || clean(row.action_owner).length > 100 || !firstAidDateISO(row.date_required)) return `Complete the replacement action for ${row.item_ref === "KIT" ? `Kit ${row.kit}` : row.item_ref}: action, positive quantity, owner and required date.`;
    }
    for (const code of selected) {
      if (kits[code].outcome === OUTCOMES[2] && !actionRows.some((row) => row.kit === code && row.action === "restock_ordered")) return `Kit ${code} has items ordered. Select Restock ordered for an item requiring replacement.`;
    }
    if (notes.length > 2000) return "Notes must be 2,000 characters or fewer.";
    return "";
  };
  const submit = async () => {
    const message = validation();
    if (message) { setError(message); return; }
    setSaving(true); setError("");
    try {
      const selected_kits = selected.map((code) => ({
        kit: code, kit_number: clean(kits[code].kit_number), outcome: kits[code].outcome,
        not_used_since_last_check: code === "A" && firstKitUnused,
        items_need_replacing: firstAidKitNeedsReplacing(kits[code], checkDate),
        defect_count: firstAidKitDefects(kits[code], checkDate).length,
        items: kits[code].items.map((item) => ({ ...item, qty_in_kit: String(firstAidQuantity(item.qty_in_kit)), batch_no: clean(item.batch_no), batch_not_applicable: item.batch_not_applicable === true, expiry_date: clean(item.expiry_date) })),
      }));
      const response = await fetch("/api/first-aid-kit-checks", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}`, "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ inventory_revision: 2, check_date: checkDate, next_check_due: nextDue, check_type: checkType, checked_by_name: clean(checkerName), checked_by_position: clean(checkerPosition), selected_kits, restock_register: actionRows.map((row) => ({ kit: row.kit, item_ref: row.item_ref, item: row.item, issue: row.issue, action: row.action, qty_needed: clean(row.qty_needed), action_owner: clean(row.action_owner), date_required: row.date_required })), usage_notes: clean(notes), signature }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The check could not be saved.");
      setSaved(data.check || { check_date: checkDate }); onSubmitted?.(); setIdempotencyKey(newKey());
    } catch (submitError) { setError(submitError.message || "The check could not be saved."); } finally { setSaving(false); }
  };
  if (saved) return <section className="fak fak-complete" aria-live="polite"><style dangerouslySetInnerHTML={{ __html: FAK_CSS }} /><WhsCorporateHeader /><div className="fak-confirm"><CheckCircle2 size={34} /><h2>First aid kit check submitted</h2><p>EC-WHS-FAK-001 Rev 1 record saved for {displayFirstAidDate(saved.check_date || checkDate)}. The Admin Internal Registers first aid kit check register now includes each checked kit.</p><button className="fak-button fak-secondary" type="button" onClick={() => window.print()}><FileDown size={17} /> Print / Save PDF receipt</button></div><WhsCorporateFooter /></section>;
  return <section className={blankPrint ? "fak" : "fak fak-live"} aria-labelledby="fak-title">
    <style dangerouslySetInnerHTML={{ __html: FAK_CSS }} />{!blankPrint && <WhsCorporateHeader />}
    <header className="fak-head"><div><div className="fak-title"><Package size={23} /><h2 id="fak-title">First Aid Kit Checks</h2></div><p className="fak-sub">EC-WHS-FAK-001 · Rev 1 · controlled monthly kit check.</p></div><button className="fak-button fak-secondary no-print" type="button" onClick={() => window.print()}><FileDown size={17} /> Print / Save PDF</button></header>
    {error && <div className="fak-error" role="alert">{error}</div>}
    <section className="fak-section"><h3>1. Check details</h3><div className="fak-body">
      <p className="fak-help">Physically open and check every selected kit. A missing, used, expired or damaged item needs a restock or removal action. Blank quantity means none remains. The next check is automatically due 180 days after the check date.</p>
      <div className="fak-grid">
        <label className="fak-field"><span>Date of check</span><input type="date" value={checkDate} onChange={(event) => setCheckDate(event.target.value)} /><PrintValue value={displayFirstAidDate(checkDate)} /></label>
        <label className="fak-field"><span>Checked by — full name</span><input maxLength={100} value={checkerName} onChange={(event) => setCheckerName(event.target.value)} /><PrintValue value={checkerName} /></label>
        <label className="fak-field"><span>Position</span><input maxLength={100} value={checkerPosition} onChange={(event) => setCheckerPosition(event.target.value)} /><PrintValue value={checkerPosition} /></label>
      </div>
      <fieldset className="fak-picker"><legend>1.1 Identify every kit being checked</legend>{Object.entries(KIT_LABELS).map(([code, label]) => <label key={code} className="fak-kit-toggle"><input type="checkbox" checked={selected.includes(code)} onChange={() => toggle(code)} /><span><b>{firstAidKitClassLabel(code)}</b><small>Show this kit’s controlled contents and kit number.</small></span></label>)}</fieldset>
      {selected.length === 0 && <p className="fak-alert" role="status">No kit selected yet. Select at least one kit to generate its inventory.</p>}
      {selected.length > 0 && <div className="fak-grid" style={{ marginTop: 12 }}>{selected.map((code) => <label className="fak-field" key={code}><span>Kit number (Kit {code})</span><input maxLength={80} value={kits[code].kit_number} onChange={(event) => setKit(code, { kit_number: event.target.value })} /><PrintValue value={kits[code].kit_number} /></label>)}</div>}
      <div className="fak-unused"><label><input type="checkbox" checked={firstKitUnused} disabled={!selected.includes("A")} onChange={(event) => setFirstKitUnused(event.target.checked)} /><span>First kit has not been used since last check</span></label><p>Applies to Kit A only. Record this at the start before checking contents. Still inspect every item, quantity, expiry and condition.</p></div>
      <div className="fak-grid two" style={{ marginTop: 12 }}><label className="fak-field"><span>Check type</span><select value={checkType} onChange={(event) => setCheckType(event.target.value)}><option value="">Select…</option>{CHECK_TYPES.map((type) => <option key={type}>{type}</option>)}</select><PrintValue value={checkType} /></label><label className="fak-field"><span>Next check due — 180 days from check</span><input type="date" readOnly value={nextDue} aria-describedby="fak-next-due-note" /><PrintValue value={displayFirstAidDate(nextDue)} /><span className="fak-date-display" id="fak-next-due-note">{nextDue ? displayFirstAidDate(nextDue) : "Select the date of check"}</span></label></div>
    </div></section>
    {selected.map((code, index) => <section className="fak-section" key={code}><h3>{index + 2}. Kit {code} — {KIT_LABELS[code]}</h3><div className="fak-body"><p className="fak-help">Record quantity (blank = zero), batch N/A where applicable and expiry. Tick only items still in good physical condition. {code === "A" && firstKitUnused ? "First kit reported unused since last check; the full inspection is still required." : "All quantities are compared with the original required contents."}</p><InventoryTable code={code} details={kits[code]} onChange={(itemIndex, patch) => setItem(code, itemIndex, patch)} /><label className="fak-field fak-outcome"><span>Kit {code} outcome</span><select value={kits[code].outcome} onChange={(event) => setKit(code, { outcome: event.target.value })}><option value="">Select…</option>{OUTCOMES.map((outcome) => <option key={outcome}>{outcome}</option>)}</select><PrintValue value={kits[code].outcome} /></label></div></section>)}
    <section className="fak-section"><h3>5. Items expired, missing, used or failed</h3><div className="fak-body">
      <p className="fak-help">This list is generated automatically from the original kit quantities, expiry dates and condition ticks. Items still in good condition and at full quantity are not listed. Select <strong>Used</strong> as the issue when recorded usage accounts for a shortage.</p>
      {defects.length ? <><div className="fak-scroll" tabIndex={0} aria-label="Generated replacement items"><table><caption>Only items requiring replacement or removal</caption><thead><tr><th>Kit</th><th>Ref</th><th>Item</th><th>Required</th><th>Qty in kit</th><th>Issues</th></tr></thead><tbody>{actionRows.filter((row) => !row.kitLevel).map((row) => <tr key={row.key}><td>Kit {row.kit}</td><th scope="row">{row.item_ref}</th><td>{row.item}</td><td>{INVENTORIES[row.kit].find((item) => item.ref === row.item_ref)?.required}</td><td className="fak-defect-qty">{firstAidQuantity(kits[row.kit].items.find((item) => item.ref === row.item_ref)?.qty_in_kit) ?? 0}</td><td>{row.issues.map((issue) => <span key={issue} className="fak-defect-label">{ISSUE_LABELS[issue] || issue}</span>)}<label className="fak-field no-print"><span>Recorded issue</span><select value={row.issue} onChange={(event) => updateAction(row.key, { issue: event.target.value })}>{ISSUES.map((issue) => <option key={issue} value={issue}>{ISSUE_LABELS[issue]}</option>)}</select></label><PrintValue value={ISSUE_LABELS[row.issue]} /></td></tr>)}</tbody></table></div><p className="fak-alert" role="status">{defects.length} item{defects.length === 1 ? " requires" : "s require"} replacement or removal. Complete each generated action below.</p>{actionRows.filter((row) => !row.kitLevel).map((row) => <div key={row.key} className="fak-repair"><div><strong>{row.item_ref} · {row.item}</strong><PrintValue value={`${row.item_ref} · ${row.item}`} /></div><RepairFields action={row} update={(patch) => updateAction(row.key, patch)} /></div>)}</> : <p role="status">No replacement items recorded for the selected kits. Unchecked condition boxes and shortages below the original quantity will appear here automatically.</p>}
      {failedKits.map((code) => { const row = actionRows.find((item) => item.kitLevel && item.kit === code); return <div key={row.key} className="fak-repair fak-kit-removal"><div><strong>Kit {code} failed — remove from service</strong><PrintValue value={`Kit ${code} failed — remove from service`} /></div><RepairFields action={row} update={(patch) => updateAction(row.key, patch)} /></div>; })}
      <label className="fak-field"><span>Notes — recent first aid use or linked incidents</span><textarea value={notes} maxLength={2000} onChange={(event) => setNotes(event.target.value)} placeholder="Cross-reference the incident report number if applicable." /><PrintValue value={notes} /></label>
    </div></section>
    <section className="fak-section"><h3>6. Sign-off</h3><div className="fak-body"><p className="fak-help">Sign with your finger or mouse to confirm you physically opened and checked every selected kit.</p><SignaturePad value={signature} onChange={setSignature} label="Signature — sign with your finger or mouse" /><p className="fak-alert">Kit removed from service? Tag it and remove it from the vehicle or wall station immediately. A vehicle cannot mobilise without a serviceable kit.</p><div className="fak-submit no-print"><button className="fak-button fak-secondary" type="button" onClick={() => window.print()}><FileDown size={17} /> Print / Save PDF</button><button className="fak-button" type="button" disabled={saving} onClick={submit}>{saving ? "Submitting…" : <><Send size={17} /> Submit check</>}</button></div></div></section>
    <WhsCorporateFooter />
  </section>;
}
