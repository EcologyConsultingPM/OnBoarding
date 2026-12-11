export const PROJECT_SOURCES_CHANGED = "ec:project-sources-changed";

// Signal freshness only: never store activity records, staff details or drafts.
export function signalProjectSourceChange(url) {
  if (typeof window === "undefined") return;
  const projectId = String(url || "").match(/\/api\/projects\/([^/?]+)/)?.[1] || null;
  const detail = { projectId, changedAt: Date.now() };
  window.dispatchEvent(new CustomEvent(PROJECT_SOURCES_CHANGED, { detail }));
  try {
    window.localStorage.setItem(PROJECT_SOURCES_CHANGED, JSON.stringify({ ...detail, nonce: Math.random().toString(36).slice(2) }));
  } catch {
    // Same-tab refresh still works when browser storage is unavailable.
  }
}

// Reconcile mounted views without claiming a realtime subscription. A trailing
// refresh coalesces focus/source bursts, and the visible-only timer also covers
// changes from another device (which cannot receive browser-local signals).
export function subscribeProjectSourceRefresh(refresh) {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  let lastRefresh = 0;
  let pendingTimer = null;
  let disposed = false;
  const run = () => {
    pendingTimer = null;
    if (disposed || document.visibilityState !== "visible") return;
    lastRefresh = Date.now();
    refresh();
  };
  const request = () => {
    if (disposed || document.visibilityState !== "visible" || pendingTimer !== null) return;
    const wait = 750 - (Date.now() - lastRefresh);
    if (wait > 0) pendingTimer = window.setTimeout(run, wait);
    else run();
  };
  const storage = (event) => { if (event.key === PROJECT_SOURCES_CHANGED) request(); };
  window.addEventListener(PROJECT_SOURCES_CHANGED, request);
  window.addEventListener("storage", storage);
  window.addEventListener("focus", request);
  document.addEventListener("visibilitychange", request);
  const timer = window.setInterval(request, 60000);
  return () => {
    disposed = true;
    if (pendingTimer !== null) window.clearTimeout(pendingTimer);
    window.clearInterval(timer);
    window.removeEventListener(PROJECT_SOURCES_CHANGED, request);
    window.removeEventListener("storage", storage);
    window.removeEventListener("focus", request);
    document.removeEventListener("visibilitychange", request);
  };
}
