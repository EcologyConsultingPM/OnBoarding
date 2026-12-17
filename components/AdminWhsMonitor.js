"use client";

import WhsComplianceDashboard from "./WhsComplianceDashboard";
import styles from "./WhsAuditFixes.module.css";

// Admin WHS monitoring is one register. The register owns its source reads,
// filters, audit modal, First Aid checks and cross-dashboard refresh signals.
export default function AdminWhsMonitor() {
  return <div className={styles.root}><WhsComplianceDashboard /></div>;
}
