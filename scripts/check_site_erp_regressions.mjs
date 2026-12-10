import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const require = createRequire(new URL('package.json', root));
const { parse } = require('@babel/parser');
const generate = require('@babel/generator').default;
const source = await read('components/StaffForms.js');
const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
const nodes = [];
function walk(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type) nodes.push(node);
  for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === 'object') walk(value);
}
walk(ast);
const variable = name => {
  const node = nodes.find(n => n.type === 'VariableDeclarator' && n.id?.name === name);
  assert(node, `missing ${name}`);
  return node.init;
};
const attr = (node, name) => node.openingElement.attributes.find(a => a.name?.name === name);
const elements = name => nodes.filter(n => n.type === 'JSXElement' && n.openingElement.name.name === name);
const evaluate = (node, env) => Function(...Object.keys(env), `return (${generate(node).code});`)(...Object.values(env));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

// Execute the actual image preparation function with a small canvas model:
// transparent pixels must become white before the black ink is drawn.
const prepareNode = nodes.find(n => n.type === 'FunctionDeclaration' && n.id?.name === 'prepareFormImage');
assert(prepareNode);
let drawOrder = [], pixels = [], lastCanvas, revoked = [];
const imageData = [[0, 0, 0, 0], [0, 0, 0, 255]];
class FakeImage {
  constructor() { this.naturalWidth = 2; this.naturalHeight = 1; }
  set src(value) { queueMicrotask(() => value === 'bad' ? this.onerror() : this.onload()); }
}
const fakeDocument = {
  createElement(tag) {
    assert.equal(tag, 'canvas');
    const canvas = { width: 0, height: 0 };
    const context = {
      fillStyle: '',
      fillRect(x, y, width, height) {
        drawOrder.push('fill');
        assert.equal(this.fillStyle, '#fff');
        assert.deepEqual([x, y, width, height], [0, 0, canvas.width, canvas.height]);
        pixels = [[255, 255, 255], [255, 255, 255]];
      },
      drawImage(_image, x, y, width, height) {
        drawOrder.push('draw');
        assert.deepEqual([x, y, width, height], [0, 0, canvas.width, canvas.height]);
        pixels = imageData.map(([r, g, b, alpha], index) => [r, g, b].map((channel, n) => Math.round(channel * alpha / 255 + (pixels[index]?.[n] ?? 0) * (255 - alpha) / 255)));
      },
    };
    canvas.getContext = type => { assert.equal(type, '2d'); return context; };
    canvas.toDataURL = (type, quality) => { assert.equal(type, 'image/jpeg'); assert.equal(quality, 0.72); return 'data:image/jpeg;base64,ZmFrZQ=='; };
    lastCanvas = canvas;
    return canvas;
  },
};
const fakeURL = { createObjectURL: file => file.bad ? 'bad' : 'fixture', revokeObjectURL: url => revoked.push(url) };
const prepare = Function('Image', 'URL', 'document', `${generate(prepareNode).code}; return prepareFormImage;`)(FakeImage, fakeURL, fakeDocument);
assert.match(await prepare({ type: 'image/png', size: 10 }), /^data:image\/jpeg;base64,/);
assert.deepEqual(drawOrder, ['fill', 'draw']);
assert.deepEqual(pixels, [[255, 255, 255], [0, 0, 0]], 'transparent background is white and black signature remains visible');
assert.deepEqual([lastCanvas.width, lastCanvas.height], [2, 1]);
assert.deepEqual(revoked, ['fixture']);
await assert.rejects(prepare({ type: 'text/plain', size: 1 }), /Choose a JPG/);
await assert.rejects(prepare({ type: 'image/png', size: 13 * 1024 * 1024 }), /12 MB/);
await assert.rejects(prepare({ type: 'image/png', size: 1, bad: true }), /could not be read/);
assert.deepEqual(revoked, ['fixture', 'bad']);

