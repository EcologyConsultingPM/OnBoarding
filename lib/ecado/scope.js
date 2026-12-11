const text = (value) => String(value ?? "").trim();

export function currentProject(project) {
  return !project?.deletedAt && !project?._raw?.deleted_at && text(project?.status).toLowerCase() === "active";
}

/** Exact ID, reference or full name only; duplicate names are never guessed. */
export function resolveProject(snapshot, reference) {
  if (typeof reference !== "string" || !reference.trim() || reference.length > 280) return { error: "Enter an exact current project ID or full name.", status: 400 };
  const input = reference.trim();
  const projects = (snapshot.feeds.projects?.rows ?? []).filter(currentProject);
  const byId = projects.find((project) => text(project.id) === input);
  if (byId) return { project: byId };
  const matches = projects.filter((project) => [project.ref, project.name].some((value) => text(value) && text(value).toLowerCase() === input.toLowerCase()));
  if (matches.length > 1) return { error: "This name matches more than one current project. Enter its exact project ID.", status: 409 };
  if (matches.length === 1) return { project: matches[0] };
  const gap = snapshot.feeds.projects?.gap;
  return { error: gap && gap.reason !== "stale" ? "The current project register could not be read. Project selection is unavailable." : "No current project matches that exact ID or full name.", status: gap && gap.reason !== "stale" ? 503 : 404 };
}

export function scopeSnapshot(snapshot, project) {
  const id = text(project.id);
  const staffIds = new Set();
  for (const name of ["activities", "allocations"]) {
    for (const row of snapshot.feeds[name]?.rows ?? []) {
      if (text(row.projectId) !== id) continue;
      for (const person of [row.assignedTo, row.staffEmail, ...(row.assignees ?? [])]) if (person) staffIds.add(person);
    }
  }
  for (const row of snapshot.feeds.capacity?.rows ?? []) if (row.projectIds?.includes(id)) staffIds.add(row.staffEmail);
  const feeds = {};
  for (const [name, feed] of Object.entries(snapshot.feeds)) {
    let rows = feed.rows ?? [];
    if (name === "projects") rows = [project];
    else if (["activities", "allocations", "deliverables", "finances", "serviceRequests"].includes(name)) rows = rows.filter((row) => text(row.projectId) === id);
    else if (["leave", "capacity", "certifications"].includes(name)) rows = rows.filter((row) => staffIds.has(row.staffEmail));
    else rows = []; // Unlinked company-wide records must not appear as project facts.
    feeds[name] = { ...feed, rows };
  }
  return { ...snapshot, feeds, scope: { projectId: id, name: project.name, capacityBasis: "Team members' total portfolio workload, not just this project's hours." } };
}
