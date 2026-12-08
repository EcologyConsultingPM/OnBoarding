import styles from "./WhsCorporateBrand.module.css";

// Branding is intentionally limited to WHS & EC Forms; it contains no record data.
export function WhsCorporateHeader() {
  return <header className={styles.header}>
    <img src="/logo.png" alt="Ecology Consulting" className={styles.logo} />
    <div className={styles.identity}>Ecology Consulting Pty Ltd<br /><span>ecologyconsulting.au &nbsp;|&nbsp; ABN 68 647 633 163</span></div>
  </header>;
}
export function WhsCorporateFooter() {
  return <footer className={styles.footer}>
    34 Atchison St, Wollongong NSW 2500 &nbsp;|&nbsp; 42 Goulburn St, Crookwell NSW 2583 &nbsp;|&nbsp; 473 Townsend St, Albury NSW 2640
  </footer>;
}
