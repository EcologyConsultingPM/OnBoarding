import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as imports from '../lib/projectTimesheetImport.js';
import * as periods from '../lib/projectBudgetPeriods.js';

const source = await readFile(new URL('../app/api/admin/project-tracker-timesheet-import/route.js', import.meta.url), 'utf8');
const stripped = source.replace(/^import[\s\S]*?;\s*$/gm, '').replace(/export /g, '');
const context = vm.createContext({ ...imports, ...periods, Date, Response, console });
vm.runInContext(stripped + '\nthis.helpers={unassignedRowsError,normaliseRow,buildPreview};', context);
let row = context.helpers.normaliseRow({ hours: 7.5, km: 'invalid' }, 0);
assert.equal(row.invalidKm, true); assert.equal(row.km, 'invalid');
row = context.helpers.normaliseRow(row, 0);
assert.equal(row.invalidKm, true, 'Repeated previews must not turn an invalid kilometre cell into an allowed blank.');
assert.equal(row.budgetAssignment, 'unassigned');
assert.equal(row.budgetSourceId, null); assert.equal(row.budgetAllocationId, null);
assert.equal(context.helpers.unassignedRowsError([{ budgetAssignment: null, budgetSourceId: null, budgetAllocationId: null }]), '');
for (const invalid of [{ budgetAssignment: 'assigned' }, { budgetSourceId: 'old' }, { budgetAllocationId: 'old', budgetAssignment: 'unassigned' }]) {
  assert.match(context.helpers.unassignedRowsError([invalid]), /must be unassigned/);
}
console.log('Weekly import preview passed: unassigned-only payloads and persistent invalid-cell guards.');
