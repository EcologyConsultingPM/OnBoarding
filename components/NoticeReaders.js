"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Eye, X } from "lucide-react";
import styles from "./NoticeReaders.module.css";

const EMPTY = { open: false, status: "idle", readers: [], hasMore: false, nextOffset: null, namesUnavailable: false };

export default function NoticeReaders({ noticeId, count, actorId, token, noticeTitle }) {
  const id = useId();
  const scope = JSON.stringify([noticeId, actorId, token]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [state, setState] = useState({ ...EMPTY, scope });
  const [position, setPosition] = useState({ left: 8, top: 8, width: 320, maxHeight: 360 });
  const trigger = useRef(null), panel = useRef(null);
  const hoverTimer = useRef(null), leaveTimer = useRef(null), controller = useRef(null);
  const generation = useRef(0), active = useRef(false), busy = useRef(false), skipFocus = useRef(false);
  const view = state.scope === scope ? state : EMPTY;

  function clearTimers() {
    clearTimeout(hoverTimer.current); clearTimeout(leaveTimer.current);
    hoverTimer.current = null; leaveTimer.current = null;
  }
  function invalidate() {
    clearTimers(); generation.current += 1; controller.current?.abort();
    controller.current = null; active.current = false; busy.current = false;
  }
  function close() {
    invalidate(); setState({ ...EMPTY, scope });
  }
  function place() {
    if (!trigger.current) return;
    const box = trigger.current.getBoundingClientRect();
    const width = Math.max(1, Math.min(320, window.innerWidth - 16));
    const maxHeight = Math.max(1, Math.min(360, window.innerHeight - 16));
    const left = Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8));
    const preferred = box.bottom + 6 + maxHeight <= window.innerHeight - 8 ? box.bottom + 6 : box.top - maxHeight - 6;
    setPosition({ left, top: Math.max(8, Math.min(preferred, window.innerHeight - maxHeight - 8)), width, maxHeight });
  }
  async function load(offset = 0, append = false) {
    if (!token || !actorId || !noticeId || currentScope.current !== scope || busy.current) return;
    controller.current?.abort();
    const abort = new AbortController(); controller.current = abort;
    const requestGeneration = ++generation.current; busy.current = true;
    setState(previous => ({ ...(append && previous.scope === scope ? previous : EMPTY), scope, open: true, status: append ? "more" : "loading" }));
    try {
      const response = await fetch(`/api/notices/${encodeURIComponent(noticeId)}/readers?offset=${offset}`, {
        method: "GET", headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: abort.signal,
      });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.readers)) throw new Error("Readers unavailable");
      if (abort.signal.aborted || currentScope.current !== scope || generation.current !== requestGeneration || !active.current) return;
      // Render only the safe projection, even if an unexpected response adds fields.
      const readers = data.readers.map(reader => ({ name: typeof reader.name === "string" && !reader.name.includes("@") && !/[0-9a-f]{8}-[0-9a-f-]{27}/i.test(reader.name) ? reader.name.slice(0, 120) : null, read_at: reader.read_at }));
      setState(previous => ({ scope, open: true, status: "ready", readers: [...(append && previous.scope === scope ? previous.readers : []), ...readers], hasMore: data.hasMore === true, nextOffset: Number.isInteger(data.nextOffset) ? data.nextOffset : null, namesUnavailable: data.namesUnavailable === true || (append && previous.namesUnavailable) }));
    } catch {
      if (abort.signal.aborted || currentScope.current !== scope || generation.current !== requestGeneration || !active.current) return;
      setState(previous => ({ ...previous, scope, open: true, status: append ? "moreError" : "error" }));
    } finally {
      if (generation.current === requestGeneration) busy.current = false;
    }
  }
  function open() {
    clearTimers();
    if (currentScope.current !== scope || !actorId || !token) return;
    place();
    if (active.current && state.scope === scope) return;
    active.current = true; load();
  }
  function delay(event) {
    if (event?.pointerType === "touch") return;
    clearTimeout(leaveTimer.current);
    if (!active.current && hoverTimer.current === null) hoverTimer.current = setTimeout(() => { hoverTimer.current = null; open(); }, 1000);
  }
  function leave() {
    clearTimeout(hoverTimer.current); hoverTimer.current = null;
    if (active.current) { clearTimeout(leaveTimer.current); leaveTimer.current = setTimeout(close, 160); }
  }
  function inside(target) { return target && (trigger.current?.contains(target) || panel.current?.contains(target)); }
  function blur(event) { if (!inside(event.relatedTarget)) close(); }
  function escape(event) {
    if (event.key !== "Escape") return;
    event.preventDefault(); close();
    if (document.activeElement !== trigger.current) { skipFocus.current = true; trigger.current?.focus(); skipFocus.current = false; }
  }

  useEffect(() => {
    invalidate(); setState({ ...EMPTY, scope });
    return invalidate;
  }, [scope]);

  useEffect(() => {
    if (!view.open) return;
    const outside = event => { if (!inside(event.target)) close(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [view.open, scope]);

  const loading = view.status === "loading";
  const failed = view.status === "error";
  const moreFailed = view.status === "moreError";
  const popup = view.open ? (
    <section ref={panel} id={id} role="dialog" aria-label="Notice readers" className={styles.panel} style={position}
      onPointerEnter={() => clearTimeout(leaveTimer.current)} onPointerLeave={leave}
      onFocus={() => clearTimeout(leaveTimer.current)} onBlur={blur}>
      <header className={styles.header}><strong>Notice readers</strong><button type="button" className={styles.close} onClick={close} aria-label="Close notice readers"><X size={14} /></button></header>
      <div aria-live="polite" aria-busy={loading || view.status === "more"}>
        {loading ? <p>Loading readers…</p> : null}
        {failed ? <p role="alert">Could not load notice readers. <button type="button" className={styles.action} onClick={() => load()}>Retry</button></p> : null}
        {!loading && !failed && view.readers.length === 0 ? <p>{count > 0 ? "No reader records returned; the seen count may have changed." : "No recorded readers yet."}</p> : null}
        {view.readers.length > 0 ? <ul className={styles.list}>{view.readers.map((reader, index) => (
          <li key={index}><strong>{reader.name || "Name unavailable"}</strong><span>{reader.read_at && Number.isFinite(Date.parse(reader.read_at)) ? `Recorded ${new Date(reader.read_at).toLocaleString("en-AU")}` : "Read time unavailable"}</span></li>
        ))}</ul> : null}
        {view.namesUnavailable ? <p>Reader names are temporarily unavailable. <button type="button" className={styles.action} disabled={busy.current} onClick={() => load()}>Retry names</button></p> : null}
        {view.hasMore ? <p className={styles.partial}>Showing {view.readers.length} recorded readers; more records are not shown yet.</p> : null}
        {moreFailed ? <p role="alert">Could not load more readers. The list above is partial.</p> : null}
        {view.hasMore && view.nextOffset !== null ? <button type="button" className={styles.action} disabled={view.status === "more"} onClick={() => load(view.nextOffset, true)}>{view.status === "more" ? "Loading more…" : moreFailed ? "Retry more readers" : "Load more readers"}</button> : null}
        {view.hasMore && view.nextOffset === null ? <p>The reader page limit has been reached; this list is partial.</p> : null}
      </div>
      <p className={styles.caveat}>Includes historical automatic receipts; a recorded receipt is not proof of understanding.</p>
    </section>
  ) : null;

  return <>
    <button ref={trigger} type="button" className={styles.trigger} aria-haspopup="dialog" aria-expanded={view.open} aria-controls={view.open ? id : undefined}
      aria-label={`Show readers for ${noticeTitle || "this notice"}: ${count} seen`} title="Includes historical automatic receipts; future receipts use Mark as seen."
      onPointerEnter={delay} onPointerLeave={leave} onClick={open}
      onFocus={() => { if (!skipFocus.current) delay(); }} onBlur={blur}
      onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } }}>
      <Eye size={12} aria-hidden="true" /> {count} seen
    </button>
    {popup && typeof document !== "undefined" ? createPortal(popup, document.body) : null}
  </>;
}
