import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { STANDARD_WORK_CATEGORIES } from '../lib/projectWorkCategories.js';
import { activityDetail, activityHours, wbsForDeliverable, ECOLOGICAL_WBS } from '../lib/ecologicalWbs.js';

// Run the real route against local query doubles only; historical rows and
// templates are snapshots, never external database calls.
const source = await readFile(new URL('../app/api/projects/[projectId]/deliverables/route.js', import.meta.url), 'utf8');
const stripped = source.replace(/^import[\s\S]*?;\s*$/gm, '').replace(/export /g, '');
const projectId = '00000000-0000-4000-8000-000000000001';
const templateId = '00000000-0000-4000-8000-000000000002';
const actorId = '00000000-0000-4000-8000-000000000003';
const deliverableId = '00000000-0000-4000-8000-000000000004';
let template, writes, oldRecords;
function reset(activities, code = 'CUSTOM') {
  template = { id: templateId, code, name: 'Custom deliverable', standard_activities: activities };
  writes = [];
  oldRecords = { deliverables: [{ id: 'old-deliverable', title: 'Already saved' }], activities: [{ id: 'old-activity', task_category: 'Legacy old category' }] };
}
const admin = { from(table) {
  let payload;
  const q = {
    select() { return q; }, eq() { return q; },
    maybeSingle() { return Promise.resolve({ data: table === 'deliverable_templates' ? template : null, error: null }); },
    insert(data) { payload = data; writes.push({ table, data }); return q; },
    single() { return Promise.resolve({ data: { id: deliverableId, ...payload }, error: null }); },
    then(resolve, reject) { return Promise.resolve({ data: payload, error: null }).then(resolve, reject); },
  };
  return q;
} };
let access = { admin, user: { id: actorId }, isAdmin: true };
const context = vm.createContext({ Response, Date, console, STANDARD_WORK_CATEGORIES, activityDetail, activityHours, wbsForDeliverable, requireSession: async () => access, serverError: (error) => { throw error; } });
vm.runInContext(stripped + '\nthis.post = POST;', context);
const invoke = (body = { templateId }) => context.post({ json: async () => body }, { params: { projectId } });

for (const invalid of [undefined, null, '', '  ', 'Travel', 'desktop research / assessment', 12]) {
  reset([{ title: 'Valid first', category: 'Reporting' }, { title: 'Invalid second', category: invalid }]);
  const before = JSON.stringify({ template, oldRecords });
  const response = await invoke();
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /activity row 2.*blank or nonstandard category.*Update the template.*standard work categories/i);
  assert.equal(writes.length, 0, `No deliverable or activity can be written for ${String(invalid)}`);
  assert.equal(JSON.stringify({ template, oldRecords }), before, 'Old records and templates remain untouched');
}
reset([{ title: 'Blank', category: '' }, null, { title: 'Legacy', category: 'Old category' }]);
let response = await invoke();
assert.equal(response.status, 400);
assert.match((await response.json()).error, /rows 1, 2, 3/);
assert.equal(writes.length, 0);
reset([{ title: 'One', category: 'WHS/Field plan', defaultHours: 2 }, { title: 'Two', category: 'Reporting' }]);
response = await invoke();
assert.equal(response.status, 201); assert.equal(writes.length, 2);
assert.equal(writes[0].table, 'project_deliverables');
assert.equal(writes[1].table, 'project_activities');
assert.deepEqual(Array.from(writes[1].data, (r) => r.task_category), ['WHS/Field plan', 'Reporting']);
assert(writes[1].data.every((r) => r.deliverable_id === deliverableId));
// Controlled core WBS overrides obsolete database fallback and stays valid.
reset([{ title: 'Old', category: 'Bad old category' }], 'MEMO');
response = await invoke(); assert.equal(response.status, 201);
assert.equal(writes[1].data.length, ECOLOGICAL_WBS.MEMO.length);
assert(writes[1].data.every((r) => STANDARD_WORK_CATEGORIES.includes(r.task_category)));
// A manual deliverable is not a generated activity and is unaffected.
reset([]);
response = await invoke({ title: 'Manual deliverable' });
assert.equal(response.status, 201); assert.equal(writes.length, 1); assert.equal(writes[0].table, 'project_deliverables');
access = { ...access, isAdmin: false };
reset([{ category: 'Reporting' }]); response = await invoke(); assert.equal(response.status, 403); assert.equal(writes.length, 0);
console.log('Quick Add standard categories passed (offline): controlled and custom WBS, invalid late/blank categories rejected before writes, existing records preserved.');
