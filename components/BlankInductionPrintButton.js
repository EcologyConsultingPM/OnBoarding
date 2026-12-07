"use client";

import { useState } from "react";
import { FileText } from "lucide-react";
import { blankInductionContent, buildBlankInductionHtml } from "../lib/blankInductionPrint.mjs";

export default function BlankInductionPrintButton({ phases }) {
  const [error, setError] = useState("");
  const { isDraft } = blankInductionContent(phases);
  const openPreview = () => {
    setError("");
    const popup = window.open("", "_blank");
    if (!popup) {
      setError("Allow pop-ups to open the blank checklist preview.");
      return;
    }
    try {
      const logo = new URL("/logo.png", window.location.origin).href;
      popup.document.open();
      popup.document.write(buildBlankInductionHtml(phases, logo));
      popup.document.close();
      popup.document.getElementById("print-button").addEventListener("click", () => popup.print());
      popup.focus();
    } catch {
      popup.close();
      setError("Couldn't open the blank checklist preview. Please try again.");
    }
  };
  return (
    <section aria-label="Blank staff induction checklist" style={{ background:"#fff", border:"1px solid #cdd5db", borderLeft:"4px solid #2f7d3f", borderRadius:8, padding:"16px 18px", marginBottom:18 }}>
      <h3 style={{ color:"#244c32", margin:"0 0 6px", fontSize:16 }}>Blank staff induction checklist</h3>
      <p style={{ color:"#44574c", margin:"0 0 12px", fontSize:13, lineHeight:1.45 }}>
        {isDraft ? "No shared checklist steps are configured. Open a proposed draft for review; it is not an approved or completed checklist." : "Open a blank copy of the current shared checklist. Staff progress and personal details are not included."}
      </p>
      <button type="button" onClick={openPreview} style={{ display:"inline-flex", alignItems:"center", gap:7, background:"#2f7d3f", color:"#fff", border:"1px solid #2f7d3f", borderRadius:5, padding:"9px 12px", fontWeight:700, cursor:"pointer" }}><FileText size={15} /> Preview / Print blank checklist</button>
      {error && <p role="alert" style={{ color:"#8b3029", margin:"10px 0 0", fontSize:13 }}>{error}</p>}
    </section>
  );
}
