import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import {
  REVIEW_LIMITS, findExistingReviewTitle, matchReviewFiles, parseReviewManifest,
  reviewFileContentType, stageReviewBatch,
} from '../lib/governanceReviewBulk.mjs';

const entry = (title, filename, extra = {}) => ({ title, category: 'Field work', body: 'A review summary.\nSecond line.', filename, ...extra });
const file = (name, size = 100) => ({ name, size });
const parse = (...entries) => parseReviewManifest(JSON.stringify(entries));
const expectError = (result, pattern) => assert.match(result.errors.join('\n'), pattern);
const a = entry('First review', 'first.docx');
const b = entry('Second review', 'second.pdf');

// Strict metadata shape, normalisation matching create, and bounds.
assert.deepEqual(parse(a, b), { entries: [a, b], errors: [] });
assert.equal(parse({ ...a, title: '  First review  ', category: ' Field work ', body: ' Summary ' }).entries[0].title, 'First review');
expectError(parseReviewManifest('{'), /valid JSON/);
expectError(parseReviewManifest('{}'), /array/);
expectError(parseReviewManifest('[]'), /array/);
expectError(parseReviewManifest(JSON.stringify(Array(51).fill(a))), /1–50/);
expectError(parseReviewManifest(' '.repeat(REVIEW_LIMITS.manifestBytes + 1)), /1 MiB/);
expectError(parse(null), /expected an object/);
for (const key of ['title', 'category', 'body', 'filename']) {
  for (const value of ['', '  ', null, 42, [], {}]) expectError(parse({ ...a, [key]: value }), new RegExp(`${key} must be a non-empty string`));
}
expectError(parse({ ...a, title: 'ab' }), /at least 3/);
expectError(parse({ ...a, title: 't'.repeat(201) }), /title exceeds/);
expectError(parse({ ...a, category: 'c'.repeat(201) }), /category exceeds/);
expectError(parse({ ...a, body: 'b'.repeat(REVIEW_LIMITS.bodyChars + 1) }), /body exceeds/);
expectError(parse({ ...a, filename: 'x'.repeat(252) + '.pdf' }), /filename exceeds/);
expectError(parse(a, { ...b, title: ' First review ' }), /duplicate title/);
expectError(parse(a, { ...b, filename: a.filename }), /duplicate filename/);
for (const filename of ['/private/source.pdf', 'nested/source.docx', 'C:\\source.pdf', 'source.doc', 'source.pdf\n']) {
  expectError(parse({ ...a, filename }), /base filename, not a path/);
}
expectError(parse({ ...a, file: '/server/path.docx' }), /unexpected field/);
expectError(parse({ ...a, version: '1.0', doc_type: 'policy' }), /unexpected field/);