// The uploaded signature is also restored asynchronously into SignaturePad.
// A late image decode must not repaint over a later clear or pen stroke.
const signatureSource = await read('components/SignaturePad.js');
const signatureAst = parse(signatureSource, { sourceType: 'module', plugins: ['jsx'] });
const savedNodes = nodes.splice(0);
walk(signatureAst);
const restoreEffect = nodes.find(n => n.type === 'CallExpression' && n.callee?.name === 'useEffect').arguments[0];
const signatureClear = variable('clear');
const signatureStart = variable('start');
nodes.splice(0, nodes.length, ...savedNodes);
let restored = 0, cleared = 0, loadedImage, signatureValue;
const ctx = { scale: () => {}, drawImage: () => restored++, clearRect: () => cleared++ };
const signatureCanvas = { width: 0, height: 0, getContext: () => ctx, getBoundingClientRect: () => ({ width: 100, height: 40 }) };
const canvasRef = { current: signatureCanvas }, restoreVersion = { current: 0 };
class RestoreImage { constructor() { loadedImage = this; } set src(value) { this.url = value; } }
const effect = evaluate(restoreEffect, { canvasRef, window: { devicePixelRatio: 1 }, Image: RestoreImage, value: 'saved', restoreVersion });
const clearPad = evaluate(signatureClear, { canvasRef, restoreVersion, setHasInk: () => {}, onChange: value => { signatureValue = value; } });
let cleanup = effect(); loadedImage.onload(); assert.equal(restored, 1); cleanup();
cleanup = effect(); clearPad(); loadedImage.onload(); assert.equal(restored, 1); assert.equal(cleared, 1); assert.equal(signatureValue, ''); cleanup();
cleanup = effect();
const startPad = evaluate(signatureStart, { restoreVersion, drawing: { current: false }, last: { current: null }, pos: () => ({ x: 1, y: 2 }) });
startPad({ preventDefault: () => {}, currentTarget: {}, pointerId: 1 }); loadedImage.onload(); assert.equal(restored, 1); cleanup();
cleanup = effect(); cleanup(); loadedImage.onload(); assert.equal(restored, 1);

// Drive the real JSX event handlers with deferred image preparation. This
// tests their wiring as well as the coordinator, without a browser or network.
const { createFormImageUploadManager } = await import(moduleUrl(await read('lib/formImageUploads.js')));
let form = {}, errors = [], versions = {}, pendingCounts = [], view = 'form', activeKey = 'site_erp';
const manager = createFormImageUploadManager(count => pendingCounts.push(count));
const imageUploads = { current: manager };
const set = (key, value) => { form[key] = value; };
const setError = value => errors.push(value);
const setErpSignatureVersions = update => { versions = update(versions); };
const fileInputs = elements('input').filter(n => attr(n, 'type')?.value?.value === 'file' && attr(n, 'accept')?.value?.value === 'image/jpeg,image/png,image/webp');
assert.equal(fileInputs.length, 2);
for (const input of fileInputs) assert.equal(generate(attr(input, 'disabled').value.expression).code, 'submitting');
const handlerEnv = key => ({ imageUploads, prepareFormImage: file => file.promise, set, setError, setErpSignatureVersions, key });
const signatureUpload = evaluate(attr(fileInputs[0], 'onChange').value.expression, handlerEnv('draftedBySig'));
const routeUpload = evaluate(attr(fileInputs[1], 'onChange').value.expression, handlerEnv('hospitalRouteEvidence'));
const fileEvent = file => ({ target: { files: [file], value: 'chosen' } });
const run = (handler, file) => { const event = fileEvent(file); handler(event); assert.equal(event.target.value, ''); };
const signaturePad = elements('SignaturePad').find(n => attr(n, 'key')?.value?.expression && generate(attr(n, 'key').value.expression).code.includes('erpSignatureVersions'));
assert(signaturePad);
const onSignatureChange = evaluate(attr(signaturePad, 'onChange').value.expression, handlerEnv('draftedBySig'));
const parent = elements('div').find(n => attr(n, 'onPointerDownCapture'));
assert(parent);
const onSignaturePointerDown = evaluate(attr(parent, 'onPointerDownCapture').value.expression, handlerEnv('draftedBySig'));
const removeButton = elements('button').find(n => n.children.some(c => c.type === 'JSXText' && c.value.includes('Remove image')));
const removeImage = evaluate(attr(removeButton, 'onClick').value.expression, handlerEnv('hospitalRouteEvidence'));
const clearButton = elements('button').find(n => n.children.some(c => c.type === 'JSXText' && c.value.includes('Clear saved draft')));
let draftClears = 0;
const clear = evaluate(attr(clearButton, 'onClick').value.expression, {
  imageUploads, clearFormDraft: () => draftClears++, activeKey: 'site_erp', isErp: true,
  session: { user: { id: 'fixture' } }, setForm: value => { form = value; }, setErpSignatureVersions, setMessage: () => {},
});
const cancelProcessingButton = elements('button').find(n => n.children.some(c => c.type === 'JSXText' && c.value.includes('Cancel image processing')));
const cancelProcessing = evaluate(attr(cancelProcessingButton, 'onClick').value.expression, { imageUploads });
const back = evaluate(variable('backToHub'), { imageUploads, setView: v => { view = v; }, setActiveKey: v => { activeKey = v; }, setForm: v => { form = v; } });

