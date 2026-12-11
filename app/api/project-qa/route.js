import { requireSession } from '../../../lib/serverAuth';
import { requirePortalResource } from '../../../lib/portalVisibility';
import { QAError } from '../../../lib/qa/engine.mjs';
import { qaAudience, qaErrorResponse, qaDirectory, qaProjectContext, qaProjectResponse, qaPortfolio, qaCommitAction, validQAId } from '../../../lib/qa/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_BODY = 256000;
function privateResponse(response) { response.headers.set('Cache-Control', 'private, no-store, max-age=0'); response.headers.set('Vary', 'Authorization'); return response; }
function requireBearer(request) { if (!/^Bearer\s+\S+$/i.test(request.headers.get('authorization') || '')) throw new QAError('QA_UNAUTHENTICATED', 'An authenticated Bearer session is required.', 401); }
async function authorize(request, body = null) {
  requireBearer(request);
  let access;
  try { access = await requireSession(request); } catch (error) { if (/Supabase server configuration is incomplete/i.test(error?.message || '')) throw new QAError('QA_CONFIG_REQUIRED', 'The authenticated QA service is not configured in this development environment.', 503); throw error; }
  if (access.error) return { error: privateResponse(access.error) };
  const audience = qaAudience(access, request, body);
  // Staff-mode administrators use the same resource and project boundaries as staff.
  const scopedAccess = audience === 'staff' ? { ...access, isAdmin: false } : access;
  const permission = await requirePortalResource(scopedAccess, audience === 'staff' ? 'staff.qa' : 'admin.projects.qa');
  if (permission) return { error: privateResponse(permission) };
  const now = new Date().toISOString(), directory = await qaDirectory(access.admin, now);
  return { access: scopedAccess, audience, now, directory };
}
function errorResponse(error) { return privateResponse(qaErrorResponse(error) || Response.json({ error: 'Project QA could not complete the response. Reload the workspace to confirm its persisted version before retrying.', code: 'QA_SERVER_ERROR' }, { status: 500 })); }
export async function GET(request) {
  try {
    const auth = await authorize(request); if (auth.error) return auth.error;
    const { access, audience, directory, now } = auth, params = new URL(request.url).searchParams, projectId = params.get('projectId');
    if (projectId) { validQAId(projectId); const context = await qaProjectContext(access, projectId, audience, directory, now); return privateResponse(Response.json(await qaProjectResponse(access, context, audience))); }
    const offset = Number(params.get('offset') || 0), limit = Number(params.get('limit') || 25);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new QAError('QA_INVALID_INPUT', 'Use an offset from 0 to 10000 and a limit from 1 to 50.');
    return privateResponse(Response.json(await qaPortfolio(access, audience, directory, now, offset, limit)));
  } catch (error) { return errorResponse(error); }
}
export async function POST(request) {
  try {
    requireBearer(request);
    if (Number(request.headers.get('content-length')) > MAX_BODY) throw new QAError('QA_LIMIT', 'QA requests must be smaller than 256 KB.', 413);
    const raw = await request.text(); if (raw.length > MAX_BODY) throw new QAError('QA_LIMIT', 'QA requests must be smaller than 256 KB.', 413);
    let body; try { body = JSON.parse(raw); } catch { throw new QAError('QA_INVALID_INPUT', 'Provide a valid JSON action object.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new QAError('QA_INVALID_INPUT', 'Provide a JSON action object.');
    const auth = await authorize(request, body); if (auth.error) return auth.error;
    const { access, audience, directory, now } = auth, projectId = validQAId(body.projectId), context = await qaProjectContext(access, projectId, audience, directory, now);
    return privateResponse(Response.json(await qaCommitAction(access, context, audience, body)));
  } catch (error) { return errorResponse(error); }
}
