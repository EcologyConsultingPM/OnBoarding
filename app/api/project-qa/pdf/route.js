import { GET as getProjectQA } from '../route';
import { buildProjectQAPdf, QAPdfError, MAX_QA_PDF_RESPONSE_BYTES } from '../../../../lib/qa/pdf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function privateResponse(response) {
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  const vary = response.headers.get('Vary');
  response.headers.set('Vary', vary && !vary.toLowerCase().split(',').map(value => value.trim()).includes('authorization') ? `${vary}, Authorization` : vary || 'Authorization');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  return response;
}
function failure(code, error, status) { return privateResponse(Response.json({ error, code }, { status })); }
function filename(project, generatedAt) {
  const name = String(project.name || 'project').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'project';
  // Only ASCII letters, digits, dashes and underscores reach Content-Disposition.
  return `ecology-consulting-project-qa-${name}-${generatedAt.slice(0, 10)}.pdf`;
}
async function boundedJson(response) {
  if (Number(response.headers.get('Content-Length')) > MAX_QA_PDF_RESPONSE_BYTES) throw new QAPdfError('QA_PDF_LIMIT', 'The authorised snapshot exceeds the 32 MB export input limit. No PDF was generated.');
  const reader = response.body?.getReader();
  if (!reader) throw new QAPdfError('QA_PDF_INVALID_SNAPSHOT', 'The protected QA service returned no project snapshot.', 502);
  const chunks = []; let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_QA_PDF_RESPONSE_BYTES) { await reader.cancel(); throw new QAPdfError('QA_PDF_LIMIT', 'The authorised snapshot exceeds the 32 MB export input limit. No PDF was generated.'); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks, total).toString('utf8')); } catch { throw new QAPdfError('QA_PDF_INVALID_SNAPSHOT', 'The protected QA service returned an invalid project snapshot.', 502); }
}

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const projectIds = url.searchParams.getAll('projectId');
    // Never delegate a missing selection: the protected GET would return a
    // portfolio. Auth itself is performed ONLY by that existing protected GET.
    if (projectIds.length !== 1 || !projectIds[0].trim()) return failure('QA_PROJECT_REQUIRED', 'Select exactly one project before exporting its QA dashboard.', 400);
    const projectId = projectIds[0];
    url.pathname = '/api/project-qa';
    url.searchParams.delete('offset'); url.searchParams.delete('limit');
    const protectedRequest = new Request(url, { method: 'GET', headers: request.headers, signal: request.signal });
    const authorised = await getProjectQA(protectedRequest);
    if (!authorised.ok) return privateResponse(authorised);
    const data = await boundedJson(authorised);
    if (!data?.project || !data?.workspace || data.project.id !== projectId || data.workspace.projectId !== projectId || data.projects) return failure('QA_PDF_INVALID_SNAPSHOT', 'The protected QA response does not match the selected project.', 409);
    const generatedAt = new Date().toISOString();
    const pdf = await buildProjectQAPdf(data, { generatedAt });
    return privateResponse(new Response(pdf, { status: 200, headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename(data.project, generatedAt)}"`,
      'Content-Length': String(pdf.byteLength),
    } }));
  } catch (error) {
    if (error instanceof QAPdfError) return failure(error.code, error.message, error.status);
    return failure('QA_PDF_ERROR', 'The project QA PDF could not be generated. Reload the selected workspace and retry.', 500);
  }
}