let first = deferred(), second = deferred();
run(signatureUpload, first); run(signatureUpload, second);
first.resolve('old'); await first.promise; await Promise.resolve();
assert.equal(form.draftedBySig, undefined); assert.equal(manager.tryStartSubmission(), false, 'newer upload still pending');
second.resolve('new'); await second.promise; await Promise.resolve();
assert.equal(form.draftedBySig, 'new'); assert.equal(versions.draftedBySig, 1);
let rejected = deferred(); run(signatureUpload, rejected); onSignaturePointerDown(); onSignatureChange('drawn');
rejected.reject(new Error('obsolete')); await rejected.promise.catch(() => {}); await Promise.resolve();
assert.equal(form.draftedBySig, 'drawn'); assert(!errors.includes('obsolete'));
let clearingSignature = deferred(); run(signatureUpload, clearingSignature); onSignatureChange('');
clearingSignature.resolve('stale signature'); await clearingSignature.promise; await Promise.resolve();
assert.equal(form.draftedBySig, '');
form.hospitalRouteEvidence = 'previous'; let removing = deferred(); run(routeUpload, removing); removeImage();
removing.resolve('stale route'); await removing.promise; await Promise.resolve();
assert.equal(form.hospitalRouteEvidence, '');
form.project = 'keep this draft'; let cancelled = deferred(); run(routeUpload, cancelled); cancelProcessing();
cancelled.resolve('cancelled route'); await cancelled.promise; await Promise.resolve();
assert.equal(form.project, 'keep this draft'); assert.equal(form.hospitalRouteEvidence, '');
let clearSig = deferred(), clearRoute = deferred(); run(signatureUpload, clearSig); run(routeUpload, clearRoute); clear();
clearSig.resolve('stale signature'); clearRoute.resolve('stale route'); await Promise.all([clearSig.promise, clearRoute.promise]); await Promise.resolve();
assert.deepEqual(form, {}); assert.equal(draftClears, 1);
let navigating = deferred(); run(routeUpload, navigating); back(); form = { otherForm: true }; activeKey = 'other';
navigating.resolve('wrong form'); await navigating.promise; await Promise.resolve();
assert.deepEqual(form, { otherForm: true }); assert.equal(view, 'hub');
let failure = deferred(); run(routeUpload, failure); failure.reject(new Error('decode failed')); await failure.promise.catch(() => {}); await Promise.resolve();
assert.equal(errors.at(-1), 'decode failed');
assert.equal(pendingCounts.at(-1), 0);

// Execute the component's submit function: pending images block POST, and a
// started submission locks out new uploads even before the UI has re-rendered.
let apiCalls = 0, submittingValue = false, network = deferred();
const schema = { label: 'ERP', sections: [{ fields: [['project', 'Project', 'text']] }] };
const submit = evaluate(variable('submit'), {
  submitting: false, schema, imageUploads, setSubmitting: value => { submittingValue = value; }, setError,
  form: { project: 'fixture' }, activeKey: 'site_erp', authFetch: () => { apiCalls++; return network.promise; },
  clearFormDraft: () => {}, session: { user: { id: 'fixture' } }, backToHub: () => {}, loadHistory: async () => {}, notify: () => {},
});
let stillProcessing = deferred(); run(routeUpload, stillProcessing); await submit();
assert.equal(apiCalls, 0); assert.equal(submittingValue, false);
stillProcessing.resolve('processed'); await stillProcessing.promise; await Promise.resolve();
const request = submit(); assert.equal(apiCalls, 1); assert.equal(submittingValue, true);
let wasPrepared = false;
assert.equal(await manager.run('hospitalRouteEvidence', () => { wasPrepared = true; return Promise.resolve('late'); }, () => {}, () => {}), false);
assert.equal(wasPrepared, false);
network.resolve({ ok: true, json: async () => ({}) }); await request;
assert.equal(submittingValue, false); assert.equal(manager.tryStartSubmission(), true); manager.finishSubmission();
const submitButton = elements('button').find(n => attr(n, 'className')?.value?.value === 'sf-submit');
assert.match(generate(attr(submitButton, 'disabled').value.expression).code, /submitting \|\| pendingImageCount > 0/);
assert.match(source, /cancelAll\(false\)/, 'unmount invalidates pending completions');

