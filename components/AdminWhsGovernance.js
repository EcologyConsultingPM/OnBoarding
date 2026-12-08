import { useEffect, useState } from "react";
import { ClipboardCheck, FileCheck2, ShieldCheck } from "lucide-react";
import AdminWhsMonitor from "./AdminWhsMonitor";
import AdminStaffInduction from "./AdminStaffInduction";
import InternalGovernance from "./InternalGovernance";
import BiologicalHazardRegister from "./BiologicalHazardRegister";
import AdminWhsMasterCatalogue from "./AdminWhsMasterCatalogue";

// EC WHS & Forms contains safety monitoring, induction and internal governance.
// Regulatory Watch is deliberately a separate Admin Portal domain.
export default function AdminWhsGovernance({ onToast, initialSubdomain = "monitor" }) {
  const [subdomain, setSubdomain] = useState(initialSubdomain);
  const [inductionDirty, setInductionDirty] = useState(false);
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("whsView");
    if (requested === "biological" || requested === "induction") setSubdomain(requested);
  }, []);

  const changeSubdomain = (next) => {
    if (subdomain === "induction" && next !== "induction" && inductionDirty &&
        !window.confirm("You have unsaved induction changes. Leave without saving?")) return;
    if (next !== "induction") setInductionDirty(false);
    setSubdomain(next);
  };

  return (
    <section className="whs-domain">
      <div className="whs-domain-tabs" style={{ flexWrap: "wrap" }} role="tablist" aria-label="EC WHS and Forms areas">
        <button role="tab" aria-selected={subdomain === "monitor"} className={subdomain === "monitor" ? "selected" : ""} onClick={() => changeSubdomain("monitor")}><ShieldCheck size={14} /> WHS &amp; Compliance</button>
        <button role="tab" aria-selected={subdomain === "induction"} className={subdomain === "induction" ? "selected" : ""} onClick={() => changeSubdomain("induction")}><ClipboardCheck size={14} /> EC WHS &amp; Forms</button>
        <button role="tab" aria-selected={subdomain === "governance"} className={subdomain === "governance" ? "selected" : ""} onClick={() => changeSubdomain("governance")}><FileCheck2 size={14} /> Internal Governance</button>
        <button role="tab" aria-selected={subdomain === "biological"} className={subdomain === "biological" ? "selected" : ""} onClick={() => changeSubdomain("biological")}><ShieldCheck size={14} /> Biological Register</button>
      </div>
      {subdomain === "induction" ? <><AdminWhsMasterCatalogue /><AdminStaffInduction onDirtyChange={setInductionDirty} /></> : subdomain === "biological" ? <BiologicalHazardRegister audience="admin" onToast={onToast} /> : subdomain === "governance" ? <InternalGovernance isAdmin={true} onToast={onToast} /> : <AdminWhsMonitor />}
    </section>
  );
}
