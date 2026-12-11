import { guardQAGate, qaSchemaMissing } from './server';

export async function guardQAArchive(access, projectId) {
  const blocked = await guardQAGate(access, projectId, 'GF');
  if (blocked) return blocked;
  const { data, error } = await access.admin.from('project_qa_workspaces').select('workspace').eq('project_id', projectId).limit(1).maybeSingle();
  if (error) {
    if (qaSchemaMissing(error)) return null;
    return Response.json({ error: 'QA archive verification failed.', code: 'QA_ARCHIVE_CHECK_FAILED' }, { status: 503 });
  }
  if (!data) return null;
  const w = data.workspace;
  const current = record => record.finalGateVersion === w.gates.GF.version && record.evidence && record.declaration;
  if (w.release.status !== 'archived' || !w.release.submissions.some(current) || !w.release.archives.some(current)) return Response.json({ error: 'Record the current final submission receipt and QA archive evidence before archiving this project.', code: 'QA_ARCHIVE_REQUIRED' }, { status: 409 });
  return null;
}

export async function saveQASchedule(access, projectId, schedule) {
  const { data, error } = await access.admin.from('project_qa_workspaces').select('version').eq('project_id', projectId).limit(1).maybeSingle();
  if (error) {
    if (qaSchemaMissing(error)) return null;
    return Response.json({ error: 'QA schedule verification failed. No schedule was saved.', code: 'QA_SCHEDULE_CHECK_FAILED' }, { status: 503 });
  }
  if (!data) return null;
  const saved = await access.admin.rpc('project_qa_save_schedule', { p_project_id: projectId, p_actor_id: access.user.id, p_expected_qa_version: data.version, p_schedule: schedule });
  if (saved.error) {
    const code = String(saved.error.message || '').match(/(QA_[A-Z_]+):/)?.[1] || (qaSchemaMissing(saved.error) ? 'QA_SCHEMA_REQUIRED' : 'QA_SCHEDULE_FAILED');
    return Response.json({ error: code === 'QA_SCHEMA_REQUIRED' ? 'The reviewed atomic QA schedule migration must be installed. No schedule was saved.' : saved.error.message, code }, { status: code === 'QA_SCHEMA_REQUIRED' ? 503 : 409 });
  }
  return Response.json(saved.data, { headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } });
}