// One-to-one filename matching, including case sensitivity, extra and duplicate files.
const matched = matchReviewFiles([a, b], [file('second.pdf'), file('first.docx')]);
assert.deepEqual(matched.errors, []);
assert.deepEqual(matched.rows.map(row => row.file.name), ['first.docx', 'second.pdf']);
expectError(matchReviewFiles([a, b], [file('First.docx'), file('second.pdf')]), /No selected file exactly matches “first.docx”/);
expectError(matchReviewFiles([a], [file('first.docx'), file('extra.pdf')]), /has no matching manifest entry/);
expectError(matchReviewFiles([a], [file('first.docx'), file('first.docx')]), /appears more than once/);
expectError(matchReviewFiles([a], [file('first.docx', 0)]), /non-empty/);
expectError(matchReviewFiles([a], [file('first.docx', REVIEW_LIMITS.fileBytes + 1)]), /25 MiB/);
const manyEntries = Array.from({ length: 11 }, (_, i) => entry(`Title ${i}`, `${i}.pdf`));
expectError(matchReviewFiles(manyEntries, manyEntries.map(row => file(row.filename, REVIEW_LIMITS.fileBytes))), /250 MiB/);
assert.equal(reviewFileContentType('NAME.PDF'), 'application/pdf');
assert.equal(reviewFileContentType('name.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

// Exact title checks include records of any type and status; case remains exact.
const records = [{ id: 'existing', title: 'First review', status: 'archived', doc_type: 'policy' }];
assert.equal(findExistingReviewTitle(records, 'First review').id, 'existing');
assert.equal(findExistingReviewTitle(records, 'first review'), null);
let operations = [];
let nextId = 0;
let failures = {};
const stagedRecords = new Map();
const rows = [a, b].map(row => ({ ...row, file: file(row.filename) }));
const dependencies = {
  rows,
  lookupExisting: async title => {
    operations.push(`lookup:${title}`);
    if (failures.lookup === title) throw Error('lookup unavailable');
    return stagedRecords.has(title) ? [stagedRecords.get(title)] : [];
  },
  createDraft: async row => {
    operations.push(`create:${row.title}`);
    const document = { id: `id-${++nextId}`, title: row.title, status: 'draft' };
    stagedRecords.set(row.title, document);
    if (failures.create === row.title) throw Error('response lost after insert');
    return document;
  },
  uploadFile: async row => {
    operations.push(`upload:${row.title}`);
    if (failures.upload === row.title) throw Error('storage unavailable');
    return `private/${row.filename}`;
  },
  linkFile: async row => {
    operations.push(`link:${row.title}`);
    if (failures.link === row.title) throw Error('patch unavailable');
  },
};

let reports = [];
let outcome = await stageReviewBatch({ ...dependencies, onResult: result => reports.push(result) });
assert.deepEqual(outcome.map(r => r.status), ['success', 'success']);
assert.deepEqual(reports, outcome);
assert.deepEqual(operations, ['lookup:First review', 'create:First review', 'upload:First review', 'link:First review', 'lookup:Second review', 'create:Second review', 'upload:Second review', 'link:Second review']);
operations = [];
outcome = await stageReviewBatch(dependencies);
assert.deepEqual(outcome.map(r => r.status), ['skipped', 'skipped']);
assert.deepEqual(operations, ['lookup:First review', 'lookup:Second review']);
assert.match(outcome[0].message, /ID id-1/);

// Partial upload/link failures must expose title and ID, never retry, and later
// attempts must check the register and skip, rather than creating another draft.
for (const kind of ['upload', 'link', 'create']) {
  operations = []; stagedRecords.clear(); failures = { [kind]: a.title };
  outcome = await stageReviewBatch({ ...dependencies, rows: [rows[0]] });
  assert.equal(outcome[0].status, 'error');
  assert(outcome[0].id);
  assert.match(outcome[0].message, new RegExp(outcome[0].id));
  if (kind === 'upload') {
    assert.match(outcome[0].message, /First review.*empty draft/);
    assert(!operations.some(op => op.startsWith('link:')));
  }
  if (kind === 'link') assert.match(outcome[0].message, /First review.*draft without its linked file/);
  if (kind === 'create') {
    assert.match(outcome[0].message, /record with this title exists/);
    assert(!operations.some(op => op.startsWith('upload:')));
  }
  assert.equal(operations.filter(op => op.startsWith('create:')).length, 1);
  operations = []; failures = {};
  outcome = await stageReviewBatch({ ...dependencies, rows: [rows[0]] });
  assert.equal(outcome[0].status, 'skipped');
  assert.deepEqual(operations, ['lookup:First review']);
}
operations = []; stagedRecords.clear(); failures = { lookup: a.title };
outcome = await stageReviewBatch({ ...dependencies, rows: [rows[0]] });
assert.equal(outcome[0].status, 'error');
assert.match(outcome[0].message, /nothing was created/);
assert.deepEqual(operations, ['lookup:First review']);
operations = []; stagedRecords.clear(); failures = {};
outcome = await stageReviewBatch({ ...dependencies, rows: [rows[0]], createDraft: async () => { throw Error('network lost'); } });
assert.match(outcome[0].message, /draft may still have been created/);
assert.deepEqual(operations, ['lookup:First review', 'lookup:First review']);

// Run the real GET handler with an isolated mock backend. This verifies the
// targeted check is admin-only, exact, unfiltered by status/type, and bounded.
let route = await readFile(new URL('../app/api/internal-governance/route.js', import.meta.url), 'utf8');
route = route.replace('import { requireSession, serverError } from "../../../lib/serverAuth";', 'const { requireSession, serverError } = globalThis.__reviewBulkTest;');
route = route.replace('import { requirePortalResource } from "../../../lib/portalVisibility";', 'const { requirePortalResource } = globalThis.__reviewBulkTest;');
let isAdmin = true;
let query = [];
let fakeDocument = { id: 'stored-id', title: 'First review', status: 'draft' };
const builder = {
  select(columns) { query.push(['select', columns]); return this; },
  eq(column, value) { query.push(['eq', column, value]); return this; },
  async limit(n) { query.push(['limit', n]); return { data: fakeDocument ? [fakeDocument] : [], error: null }; },
};
globalThis.__reviewBulkTest = {
  requireSession: async () => ({ isAdmin, user: { id: 'user' }, admin: { from: name => { query.push(['from', name]); return builder; } } }),
  requirePortalResource: async () => null,
  serverError: error => Response.json({ error: error.message }, { status: 500 }),
};
const { GET } = await import(`data:text/javascript;base64,${Buffer.from(route).toString('base64')}`);
const request = title => new Request(`http://local/api/internal-governance?exact_title=${encodeURIComponent(title)}`);
let response = await GET(request('First review'));
assert.equal(response.status, 200);
assert.equal(response.headers.get('cache-control'), 'no-store');
assert.deepEqual((await response.json()).documents, [fakeDocument]);
assert.deepEqual(query, [['from', 'policy_documents'], ['select', 'id, title, status'], ['eq', 'title', 'First review'], ['limit', 1]]);
query = []; isAdmin = false;
response = await GET(request('First review'));
assert.equal(response.status, 403);
assert.deepEqual(query, []);
isAdmin = true;
response = await GET(request('  First review  '));
assert.equal(response.status, 400);
assert.deepEqual(query, []);
delete globalThis.__reviewBulkTest;

// Guard actual UI wiring: only draft creation/linkage, authenticated API and the
// existing private bucket; the recognised intake is still mounted independently.
const ui = await readFile(new URL('../components/GovernanceReviewBulkImport.js', import.meta.url), 'utf8');
const bulk = await readFile(new URL('../components/GovernanceBulkImport.js', import.meta.url), 'utf8');
const parent = await readFile(new URL('../components/InternalGovernance.js', import.meta.url), 'utf8');
assert.match(parent, /isAdmin \? <GovernanceBulkImport/);
assert.match(bulk, /<GovernanceReviewBulkImport onComplete=\{onComplete\}/);
assert.match(ui, /doc_type: "procedure"/);
assert.match(ui, /version: "review"/);
assert.match(ui, /requires_ack: false, requires_training: false/);
assert.match(ui, /action: "edit_draft", storage_path: path/);
assert.match(ui, /from\("governance-documents"\)\.upload/);
assert.match(ui, /exact_title=\$\{encodeURIComponent\(title\)\}/);
assert.match(ui, /Authorization: `Bearer \$\{session.access_token\}`/);
assert.doesNotMatch(ui, /action: "(?:approve_publish|open_consultation|submit_for_approval)"/);

// Exercise the real component handler offline, with synthetic files only. This
// catches wiring regressions that unit tests of the coordinator alone cannot.
const require = createRequire(import.meta.url);
const { parse: parseSource } = require('@babel/parser');
const generate = require('@babel/generator').default;
const ast = parseSource(ui, { sourceType: 'module', plugins: ['jsx'] });
let stageNode;
function walk(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'VariableDeclarator' && node.id?.name === 'stage') stageNode = node.init;
  for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === 'object') walk(value);
}
walk(ast);
assert(stageNode);
const calls = [];
const register = new Map();
let uiResults = {};
let completed = 0;
let uiBusy = false;
const fetchMock = async (url, options) => {
  calls.push({ url, method: options.method, body: options.body && JSON.parse(options.body), headers: options.headers });
  if (options.method === 'GET') {
    const title = new URL(url, 'http://local').searchParams.get('exact_title');
    return { ok: true, json: async () => ({ isAdmin: true, documents: register.has(title) ? [register.get(title)] : [] }) };
  }
  const body = JSON.parse(options.body);
  if (options.method === 'POST') {
    const document = { id: `synthetic-${register.size + 1}`, title: body.title, status: 'draft' };
    register.set(body.title, document);
    return { ok: true, json: async () => ({ document }) };
  }
  return { ok: true, json: async () => ({ document: { id: body.id } }) };
};
const fakeStorage = { storage: { from: bucket => ({ upload: async (path, selected, options) => {
  calls.push({ bucket, path, selected, options });
  return { error: null };
} }) } };
const env = {
  canStage: true, running: { current: false }, setBusy: value => { uiBusy = value; },
  setResults: value => { uiResults = typeof value === 'function' ? value(uiResults) : value; },
  session: { access_token: 'synthetic-token' }, matching: { rows }, stageReviewBatch,
  reviewFileContentType, supabase: fakeStorage, onComplete: async () => { completed++; }, fetch: fetchMock,
};
const actualStage = Function(...Object.keys(env), `return (${generate(stageNode).code});`)(...Object.values(env));
await actualStage();
assert.equal(uiBusy, false);
assert.equal(completed, 1);
assert.deepEqual(Object.values(uiResults).map(result => result.status), ['success', 'success']);
const posts = calls.filter(call => call.method === 'POST');
assert.equal(posts.length, 2);
for (const [index, call] of posts.entries()) {
  assert.deepEqual(call.body, { action: 'create', doc_type: 'procedure', title: rows[index].title, category: rows[index].category, version: 'review', body: rows[index].body, document_link: '', requires_ack: false, requires_training: false });
  assert.equal(call.headers.Authorization, 'Bearer synthetic-token');
}
const uploads = calls.filter(call => call.bucket);
assert.equal(uploads.length, 2);
assert(uploads.every(call => call.bucket === 'governance-documents' && call.path.startsWith('procedures/synthetic-') && call.options.upsert === false));
assert.deepEqual(uploads.map(call => call.options.contentType), [reviewFileContentType(a.filename), reviewFileContentType(b.filename)]);
const patches = calls.filter(call => call.method === 'PATCH');
assert.equal(patches.length, 2);
assert(patches.every(call => call.body.action === 'edit_draft' && call.body.requires_ack === false && call.body.requires_training === false));
calls.length = 0;
await actualStage();
assert.deepEqual(Object.values(uiResults).map(result => result.status), ['skipped', 'skipped']);
assert(calls.every(call => call.method === 'GET'));
console.log('PASS governance review bulk: strict metadata, exact one-to-one files, size limits, admin exact-title API, retries and partial failures, UI safety wiring');
