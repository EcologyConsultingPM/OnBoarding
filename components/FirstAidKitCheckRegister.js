"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { firstAidKitClassLabel } from "../lib/firstAidKitChecks.mjs";
import styles from "./AdminInternalRegisters.module.css";

const PAGE_SIZE = 25;
const FILTERS = [{ value: "all", label: "All kit checks" }, { value: "yes", label: "Items need replacing — Yes" }, { value: "no", label: "Items need replacing — No" }];
const dateLabel = (date) => date ? new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney" }) : "—";

export default function FirstAidKitCheckRegister({ token }) {
  const id = useId();
  const [filter, setFilter] = useState("all");
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastRefresh, setLastRefresh] = useState(null);
  const request = useRef(0);
  const mounted = useRef(true);

  const load = useCallback(async (signal) => {
    const current = ++request.current;
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ entity: "fak_checks", limit: String(PAGE_SIZE), offset: String(offset), needsReplacing: filter });
      const response = await fetch(`/api/internal-registers?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "The First Aid kit check register could not be loaded.");
      if (!mounted.current || current !== request.current) return;
      if (!Array.isArray(data?.rows) || data.rows.length > PAGE_SIZE || !Number.isInteger(data.total) || data.total < 0 || typeof data.hasMore !== "boolean") throw new Error("The First Aid register response was incomplete. Refresh to retry.");
      if (data.rows.some((row) => !["A", "B", "C"].includes(row.kit_class) || typeof row.items_need_replacing !== "boolean" || !row.checked_by_name || !row.kit_number)) throw new Error("A First Aid register row is invalid. No partial register is shown.");
      setRows(data.rows); setTotal(data.total); setHasMore(data.hasMore); setLastRefresh(new Date());
    } catch (failure) {
      if (mounted.current && current === request.current && failure.name !== "AbortError") { setRows([]); setTotal(0); setHasMore(false); setError(failure.message || "The First Aid kit check register could not be loaded."); }
    } finally { if (mounted.current && current === request.current) setLoading(false); }
  }, [filter, offset, token]);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    load(controller.signal);
    return () => { mounted.current = false; request.current += 1; controller.abort(); };
  }, [load]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") load();
    };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 60000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [load]);

  return <section aria-label="First Aid kit check register">
    <div className={styles.headingRow}><div><h3>First Aid Kit Check Register</h3><p className={styles.asOf}>As of {(lastRefresh || new Date()).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" })} (Australia/Sydney)</p></div><div className={`${styles.actions} ${styles.noPrint}`}><button type="button" disabled={loading} onClick={() => load()}>{loading ? "Loading…" : "Refresh"}</button><button type="button" disabled={loading || !rows.length} onClick={() => window.print()}>Print current view</button></div></div>
    <p className={styles.guidance}>Each signed First Aid kit check automatically adds one row per checked kit. Items need replacing: <strong className={styles.replacementYes}>Yes — red</strong> for expired, missing/variance, used or bad-condition items; <strong className={styles.replacementNo}>No — green</strong> when no replacement is required. Signed checks appear automatically; this view refreshes every minute and when the Admin tab regains focus.</p>
    <div className={`${styles.toolbar} ${styles.noPrint}`}><label className={styles.filterField} htmlFor={`${id}-replacement`}>Items need replacing<select id={`${id}-replacement`} value={filter} disabled={loading} onChange={(event) => { setFilter(event.target.value); setOffset(0); }}>{FILTERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label></div>
    {loading && <p className={styles.loadState} role="status">Loading signed First Aid kit checks…</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!loading && !error && !rows.length && <p className={styles.empty} role="status">No kit checks match this filter. Signed checks submitted through Staff Portal WHS &amp; EC First Aid Kit Checks appear here automatically.</p>}
    {rows.length > 0 && <div className={styles.tableScroll} role="region" aria-label="First Aid kit check register table" tabIndex={0}><table className={styles.table}><caption>Completed first aid kit checks · newest first</caption><thead><tr><th scope="col">Kit class</th><th scope="col">Staff member who completed checklist</th><th scope="col">Date checked</th><th scope="col">Kit number</th><th scope="col">Items need replacing</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><th scope="row">{firstAidKitClassLabel(row.kit_class)}</th><td>{row.checked_by_name}</td><td>{dateLabel(row.check_date)}<small className={styles.replacementMeta}>Next check due: {dateLabel(row.next_check_due)}</small></td><td>{row.kit_number}</td><td><strong className={row.items_need_replacing ? styles.replacementYes : styles.replacementNo}>{row.items_need_replacing ? "Yes" : "No"}</strong>{row.items_need_replacing && row.defect_count > 0 && <small className={styles.replacementMeta}>{row.defect_count} item{row.defect_count === 1 ? "" : "s"} to replace or remove</small>}</td></tr>)}</tbody></table></div>}
    {!loading && !error && <p className={styles.selectedCount} role="status">{total} kit record{total === 1 ? "" : "s"} · {FILTERS.find((item) => item.value === filter)?.label}{rows.length > 1 ? ` · Showing ${offset + 1}–${offset + rows.length}` : ""}</p>}
    {(offset > 0 || hasMore) && <nav className={`${styles.pagination} ${styles.noPrint}`} aria-label="First Aid register pages"><button type="button" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Previous</button><span>Page {Math.floor(offset / PAGE_SIZE) + 1}</span><button type="button" disabled={loading || !hasMore} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</button></nav>}
    <p className={styles.printNote}>Only the current filtered page is printed. Checker name, check date and kit number come from the submitted signed record.</p>
  </section>;
}
