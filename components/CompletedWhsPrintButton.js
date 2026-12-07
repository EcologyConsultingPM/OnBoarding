"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { buildCompletedWhsPrintHtml } from "../lib/completedWhsPrint";

// The popup is opened directly from the click (before any GET), preventing
// popup blockers and keeping the portal and other records out of the document.
export default function CompletedWhsPrintButton({ record, recordUrl, token, label = "Print / Save PDF" }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const print = async () => {
    setError("");
    const popup = window.open("", "_blank");
    if (!popup) { setError("Allow pop-ups to print or save this record as PDF."); return; }
    popup.opener = null;
    setBusy(true);
    try {
      let saved = record;
      if (recordUrl) {
        const response = await fetch(recordUrl, { method: "GET", headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "The saved record could not be loaded.");
        saved = body.record;
      }
      const html = buildCompletedWhsPrintHtml(saved);
      popup.document.open(); popup.document.write(html); popup.document.close();
      const images = Array.from(popup.document.images);
      await Promise.all(images.map(img => new Promise((resolve, reject) => {
        const check = () => img.naturalWidth > 0 ? resolve() : reject(new Error("A stored image could not be loaded. Nothing was printed; try again or contact the WHS administrator."));
        if (img.complete) return check();
        const timer = window.setTimeout(() => reject(new Error("A stored image timed out. Nothing was printed; try again.")), 15000);
        img.onload = () => { window.clearTimeout(timer); check(); };
        img.onerror = () => { window.clearTimeout(timer); check(); };
      })));
      if (popup.document.fonts?.ready) await popup.document.fonts.ready;
      popup.focus(); popup.print();
    } catch (failure) {
      popup.close();
      setError(failure.message || "The saved record could not be printed.");
    } finally { setBusy(false); }
  };
  return <span className="completed-whs-print" style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
    <button type="button" className="wcd-audit-btn" disabled={busy} onClick={print}><Printer size={13} /> {busy ? "Preparing…" : label}</button>
    {error ? <span role="alert" style={{ color: "#9c3029", fontSize: 12, maxWidth: 280 }}>{error}</span> : null}
  </span>;
}
