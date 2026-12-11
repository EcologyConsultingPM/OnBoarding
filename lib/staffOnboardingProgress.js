const PAGE_SIZE = 500;
async function readPages(makeQuery) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await makeQuery().range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Onboarding progress could not be measured: ${error.message}`);
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

export function projectOnboardingProgress(directory, items, progress) {
  const eligible = new Set(items.map((item) => item.id));
  const completed = new Map();
  for (const row of progress) {
    if (row.done !== true || !eligible.has(row.item_id)) continue;
    if (!completed.has(row.user_id)) completed.set(row.user_id, new Set());
    completed.get(row.user_id).add(row.item_id);
  }
  return directory.map((person) => {
    const total = eligible.size;
    const done = completed.get(person.id)?.size || 0;
    return { ...person, done, total, percent: total ? Math.round(done * 100 / total) : 0, progressMeasured: true };
  });
}

export async function listStaffOnboardingProgress(admin, directory) {
  // Match fetchWorkbook's phase -> section -> checklist structure, not L&D topics.
  const phases = await readPages(() => admin.from("phases").select("id").order("id"));
  const sections = await readPages(() => admin.from("sections").select("id,phase_id").order("id"));
  const phaseIds = new Set(phases.map((phase) => phase.id));
  const sectionIds = new Set(sections.filter((section) => phaseIds.has(section.phase_id)).map((section) => section.id));
  const allItems = await readPages(() => admin.from("checklist_items").select("id,section_id").order("id"));
  const items = allItems.filter((item) => sectionIds.has(item.section_id));
  const progress = [];
  for (let offset = 0; offset < directory.length; offset += 200) {
    const userIds = directory.slice(offset, offset + 200).map((person) => person.id);
    progress.push(...await readPages(() => admin.from("staff_progress").select("user_id,item_id,done")
      .in("user_id", userIds).eq("done", true).order("user_id").order("item_id")));
  }
  return projectOnboardingProgress(directory, items, progress);
}