// Print regression: true, false, absent and non-boolean states are distinct;
// legacy path segments cannot alias, and internal record metadata stays hidden.
const schemas = await import(moduleUrl(await read('lib/formSchemas.js')));
const fonts = await import(moduleUrl(await read('lib/siteErpPrintFonts.js')));
const general = await import(moduleUrl(await read('lib/generalEcologicalSwmsTemplate.js')));
globalThis.__erpRegressionDeps = { ...schemas, ...fonts, ...general };
let renderer = await read('lib/siteErpPrint.js');
renderer = renderer.replace(/import \{ ([^}]+) \} from "[^"]+";/g, (_, names) => `const { ${names} } = globalThis.__erpRegressionDeps;`);
const { buildSiteErpPrintHtml: print } = await import(moduleUrl(renderer));
const row = html => html.match(/<tr data-field="dailyCheckinAcknowledged">[\s\S]*?<\/tr>/)?.[0];
assert.match(row(print()), /Mark if acknowledged/);
assert.doesNotMatch(row(print()), /Not marked/);
assert.match(row(print({ details: { dailyCheckinAcknowledged: true } })), /erp-box-checked[\s\S]*Marked — Yes \(true\)/);
assert.doesNotMatch(row(print({ details: { dailyCheckinAcknowledged: true } })), /Not marked/);
assert.match(row(print({ details: { dailyCheckinAcknowledged: false } })), /Not marked — No \(false\)/);
assert.match(row(print({ details: {} })), /Not recorded/);
assert.match(row(print({ details: { dailyCheckinAcknowledged: 'legacy' } })), /legacy/);
const legacy = print({ submission_key: 'SECRET_INTERNAL_KEY', details: { 'a / b': 'ONE', a: { b: 'TWO' }, arr: [{ '0': 'THREE' }], 'unsafe<key': 'FOUR' } });
for (const [path, value] of [
  ['$[&quot;a / b&quot;]', 'ONE'], ['$[&quot;a&quot;][&quot;b&quot;]', 'TWO'],
  ['$[&quot;arr&quot;][0][&quot;0&quot;]', 'THREE'], ['$[&quot;unsafe&lt;key&quot;]', 'FOUR'],
]) assert(legacy.includes(`${path}</th><td class="erp-value">${value}</td>`), path);
assert(!legacy.includes('SECRET_INTERNAL_KEY')); assert(!legacy.includes('submission_key'));
const image = 'data:image/png;base64,iVBORw0KGgo=';
const withImages = print({ details: { hospitalRouteEvidence: image, hospitalDirectionsImage: image } });
assert.equal((withImages.match(/class="erp-section erp-image-page"/g) || []).length, 2);
assert.equal((withImages.match(/class="erp-image erp-route-image"/g) || []).length, 2);
assert.match(withImages, /max-height:235mm/); assert.match(withImages, /erp-image-page\{break-before:page/);
assert.match(withImages, /See full-page image below/);
assert(print({ details: { hospitalRouteEvidence: 'legacy route reference' } }).includes('legacy route reference'));
assert.throws(() => print({ details: { hospitalDirectionsImage: 'data:image/svg+xml;base64,AA==' } }), /unsupported or invalid/);

const governance = await read('components/InternalGovernance.js');
assert.match(governance, /action: "edit_draft", storage_path: path, change_note: "Source file uploaded to draft\."/);
assert(!governance.includes('Approved file uploaded to draft.'));
console.log('PASS ERP regressions: white compositing and signature restore; upload supersession, clear, removal, navigation, errors and submit guard; print acknowledgement, unambiguous paths, metadata privacy, enlarged route images; draft audit wording');
