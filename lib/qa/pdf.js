import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, PageSizes, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { taskDefinitions, GATES } from './engine.mjs';

// A complete snapshot is returned or the export fails explicitly. Never trim records.
// Allow ordinary generated plans plus retained revisions, not only tiny models.
export const MAX_QA_PDF_PAGES = 300;
export const MAX_QA_PDF_WORKSPACE_CHARS = 8000000;
export const MAX_QA_PDF_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_LINES = 24000;
const MARGIN = 36;
const [PORTRAIT_WIDTH, PORTRAIT_HEIGHT] = PageSizes.A4;
const WIDTH = PORTRAIT_HEIGHT, HEIGHT = PORTRAIT_WIDTH, CONTENT = WIDTH - 2 * MARGIN;
const TOP = HEIGHT - 113, BOTTOM = 51;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EXACT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFINITIONS = new Map(taskDefinitions.map(item => [item.id, item]));
const GATE_DEFINITIONS = new Map(GATES.map(item => [item.id, item]));
const color = hex => rgb(...hex.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16) / 255));
const PALETTE = { forest: color('244638'), sage: color('E9EFEA'), blue: color('4197D0'), earth: color('A87C4F'), charcoal: color('25312D'), white: rgb(1, 1, 1) };
const label = value => String(value).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const personKey = key => /(?:owner|reviewer|approver|actor|author|delegate|authority|user|staff|person|assessor|projectManager|seniorEcologist)(?:_?ids?)$/i.test(key) || /(?:By|_by)$/.test(key);
const commercial = (id, item) => String(id).startsWith('00.04.') || item?.definition?.sectionId === '00.04' || item?.sectionId === '00.04' || (item?.definition?.id?.startsWith('A1.') && /budget|quotation|proposal|cost/i.test(item.definition.title || ''));
const status = value => value == null ? 'Not recorded' : String(value).replace(/_/g, ' ');

export class QAPdfError extends Error {
  constructor(code, message, statusCode = 413) { super(message); this.name = 'QAPdfError'; this.code = code; this.status = statusCode; }
}
function limit(message) { throw new QAPdfError('QA_PDF_LIMIT', message); }

