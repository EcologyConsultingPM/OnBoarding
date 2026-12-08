import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import template, { STAFF_INDUCTION_TEMPLATE } from '../lib/staffInductionTemplate.mjs';

const digest = (value) => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
const keysAre = (object, keys) => assert.deepEqual(Object.keys(object).sort(), [...keys].sort());
const titles = (nodes) => nodes.map((node) => node.title);

assert.strictEqual(template, STAFF_INDUCTION_TEMPLATE);
keysAre(template, ['id', 'title', 'phases']);
assert.equal(template.title, 'New Employee Onboarding Workbook');
assert.deepEqual(titles(template.phases), [
  'Getting Started', 'Day 1', 'Week 1', 'Contacts & Links', '30 / 60 / 90 Reviews',
]);
assert.deepEqual(template.phases.map((phase) => phase.subtitle), [
  'Before day one', 'First-day essentials', 'Settling in',
  'Who to ask, where to look', 'Structured check-ins across the first three months',
]);
assert.deepEqual(template.phases.map((phase) => titles(phase.sections)), [
  ['Employee Details', 'Pre-Commencement Checklist'],
  ['People & Culture', 'IT & Systems', 'WHS'],
  ['Week 1'],
  ['Key Contacts', 'Important Links'],
  ['30 Day Review', '60 Day Review', '90 Day Review'],
]);
for (const phase of template.phases) keysAre(phase, ['id', 'title', 'subtitle', 'sections']);
const sections = template.phases.flatMap((phase) => phase.sections);
assert.equal(sections.length, 11);
for (const section of sections) keysAre(section, ['id', 'title', 'items']);
assert.deepEqual(sections.map((section) => titles(section.items)), [
  ['Employee name', 'Position', 'Manager', 'Buddy / mentor', 'Start date'],
  ['Employment contract', 'Position description', 'Welcome email', 'Laptop issued', 'Microsoft 365 access', 'Payroll setup'],
  ['Meet manager', 'Meet team', 'Office tour', 'Company values', 'Buddy introduced'],
  ['Laptop setup', 'Email', 'Teams', 'SharePoint', 'Phone'],
  ['WHS induction', 'Emergency procedures', 'Incident reporting', 'Hazard reporting', 'PPE issued'],
  ['Project systems', 'Quality management', 'Policies', 'Timesheets', 'Training plan'],
  ['HR', 'IT', 'Finance', 'WHS', 'Manager', 'Mentor'],
  ['SharePoint', 'Policies', 'WHS Portal', 'Training Register', 'Timesheets'],
  ['Manager feedback', 'Employee feedback', 'Training needs', 'Actions'],
  ['Manager feedback', 'Employee feedback', 'Training needs', 'Actions'],
  ['Manager feedback', 'Employee feedback', 'Training needs', 'Actions'],
]);
assert.deepEqual(template.phases.map((phase) => phase.sections.reduce((sum, section) => sum + section.items.length, 0)), [11, 15, 5, 11, 12]);
const items = sections.flatMap((section) => section.items);
assert.equal(items.length, 54);
for (const item of items) {
  keysAre(item, ['id', 'title']);
  assert.equal(typeof item.title, 'string');
  assert.ok(item.title.length && item.title.trim() === item.title);
}

// Literal IDs are scoped to their phase and section, including repeated labels.
// This snapshot makes accidental ID churn visible before it affects persistence.
const nodes = [template, ...template.phases, ...sections, ...items];
const ids = nodes.map((node) => node.id);
assert.equal(ids.length, 71);
assert.ok(ids.every((id) => typeof id === 'string' && /^[a-z0-9]+(?:--?[a-z0-9]+)*$/.test(id)));
assert.equal(new Set(ids).size, ids.length, 'IDs must be globally unique');
assert.equal(digest(ids), '2f6c15992888160625d3b57500ce57d1972c94c063263792228cc5cfe6620bf0');

// Allowlisted keys exclude instance-specific values, notes, status, signatures,
// and links. Scan labels as well for common accidentally copied contact/date values.
// IDs are fingerprinted above; omit them here so review slugs are not dates.
const serialized = JSON.stringify(template, (key, value) => key === 'id' ? undefined : value);
assert.doesNotMatch(serialized, /https?:\/\/|www\./i);
assert.doesNotMatch(serialized, /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i);
assert.doesNotMatch(serialized, /\b(?:\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4})\b/i);
console.log('PASS: 5 phases, 11 sections, 54 workbook tasks; IDs unique and stable, no instance data fields.');
