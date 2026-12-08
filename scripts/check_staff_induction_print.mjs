import assert from 'node:assert/strict';
import { STAFF_INDUCTION_TEMPLATE as template } from '../lib/staffInductionTemplate.mjs';
import { buildStaffInductionHtml } from '../lib/staffInductionPrint.mjs';

// All data below are synthetic markers, not employee or contact information.
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const items = template.phases.flatMap((phase) => phase.sections.flatMap((section) => section.items));
const phases = template.phases;
const groups = phases.flatMap((phase) => phase.sections);
const rows = (html) => [...html.matchAll(/<tr class="item-row">([\s\S]*?)<\/tr>/g)].map((match) => match[1]);
const count = (html, expression) => [...html.matchAll(expression)].length;

assert.equal(items.length, 54, 'the real template should contain 54 tasks');
const blank = buildStaffInductionHtml(template, null, '/logo.png');
assert.match(blank, /<!doctype html>/i);
assert.match(blank, /BLANK FORM/);
assert.match(blank, /No saved employee details or progress are included/);
assert.match(blank, /<img src="\/logo\.png" alt="Ecology Consulting">/);
assert.match(blank, /class="brand"><img src="\/logo\.png"/);
assert.match(blank, /ECOLOGY CONSULTING PTY LTD<br>ecologyconsulting\.au \| ABN 68 647 633 163/);
assert.match(blank, /font:11px\/1\.4 Arial,Helvetica,sans-serif/);
assert.match(blank, /\.shell > thead\s*\{\s*display:table-header-group/);
assert.match(blank, /\.shell > tfoot\s*\{\s*display:table-footer-group/);
assert.match(blank, /id="print-button" type="button"/);
assert.match(blank, /@media print[\s\S]*?\.toolbar\s*\{\s*display:none!important/);
assert.match(blank, /@page\s*\{\s*size:A4 landscape/);
assert.match(blank, /\.items thead\s*\{\s*display:table-header-group/);
assert.match(blank, /\.items tr\s*\{\s*break-inside:avoid/);
assert.doesNotMatch(blank, /<script\b|\son\w+\s*=|javascript:/i);
assert.equal(count(blank, /<h2>/g), phases.length);
assert.equal(count(blank, /<h3>/g), groups.length);
assert.equal(count(blank, /<table class="items">/g), groups.length);
assert.equal(count(blank, /<th scope="col">Checklist item<\/th>/g), groups.length);
assert.equal(rows(blank).length, 54);
assert.equal(count(blank, /aria-label="Unchecked"/g), 54);
assert.equal(count(blank, /aria-label="Checked"/g), 0);
assert.equal(count(blank, /<td class="value"><\/td>/g), 54 * 3, 'all dates, notes and links must be blank');
assert.doesNotMatch(blank, /\b\d{1,2}\/\d{1,2}\/\d{4}\b/, 'blank form has no generated date');
assert.doesNotMatch(blank, /signature|sign-off/i, 'blank form does not fabricate or request signatures');
assert.doesNotMatch(blank, /\b(?:assessment|evidence|modules)\b|learning\s*&\s*development/i);
for (const phase of phases) {
  assert.ok(blank.includes(`<h2>${esc(phase.title)}`));
  if (phase.subtitle) assert.ok(blank.includes(`<small>${esc(phase.subtitle)}</small>`));
}
for (const group of groups) assert.ok(blank.includes(`<h3>${esc(group.title)}</h3>`));
items.forEach((item, index) => {
  assert.ok(rows(blank)[index].includes(`<th scope="row">${esc(item.title)}</th>`), `task ${index + 1} retained in order`);
  assert.ok(!blank.includes(item.id), 'internal IDs need not be printed');
});

// Template-private state must never leak into a blank or saved form.
const polluted = structuredClone(template);
polluted.notes = 'PRIVATE_TEMPLATE_ROOT';
polluted.employee_name = 'PRIVATE_TEMPLATE_EMPLOYEE';
for (const phase of polluted.phases) {
  phase.notes = 'PRIVATE_PHASE';
  for (const group of phase.sections) {
    group.link = 'PRIVATE_GROUP';
    for (const item of group.items) Object.assign(item, {
      done: true, date: '2030-01-01', notes: 'PRIVATE_ITEM', link: 'PRIVATE_ITEM_LINK',
    });
  }
}
const blankPolluted = buildStaffInductionHtml(polluted, null);
assert.equal(rows(blankPolluted).length, 54);
assert.equal(count(blankPolluted, /aria-label="Unchecked"/g), 54);
assert.doesNotMatch(blankPolluted, /PRIVATE_|2030-01-01|01\/01\/2030/);
assert.equal(count(blankPolluted, /<td class="value"><\/td>/g), 54 * 3);

const savedRecord = {
  employee_name: 'EXAMPLE_EMPLOYEE',
  position: 'EXAMPLE_POSITION',
  commencement_date: '2034-07-08',
  answers: {
    [items[0].id]: { done: true, date: '2034-07-09', notes: 'EXAMPLE_NOTE\nsecond line', link: 'https://example.invalid/resource?a=1&b=2' },
    [items[1].id]: { done: false, date: '2034-07-10', notes: 'UNCHECKED_NOTE', link: 'UNCHECKED_LINK' },
    [items[2].id]: { done: 'true', date: null, notes: '', link: '' },
    UNRELATED_ID: { done: true, notes: 'PRIVATE_UNKNOWN_ANSWER' },
  },
  signature: 'PRIVATE_SIGNATURE',
  facilitator: 'PRIVATE_FACILITATOR',
  completion_status: 'PRIVATE_STATUS',
};
const saved = buildStaffInductionHtml(polluted, savedRecord, 'https://example.invalid/logo.png?a=1&b=2');
assert.match(saved, /SAVED CHECKLIST SNAPSHOT/);
assert.match(saved, /not a signature or sign-off/i);
assert.match(saved, /EXAMPLE_EMPLOYEE/);
assert.match(saved, /EXAMPLE_POSITION/);
assert.match(saved, /08\/07\/2034/);
assert.match(saved, /src="https:\/\/example\.invalid\/logo\.png\?a=1&amp;b=2"/);
assert.equal(rows(saved).length, 54);
assert.equal(count(saved, /aria-label="Checked"/g), 1);
assert.equal(count(saved, /aria-label="Unchecked"/g), 53);
assert.match(rows(saved)[0], /aria-label="Checked"[^>]*>✓/);
assert.match(rows(saved)[0], /09\/07\/2034/);
assert.match(rows(saved)[0], /EXAMPLE_NOTE\nsecond line/);
assert.match(rows(saved)[0], /https:\/\/example\.invalid\/resource\?a=1&amp;b=2/);
assert.match(rows(saved)[1], /aria-label="Unchecked"/);
assert.match(rows(saved)[1], /10\/07\/2034/);
assert.match(rows(saved)[1], /UNCHECKED_NOTE/);
assert.match(rows(saved)[1], /UNCHECKED_LINK/);
assert.match(rows(saved)[2], /aria-label="Unchecked"/, 'truthy non-boolean does not fabricate a tick');
assert.doesNotMatch(saved, /PRIVATE_|<a\b|<script\b|\son\w+\s*=/i);
assert.doesNotMatch(saved, /2034-07-08|2034-07-09|2034-07-10/, 'valid ISO dates display as dd/mm/yyyy');

// Blank means blank independently of any previous call with a populated record.
assert.equal(buildStaffInductionHtml(template, null, '/logo.png'), blank);
assert.equal(count(buildStaffInductionHtml(template, { answers: null }, null), /aria-label="Unchecked"/g), 54);
const specialTemplate = {
  phases: [{ title: '</h2><svg onload=alert(1)>', subtitle: 'A & B', sections: [{
    title: 'GROUP <script>alert(2)</script>', items: [
      { id: '__proto__', title: '<img src=x onerror=alert(3)>' },
      { id: 'other', title: 'Other' },
    ],
  }] }],
};
const inherited = Object.create({ ['__proto__']: { done: true } });
const attack = {
  employee_name: '<img src=x onerror=alert(4)>',
  position: '" autofocus onfocus="alert(5)',
  commencement_date: '</td><script>alert(6)</script>',
  answers: inherited,
};
Object.defineProperty(inherited, 'other', { enumerable: true, value: {
  done: false, date: '2023-02-29', notes: '</td><script>alert(7)</script>',
  link: 'javascript:alert(8)<img src=x onerror=alert(9)>',
} });
const attackHtml = buildStaffInductionHtml(specialTemplate, attack, 'javascript:alert(10)');
assert.match(attackHtml, /&lt;\/h2&gt;&lt;svg onload=alert\(1\)&gt;/);
assert.match(attackHtml, /GROUP &lt;script&gt;alert\(2\)&lt;\/script&gt;/);
assert.match(attackHtml, /&lt;img src=x onerror=alert\(4\)&gt;/);
assert.match(attackHtml, /&quot; autofocus onfocus=&quot;alert\(5\)/);
assert.match(attackHtml, /&lt;\/td&gt;&lt;script&gt;alert\(6\)&lt;\/script&gt;/);
assert.match(attackHtml, /&lt;\/td&gt;&lt;script&gt;alert\(7\)&lt;\/script&gt;/);
assert.match(attackHtml, /javascript:alert\(8\)&lt;img src=x onerror=alert\(9\)&gt;/);
assert.match(attackHtml, /2023-02-29/, 'unparseable date is preserved, not silently changed');
assert.equal(count(attackHtml, /aria-label="Unchecked"/g), 2, 'inherited answers are not accepted');
assert.doesNotMatch(attackHtml, /<script\b|<svg\b|<img\b|<a\b/i);
for (const [tag] of attackHtml.matchAll(/<[a-z][^>]*>/gi)) {
  assert.doesNotMatch(tag, /\son\w+\s*=/i, 'no executable event-handler attributes');
}
for (const badLogo of [
  'http://example.invalid/logo.png', '//example.invalid/logo.png', 'data:image/svg+xml,<svg></svg>',
  'javascript:alert(1)', '/\\example.invalid/logo.png', 'https://user:pass@example.invalid/logo.png',
  'https://example.invalid/\nlogo.png',
]) {
  assert.doesNotMatch(buildStaffInductionHtml(template, null, badLogo), /<img\b/i, `unsafe logo rejected: ${badLogo}`);
}
assert.match(buildStaffInductionHtml(template, null, '/logo.png'), /<img\b/);
assert.throws(() => buildStaffInductionHtml({}, null), /template with phases/);
assert.throws(() => buildStaffInductionHtml({ phases: [{ title: 'X', sections: [{ title: 'Y', items: [{}] }] }] }, null), /string id and title/);
console.log('PASS: blank and saved induction print, 54 tasks, unchecked states, dates, escaping, URL safety and template privacy.');