/** Build only an already-authorised, single-project GET snapshot. No database access. */
export async function buildProjectQAPdf(data, { generatedAt = new Date().toISOString() } = {}) {
  const workspace = data?.workspace, project = data?.project;
  if (!workspace || !project?.id || workspace.projectId !== project.id) throw new QAPdfError('QA_PDF_INVALID_SNAPSHOT', 'A matching selected project and authorised QA workspace are required.', 409);
  const timestamp = new Date(generatedAt);
  if (!Number.isFinite(timestamp.getTime())) throw new QAPdfError('QA_PDF_INVALID_SNAPSHOT', 'A valid snapshot generation timestamp is required.', 400);
  let serialized;
  try { serialized = JSON.stringify(workspace); } catch { throw new QAPdfError('QA_PDF_INVALID_SNAPSHOT', 'The QA snapshot must contain serialisable records.', 409); }
  if (serialized.length > MAX_QA_PDF_WORKSPACE_CHARS) limit('The workspace exceeds the 8 MB retained-record limit. No PDF was generated.');
  serialized = null;
  if (Buffer.byteLength(JSON.stringify(data), 'utf8') > MAX_QA_PDF_RESPONSE_BYTES) limit('The authorised snapshot exceeds the 32 MB export input limit. No PDF was generated.');
  const staff = new Map((data.staff || []).map(person => [person.id, person.name]));
  const personName = id => {
    if (!id) return 'Unassigned';
    const name = staff.get(id);
    return typeof name === 'string' && name.trim() && !EXACT_UUID.test(name.trim()) ? name.replace(UUID, 'Allocated person') : 'Allocated person';
  };
  // Blocker messages can contain personnel UUIDs even after the GET projection.
  const readable = value => String(value ?? 'Not recorded').replace(UUID, id => personName(id));
  const isStaff = data.capabilities?.audience !== 'admin';
  const restricted = item => item?.restricted || (isStaff && item?.classification === 'restricted');
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regularBytes, boldBytes] = await Promise.all([
    readFile(path.join(process.cwd(), 'public', 'fonts', 'Quicksand-Regular.ttf')),
    readFile(path.join(process.cwd(), 'public', 'fonts', 'Quicksand-Bold.ttf')),
  ]);
  const regular = await pdf.embedFont(regularBytes, { subset: true });
  const bold = await pdf.embedFont(boldBytes, { subset: true });
  const supportedGlyphs = new Set(regular.getCharacterSet());
  // Repeated table cells and individual glyphs otherwise invoke fontkit for
  // every retained revision. Cache exact measurements, with a bounded size.
  const measurements = new Map([[regular, new Map()], [bold, new Map()]]);
  const measure = (text, size, font) => {
    const cache = measurements.get(font), key = `${size}:${text}`;
    if (cache.has(key)) return cache.get(key);
    const width = font.widthOfTextAtSize(text, size);
    if (cache.size < 20000 && text.length < 1024) cache.set(key, width);
    return width;
  };
  let logo = null;
  try { logo = await pdf.embedPng(await readFile(path.join(process.cwd(), 'public', 'ec-qa-logo.png'))); } catch { /* Text branding remains usable in packaged deployments without public assets. */ }
  const glyphs = new Map();
  const encode = value => {
    let text = '';
    for (const char of String(value).replace(/\r\n?/g, '\n').replace(/\t/g, '    ')) {
      if (char === '\n') { text += char; continue; }
      if (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) { text += ' '; continue; }
      if (!glyphs.has(char)) glyphs.set(char, supportedGlyphs.has(char.codePointAt(0)) ? char : `[U+${char.codePointAt(0).toString(16).toUpperCase()}]`);
      text += glyphs.get(char);
    }
    return text;
  };
  let page, y, currentSection = 'Project QA', linesDrawn = 0;
  const draw = (text, x, baseline, size = 9, font = regular, fill = PALETTE.charcoal) => {
    if (++linesDrawn > MAX_LINES) limit(`The complete snapshot exceeds the ${MAX_LINES.toLocaleString('en-AU')} line export limit. No PDF was generated; use a reviewed archival process.`);
    page.drawText(text, { x, y: baseline, size, font, color: fill });
  };
  // Width-aware wrapping also splits long URLs and IDs. Nothing is ellipsised in
  // body content; repeated furniture alone uses a short project heading.
  const wrap = (value, width = CONTENT, size = 9, font = regular) => {
    const output = [];
    const push = line => { if (output.length >= MAX_LINES) limit('A QA field exceeds the complete PDF line limit. No PDF was generated.'); output.push(line); };
    for (const paragraph of encode(value).split('\n')) {
      if (!paragraph) { push(''); continue; }
      let line = '';
      for (const token of paragraph.split(/(\s+)/).filter(Boolean)) {
        // Do not shape an unbounded URL/word in a single fontkit operation.
        if (token.length < 1024 && measure(line + token, size, font) <= width) { line += token; continue; }
        if (line.trim()) { push(line.trimEnd()); line = ''; }
        let part = '', partWidth = 0;
        for (const char of token.trimStart()) {
          const charWidth = measure(char, size, font);
          if (partWidth + charWidth > width && part) { push(part); part = ''; partWidth = 0; }
          part += char; partWidth += charWidth;
        }
        line = part;
      }
      if (line) push(line.trimEnd());
    }
    return output;
  };
  const short = (value, width, size, font = regular) => {
    let text = encode(value).replace(/\n/g, ' ');
    if (measure(text, size, font) <= width) return text;
    while (text && measure(`${text}...`, size, font) > width) text = text.slice(0, -1);
    return `${text}...`;
  };
  const preview = data.source === 'preview' || data.preview === true || workspace.source === 'preview' || workspace.preview === true || data.provenance?.source === 'preview' || data.capabilities?.preview === true;
  const source = preview ? 'SOURCE PREVIEW — synthetic, not a live project record' : workspace.version === 0 ? 'UNSAVED WORKSPACE — initial status, not a persisted QA record' : 'Authorised current project snapshot';
  const newPage = () => {
    if (pdf.getPageCount() >= MAX_QA_PDF_PAGES) limit(`The complete snapshot exceeds ${MAX_QA_PDF_PAGES} landscape A4 pages. No PDF was generated; use a reviewed archival process.`);
    page = pdf.addPage([WIDTH, HEIGHT]);
    page.drawRectangle({ x: 0, y: HEIGHT - 8, width: WIDTH, height: 8, color: PALETTE.forest });
    if (logo) page.drawImage(logo, { x: MARGIN, y: HEIGHT - 62, width: 151, height: 151 * logo.height / logo.width });
    else draw('Ecology Consulting', MARGIN, HEIGHT - 43, 17, bold, PALETTE.forest);
    draw('PROJECT QUALITY ASSURANCE', 216, HEIGHT - 37, 15, bold, PALETTE.forest);
    draw(short(readable(project.name || 'Selected project'), CONTENT, 10, bold), MARGIN, HEIGHT - 82, 10, bold);
    draw(short(`${source} | Workspace v${workspace.version ?? 'Not recorded'} | ${currentSection}`, CONTENT, 8), MARGIN, HEIGHT - 97, 8, regular, PALETTE.earth);
    page.drawLine({ start: { x: MARGIN, y: HEIGHT - 105 }, end: { x: WIDTH - MARGIN, y: HEIGHT - 105 }, thickness: 1, color: PALETTE.blue });
    y = TOP;
  };
  const ensure = height => { if (!page || y - height < BOTTOM) newPage(); };
  const paragraph = (value, { indent = 0, size = 9, font = regular, fill = PALETTE.charcoal, after = 3 } = {}) => {
    const width = CONTENT - indent;
    for (const line of wrap(value, width, size, font)) { ensure(size + 4); draw(line, MARGIN + indent, y - size, size, font, fill); y -= size + 4; }
    y -= after;
  };
  const section = title => {
    currentSection = readable(title);
    ensure(43);
    const titleLines = wrap(currentSection, CONTENT - 16, 12, bold);
    for (const line of titleLines) {
      ensure(25);
      page.drawRectangle({ x: MARGIN, y: y - 23, width: CONTENT, height: 23, color: PALETTE.sage });
      draw(line, MARGIN + 8, y - 16, 12, bold, PALETTE.forest); y -= 25;
    }
    y -= 4;
  };
  const scalar = (key, value) => {
    if (personKey(key)) return Array.isArray(value) ? (value.length ? value.map(personName).join('; ') : 'Unassigned') : personName(value);
    // Record UUIDs and stable evidence URLs are not personnel labels. Retain
    // them verbatim so the exported package still references exact originals.
    if (/^(?:id|entity_id|project_id|projectId|url|href|supersedesId|evidenceIds|deliverableIds|componentIds|outputIds|componentId|outputId|deliverableId|delegationId|planId|activityId|reference|scopes|scope)$/.test(key)) return String(value ?? 'Not recorded');
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    return readable(value);
  };
  // References reuse only byte-identical retained definitions. A changed
  // revision gets its own entry; commercial/restricted definitions never enter
  // this dictionary. The same references work inside historic plan snapshots.
  const definitionRegistry = new Map();
  const definitionReference = definition => {
    const identity = JSON.stringify(definition);
    if (!definitionRegistry.has(identity)) definitionRegistry.set(identity, { reference: `D${String(definitionRegistry.size + 1).padStart(3, '0')}`, definition });
    return definitionRegistry.get(identity).reference;
  };
  const simple = value => value == null || typeof value !== 'object' || Array.isArray(value) && value.every(child => child == null || typeof child !== 'object');
  const field = (key, value) => {
    if (Array.isArray(value) && !personKey(key)) return `${label(key)} (${value.length}): ${value.length ? value.map(child => scalar(key, child)).join('; ') : 'None recorded'}`;
    return `${label(key)}: ${scalar(key, value)}`;
  };
  // Walk all retained fields, not just known UI fields, so evolving submissions,
  // decision packages and exact-version evidence snapshots remain traceable.
  const record = (value, title, depth = 0, key = '') => {
    if (depth > 32) limit('A QA record exceeds the supported nesting depth. No PDF was generated.');
    const indent = Math.min(depth * 12, 144);
    if (value == null || typeof value !== 'object') { paragraph(`${label(title)}: ${scalar(key, value)}`, { indent }); return; }
    if (personKey(key) && Array.isArray(value)) { paragraph(`${label(title)}: ${scalar(key, value)}`, { indent }); return; }
    if (restricted(value) || commercial(value.id || key, value)) {
      paragraph(`${label(title)}: Restricted record — details withheld`, { indent });
      for (const metadata of ['id', 'version', 'status', 'classification']) if (value[metadata] != null) paragraph(`${label(metadata)}: ${scalar(metadata, value[metadata])}`, { indent: indent + 12 });
      return;
    }
    if (key === 'definition') { paragraph(`${label(title)}: ${definitionReference(value)} — exact retained definition in the dictionary`, { indent }); return; }
    if (['components', 'outputs', 'tasks'].includes(key) && !Array.isArray(value)) {
      paragraph(`${label(title)} (${Object.keys(value).length})`, { indent, font: bold, fill: PALETTE.forest });
      renderItems(Object.entries(value), label(title));
      return;
    }
    const entries = Array.isArray(value) ? value.map((child, index) => [String(index + 1), child]) : Object.entries(value);
    if (!entries.length) { paragraph(`${label(title)}: None recorded`, { indent }); return; }
    if (!Array.isArray(value) && entries.every(([, child]) => simple(child))) {
      paragraph(`${label(title)} | ${entries.map(([childKey, child]) => field(childKey, child)).join(' | ')}`, { indent, size: 8, after: 2 });
      return;
    }
    paragraph(`${label(title)}${Array.isArray(value) ? ` (${value.length})` : ''}`, { indent, font: bold, fill: PALETTE.forest });
    if (Array.isArray(value)) {
      for (const [childKey, child] of entries) record(child, `${title} ${childKey} of ${value.length}`, depth + 1, key);
    } else {
      // Combine scalar metadata, including explicit nulls and empty lists,
      // without shortening any value. Populated nested packages remain complete.
      const fields = entries.filter(([, child]) => simple(child));
      if (fields.length) paragraph(fields.map(([childKey, child]) => field(childKey, child)).join(' | '), { indent: Math.min(indent + 12, 144) });
      for (const [childKey, child] of entries.filter(([, child]) => !simple(child))) record(child, childKey, depth + 1, childKey);
    }
  };
  const table = (headings, widths, rows) => {
    const tableHeader = () => {
      const cells = headings.map((heading, i) => wrap(heading, widths[i] - 12, 8, bold));
      const height = Math.max(...cells.map(cell => cell.length)) * 11 + 10;
      ensure(height + 24);
      page.drawRectangle({ x: MARGIN, y: y - height, width: CONTENT, height, color: PALETTE.forest });
      let x = MARGIN;
      cells.forEach((cell, i) => { cell.forEach((line, j) => draw(line, x + 6, y - 14 - j * 11, 8, bold, PALETTE.white)); x += widths[i]; });
      y -= height;
    };
    tableHeader();
    let rowIndex = 0;
    for (const row of rows) {
      const cells = row.map((cell, index) => wrap(index === 0 ? String(cell) : readable(cell), widths[index] - 12, 8));
      const count = Math.max(...cells.map(cell => cell.length));
      let offset = 0;
      while (offset < count) {
        if (y - 20 < BOTTOM) { newPage(); tableHeader(); }
        const available = Math.floor((y - BOTTOM - 8) / 11);
        const remaining = count - offset;
        if (offset === 0 && remaining * 11 + 8 <= TOP - BOTTOM - 45 && remaining > available) { newPage(); tableHeader(); continue; }
        const take = Math.min(remaining, available);
        if (take < 1) { newPage(); tableHeader(); continue; }
        const height = take * 11 + 8;
        if (rowIndex % 2 === 0) page.drawRectangle({ x: MARGIN, y: y - height, width: CONTENT, height, color: PALETTE.sage });
        let x = MARGIN;
        cells.forEach((cell, i) => { cell.slice(offset, offset + take).forEach((line, j) => draw(line, x + 6, y - 12 - j * 11, 8)); x += widths[i]; });
        page.drawLine({ start: { x: MARGIN, y: y - height }, end: { x: WIDTH - MARGIN, y: y - height }, thickness: 0.25, color: PALETTE.sage });
        y -= height; offset += take;
        if (offset < count) { newPage(); tableHeader(); }
      }
      rowIndex += 1;
    }
    y -= 8;
  };
  const dates = item => [['Due', item.dueDate], ['Complete', item.completedAt], ['Review', item.reviewedAt], ['Approve', item.approvedAt]].filter(([, value]) => value != null).map(([name, value]) => `${name}: ${value}`).join('\n') || 'No dates recorded';
  const versions = item => `v${item.version ?? '-'}; S/R/A: ${item.submission?.version ?? '-'}/${item.review?.version ?? '-'}/${item.approval?.version ?? '-'}`;
  const people = item => !item.ownerId && !item.reviewerId && !item.approverId ? 'All roles unassigned' : `Owner: ${personName(item.ownerId)}\nReviewer: ${personName(item.reviewerId)}\nApprover: ${personName(item.approverId)}`;
  const tableItem = (id, item, title) => [id, restricted(item) || commercial(id, item) ? 'Commercial/restricted control — metadata only' : title, status(item.status), people(item), dates(item), versions(item)];
  const widths = [49, 191, 83, 151, 171, CONTENT - 645];
  const headings = ['Record', 'Task / control', 'Current status', 'Named allocations', 'Due / completion / decisions', 'Exact versions'];
  const displayed = new Set(['id', 'title', 'status', 'ownerId', 'reviewerId', 'approverId', 'dueDate', 'completedAt', 'reviewedAt', 'approvedAt', 'version']);
  const details = (id, item, title, omitDefinition = false) => {
    const fields = Object.entries(item).filter(([key, value]) => !displayed.has(key) && !(omitDefinition && key === 'definition') && value != null && (!Array.isArray(value) || value.length) && (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length));
    if (!fields.length) return;
    currentSection = `${title} ${id} — current v${item.version ?? 'Not recorded'} details`;
    if (restricted(item) || commercial(id, item)) { paragraph(`${currentSection}: Commercial/restricted control: status and allocation metadata only. Evidence, comments and decision detail withheld.`); return; }
    const metadata = fields.filter(([, value]) => simple(value));
    const definition = fields.find(([key, value]) => key === 'definition' && value && typeof value === 'object');
    const compact = [...metadata.map(([key, value]) => field(key, value)), ...(definition ? [`Definition: ${definitionReference(definition[1])} — exact retained dictionary entry`] : [])];
    paragraph([currentSection, ...compact].join(' | '), { size: 8, after: 2 });
    for (const [key, value] of fields.filter(([key, value]) => key !== 'definition' && !simple(value))) record(value, key, 1, key);
  };
  const renderItems = (entries, title) => {
    if (!entries.length) { paragraph(`No ${title.toLowerCase()} recorded.`); return; }
    // Component keys may contain an exact output UUID. Give them enough width
    // and repeat a single header only at page boundaries, not for every item.
    table(headings, [119, 211, 73, 121, 141, CONTENT - 665], entries.map(([id, item]) => tableItem(id, item, item.title || item.definition?.title || title)));
    for (const [id, item] of entries) details(id, item, title);
  };

  newPage();
  section('Current QA status');
  paragraph('Current status snapshot — not an approval or release', { font: bold, size: 12, fill: PALETTE.earth });
  paragraph(source, { font: bold });
  paragraph(`Generated: ${timestamp.toISOString()} | Audience: ${isStaff ? 'Staff — restricted evidence withheld' : 'Administrator'} | Project type: ${workspace.projectType || 'Not recorded'}`);
  // Project identity is a deliberate record reference, not a personnel identifier.
  paragraph(`Project reference: ${project.id}`);
  paragraph(`Client: ${readable(project.client_name || 'Not recorded')} | Project status: ${status(project.status)} | Workspace version: ${workspace.version ?? 'Not recorded'} | Template: ${readable(workspace.templateVersion || 'Not recorded')}`);
  paragraph('All statuses are exported, including draft, unassigned and blocked work. Evidence references and decision packages retain their recorded versions; generation does not approve, release or save QA.');
  paragraph('Typography: embedded corporate Quicksand. Characters outside the supplied font are preserved as [U+code] references.');
  paragraph('Commercial controls are metadata-only in this PDF. Restricted records follow the authorised audience. Evidence links are references, not downloaded or attached documents.');
  paragraph('Compact tables: v is the current version; S/R/A are the submission/review/approval versions; a dash means none recorded. Absent dates are not recorded. Empty evidence, comments, histories, snapshots and decision packages have no detail entry. Every populated field is retained; identical definitions are printed once and referenced as D001, D002 and so on.');
  paragraph(`Complete-export limits: ${MAX_QA_PDF_PAGES} landscape A4 pages, ${MAX_LINES.toLocaleString('en-AU')} drawn lines, 8 million workspace characters, 32 MB authorised input and 20 MB PDF output. Oversized records fail explicitly; no evidence or history is trimmed.`);
  record(Object.fromEntries(Object.entries(data.summary || {}).filter(([key]) => !['stages', 'gates'].includes(key))), 'QA summary');

  section('Governance and delegation');
  record(workspace.governance || {}, 'Governance');
  record(workspace.delegations || {}, 'Delegations');
  if (workspace.governanceHistory?.length) record(workspace.governanceHistory, 'Governance history');
  section('Stage status');
  const stages = data.summary?.stages || [];
  if (stages.length) table(['Stage', 'Title', 'Total tasks', 'Applicable', 'Accepted', 'Approved N/A'], [49, 341, 95, 95, 95, CONTENT - 675], stages.map(stage => [stage.id, stage.title, stage.total, stage.applicable, stage.accepted, stage.naApproved]));
  else paragraph('No stage summary was returned in this snapshot.');
  section('Gates and current blockers');
  for (const [id, gate] of Object.entries(workspace.gates || {})) {
    const summary = (data.summary?.gates || []).find(item => item.id === id);
    currentSection = `Gate ${id}`;
    table(headings, widths, [tableItem(id, gate, summary?.title || GATE_DEFINITIONS.get(id)?.title || gate.title || 'Gate')]);
    paragraph(`Readiness: ${summary ? summary.ready ? 'Ready for the next required decision' : 'Blocked' : 'Not recorded'} — this is not approval.`);
    if (summary) record(summary.blockers || [], `${id} blockers`);
    details(id, gate, 'Gate');
  }
  section('Tasks by stage');
  const taskEntries = Object.entries(workspace.tasks || {});
  const groups = new Map();
  for (const [id, item] of taskEntries) { const stageId = item.stageId || item.definition?.stageId || DEFINITIONS.get(id)?.stageId || 'Other'; if (!groups.has(stageId)) groups.set(stageId, []); groups.get(stageId).push([id, item]); }
  if (!taskEntries.length) paragraph('No task records in this snapshot.');
  for (const [stageId, entries] of groups) {
    const title = stages.find(stage => stage.id === stageId)?.title || 'Task records';
    section(`Stage ${stageId} — ${title}`);
    // Every returned task is included, including unknown future catalogue IDs.
    table(headings, widths, entries.map(([id, item]) => tableItem(id, item, commercial(id, item) || item.restricted ? 'Commercial/restricted control — metadata only' : item.title || item.definition?.title || DEFINITIONS.get(id)?.title || 'Task')));
    for (const [id, item] of entries) details(id, item, 'Task', true);
  }
  section('Field plans and personal acknowledgements');
  for (const [id, plan] of Object.entries(workspace.plans || {})) {
    table(headings, widths, [tableItem(id, plan, plan.title || 'Field-event plan')]); details(id, plan, 'Plan');
  }
  if (!Object.keys(workspace.plans || {}).length) paragraph('No field plans recorded.');
  record(workspace.acknowledgements || [], 'Personal acknowledgements');
  section('Issues and release status');
    record(workspace.issues || {}, 'Issues');
    record(workspace.release || {}, 'Release');

  if (workspace.deliverableQA) {
    const dynamic = workspace.deliverableQA;
    section('Deliverable QA — exact current model');
    if (typeof data.deliverableSourceCurrent === 'boolean') paragraph(`Saved deliverable source: ${data.deliverableSourceCurrent ? 'Current — matches this QA model' : 'Changed — this QA model does not match the current saved deliverables'}`, { font: bold, fill: PALETTE.earth });
    record({ version: dynamic.version, status: dynamic.status, libraryVersion: dynamic.libraryVersion }, 'Deliverable QA model identity');
    record(dynamic.deliverables || [], 'Deliverables');
    record(dynamic.triggerDecisions || [], 'Trigger decisions');
    for (const collection of ['components', 'outputs']) {
      section(`Deliverable QA ${collection}`);
      const entries = Object.entries(dynamic[collection] || {});
      renderItems(entries, label(collection));
    }
    const extra = Object.fromEntries(Object.entries(dynamic).filter(([key]) => !['version', 'status', 'libraryVersion', 'deliverables', 'triggerDecisions', 'components', 'outputs'].includes(key)));
    if (Object.keys(extra).length) record(extra, 'Other deliverable QA model fields');
  }
  if (Array.isArray(data.deliverables) && data.deliverables.length) { section('Current saved project deliverable references'); record(data.deliverables, 'Saved deliverables'); }
  section('Audit metadata returned with this snapshot');
  paragraph(`This section contains the ${Array.isArray(data.audit) ? data.audit.length : 0} audit records returned by the protected dashboard GET (latest 50 at most), not the full service-only before/after audit ledger.`);
  record(data.audit || [], 'Audit records');
  const known = new Set(['projectId', 'projectType', 'templateVersion', 'version', 'governance', 'delegations', 'governanceHistory', 'gates', 'tasks', 'plans', 'acknowledgements', 'issues', 'release', 'deliverableQA']);
  const other = Object.fromEntries(Object.entries(workspace).filter(([key]) => !known.has(key)));
  if (Object.keys(other).length) { section('Additional returned QA snapshot fields'); record(other, 'Workspace metadata'); }
  if (definitionRegistry.size) {
    section('Exact retained definition dictionary');
    paragraph('Each reference identifies the complete definition returned in this snapshot. Identical current and historical definitions share a reference. Distinct retained wording or revisions have separate entries.');
    for (const { reference, definition } of definitionRegistry.values()) {
      // Equal scalar fields (often title/name/acceptanceCriteria) are labelled
      // together with their exact shared value, rather than repeating wording.
      const groups = new Map(), nested = [];
      for (const [key, value] of Object.entries(definition)) {
        if (!simple(value)) { nested.push([key, value]); continue; }
        const identity = JSON.stringify(value);
        if (!groups.has(identity)) groups.set(identity, { keys: [], value });
        groups.get(identity).keys.push(key);
      }
      const fields = [...groups.values()].map(({ keys, value }) => keys.length === 1 ? field(keys[0], value) : `${keys.map(label).join(' / ')}${Array.isArray(value) ? ` (${value.length})` : ''}: ${Array.isArray(value) ? value.length ? value.map(child => scalar(keys[0], child)).join('; ') : 'None recorded' : scalar(keys[0], value)}`);
      paragraph(`${reference} — ${definition.id || 'Definition'} | ${fields.join(' | ')}`, { size: 8, after: 5 });
      for (const [key, value] of nested) record(value, key, 1, key);
    }
  }

  const pageCount = pdf.getPageCount();
  for (let i = 0; i < pageCount; i += 1) {
    page = pdf.getPage(i);
    page.drawLine({ start: { x: MARGIN, y: 40 }, end: { x: WIDTH - MARGIN, y: 40 }, thickness: 0.6, color: PALETTE.blue });
    draw(encode('Ecology Consulting | Current status snapshot — not an approval or release'), MARGIN, 27, 8, regular, PALETTE.forest);
    const pageNumber = `Page ${i + 1} of ${pageCount}`;
    draw(pageNumber, WIDTH - MARGIN - regular.widthOfTextAtSize(pageNumber, 8), 27, 8, regular, PALETTE.charcoal);
    draw(encode(`Generated ${timestamp.toISOString()} | Workspace v${workspace.version ?? 'Not recorded'} | ${preview ? 'Source preview' : workspace.version === 0 ? 'Unsaved workspace' : 'Authorised snapshot'}`), MARGIN, 15, 7, regular, PALETTE.earth);
  }
  pdf.setTitle(encode(`Project QA — ${readable(project.name || 'Selected project')}`));
  pdf.setAuthor('Ecology Consulting');
  pdf.setSubject(encode(`Current status snapshot — not an approval or release; workspace v${workspace.version ?? 'Not recorded'}; ${source}`));
  pdf.setCreator('Ecology Consulting Project QA');
  pdf.setCreationDate(timestamp); pdf.setModificationDate(timestamp);
  const bytes = await pdf.save();
  if (bytes.length > 20 * 1024 * 1024) limit('The complete PDF exceeds the 20 MB output limit. No PDF was returned.');
  return bytes;
}
