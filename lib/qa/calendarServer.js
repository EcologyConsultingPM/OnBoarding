import { requirePortalResource } from '../portalVisibility';
import { qaDeadlineEvents } from './calendar.mjs';

const unavailable = error => ['42P01', 'PGRST205', 'PGRST204'].includes(error?.code);

export async function loadQADeadlineEvents(access, projects, rangeStart, rangeEnd, calendarActivities = []) {
  if (access.user.user_metadata?.staff_directory_active === false) return { events: [], ready: false, code: 'QA_INACTIVE_ACTOR' };
  const administrative = access.isAdmin && !access.qaStaffAudience;
  const denied = await requirePortalResource(access, administrative ? 'admin.projects.qa' : 'staff.qa');
  if (denied) return { events: [], ready: false, code: 'QA_VISIBILITY_DISABLED' };
  let projectIds = [...projects.keys()];
  if (!administrative && projectIds.length) {
    const allocated = await access.admin.from('project_allocations').select('project_id')
      .eq('staff_user_id', access.user.id).eq('active', true).in('project_id', projectIds);
    if (allocated.error) throw allocated.error;
    const allowed = new Set((allocated.data || []).map(row => row.project_id));
    for (const project of projects.values()) {
      if (project.status !== 'active') continue;
      if ([project.project_lead_user_id, project.overseeing_senior_ecologist_user_id].includes(access.user.id)) allowed.add(project.id);
    }
    for (const activity of calendarActivities) {
      if (activity.staff_user_id === access.user.id && ['accepted', 'actioned'].includes(activity.assignment_acceptance_status)) allowed.add(activity.project_id);
    }
    projectIds = projectIds.filter(id => allowed.has(id) && projects.get(id).status === 'active');
  }
  if (!projectIds.length) return { events: [], ready: true };
  const workspaces = [];
  // Bound each source read, and paginate rather than relying on Supabase's default cap.
  for (let offset = 0; ; offset += 100) {
    const result = await access.admin.from('project_qa_workspaces').select('project_id,workspace')
      .in('project_id', projectIds).order('project_id').range(offset, offset + 99);
    if (result.error) {
      if (unavailable(result.error)) return { events: [], ready: false, code: 'QA_SCHEMA_REQUIRED' };
      throw result.error;
    }
    workspaces.push(...(result.data || []).map(row => row.workspace));
    if ((result.data || []).length < 100) break;
  }
  return { events: qaDeadlineEvents(workspaces, projects, rangeStart, rangeEnd, administrative ? null : access.user.id), ready: true };
}
