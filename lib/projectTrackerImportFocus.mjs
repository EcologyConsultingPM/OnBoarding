// Bring the inline importer into view after React mounts it. Older test DOMs
// and server rendering do not provide either browser method.
export function openTrackerImportSection(section) {
  if (!section) return;
  section.focus?.({ preventScroll: true });
  section.scrollIntoView?.({ block: "start", behavior: "smooth" });
}
