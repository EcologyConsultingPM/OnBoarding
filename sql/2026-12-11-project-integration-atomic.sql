-- PREPARED ONLY: not applied. Requires existing project, activity-assignee,
-- schedule, portal-event, auth and portal visibility tables. No seed/backfill.
BEGIN;
CREATE OR REPLACE FUNCTION public.ec_project_integration_is_admin(p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  -- Match serverAuth's protected-primary recovery even without a register row.
  -- Active account/directory guards apply to everyone; ordinary admins still
  -- require both registration and visible Project Operations resources.
  SELECT EXISTS(SELECT 1 FROM auth.users u
    WHERE u.id=p_actor_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
      AND coalesce(u.raw_user_meta_data->>'staff_directory_active','true')<>'false'
      AND (lower(btrim(u.email)) IN ('aaron.dooley@ecologyconsulting.au','tony.webster@ecologyconsulting.au')
        OR (EXISTS(SELECT 1 FROM public.admin_emails a WHERE lower(a.email)=lower(u.email))
          AND NOT EXISTS(SELECT 1 FROM public.portal_visibility_overrides v WHERE v.user_id=p_actor_id
            AND v.resource_key IN ('admin','admin.projects') AND v.is_visible=false))));
$$;
REVOKE ALL ON FUNCTION public.ec_project_integration_is_admin(uuid) FROM PUBLIC,anon,authenticated;

-- Only used when a new generated schedule row is needed. Inserting the source,
-- provenance, schedule link and assignment diff is one transaction. Existing
-- schedules continue to use the route's per-row CAS and retained compatibility.
CREATE OR REPLACE FUNCTION public.ec_save_project_activity_with_schedule(
  p_project_id uuid,p_actor_id uuid,p_previous_id uuid,p_expected_updated_at timestamptz,
  p_row jsonb,p_assignees jsonb,p_multi boolean,p_schedule_sort integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE old public.project_activities%rowtype; r public.project_activities%rowtype;
  assignee jsonb; previous public.project_activity_assignees%rowtype; member uuid;
  keep uuid[] := '{}'; schedule_id uuid; stamp timestamptz:=clock_timestamp();
BEGIN
  IF NOT public.ec_project_integration_is_admin(p_actor_id) THEN RAISE EXCEPTION 'PRJ_FORBIDDEN: Active Project Operations administrator required.' USING ERRCODE='42501'; END IF;
  PERFORM id FROM public.projects WHERE id=p_project_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRJ_NOT_FOUND: Project unavailable.'; END IF;
  IF jsonb_typeof(p_row)<>'object' OR nullif(trim(p_row->>'title'),'') IS NULL
    OR jsonb_typeof(p_assignees)<>'array' THEN RAISE EXCEPTION 'PRJ_INVALID_INPUT: Valid activity and assignees required.'; END IF;
  IF p_previous_id IS NOT NULL THEN
    SELECT * INTO old FROM public.project_activities WHERE id=p_previous_id AND project_id=p_project_id AND is_active=true FOR UPDATE;
    IF NOT FOUND OR p_expected_updated_at IS NULL OR old.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'PRJ_STALE_VERSION: Reload the current activity before saving.' USING ERRCODE='40001';
    END IF;
    r:=jsonb_populate_record(old,p_row);
  ELSE
    r:=jsonb_populate_record(NULL::public.project_activities,p_row);
    r.id:=gen_random_uuid(); r.created_at:=stamp; r.created_by:=p_actor_id;
  END IF;
  r.project_id:=p_project_id; r.schedule_item_id:=NULL; r.updated_at:=stamp;
  IF p_previous_id IS NULL THEN
    INSERT INTO public.project_activities(id,project_id,staff_user_id,deliverable_id,task_category,title,detail,budget_hours,budget_hours_tbc,due_date,start_date,milestone,status,pause_reason,sort_order,progress_percent,locked,is_active,updated_at,created_at,created_by,assigned_by,assigned_at,acceptance_status)
      VALUES(r.id,p_project_id,r.staff_user_id,r.deliverable_id,r.task_category,r.title,r.detail,r.budget_hours,r.budget_hours_tbc,r.due_date,r.start_date,r.milestone,r.status,r.pause_reason,r.sort_order,r.progress_percent,r.locked,true,stamp,stamp,p_actor_id,p_actor_id,stamp,coalesce(r.acceptance_status,'accepted')) RETURNING * INTO r;
  ELSE
    UPDATE public.project_activities SET staff_user_id=r.staff_user_id,deliverable_id=r.deliverable_id,task_category=r.task_category,title=r.title,detail=r.detail,budget_hours=r.budget_hours,budget_hours_tbc=r.budget_hours_tbc,due_date=r.due_date,start_date=r.start_date,schedule_item_id=NULL,milestone=r.milestone,status=r.status,pause_reason=r.pause_reason,sort_order=r.sort_order,progress_percent=r.progress_percent,locked=r.locked,is_active=true,updated_at=stamp,acceptance_status=r.acceptance_status,response_note=r.response_note,notified_at=r.notified_at,assigned_at=r.assigned_at,assigned_by=r.assigned_by,accepted_at=r.accepted_at,declined_at=r.declined_at,actioned_at=r.actioned_at,started_at=r.started_at,completed_at=r.completed_at
      WHERE id=p_previous_id AND project_id=p_project_id AND is_active=true AND updated_at=p_expected_updated_at RETURNING * INTO r;
    IF NOT FOUND THEN RAISE EXCEPTION 'PRJ_STALE_VERSION: Activity changed during saving.' USING ERRCODE='40001'; END IF;
  END IF;
  INSERT INTO public.project_schedule_items(project_id,sort_order,title,detail,start_date,end_date,milestone,progress_percent,status,is_active,generated_from_activity_id,updated_at)
    VALUES(p_project_id,p_schedule_sort,r.title,r.detail,coalesce(r.start_date,r.due_date),r.due_date,r.milestone,r.progress_percent,r.status,true,r.id,stamp) RETURNING id INTO schedule_id;
  UPDATE public.project_activities SET schedule_item_id=schedule_id WHERE id=r.id RETURNING * INTO r;
  IF p_multi THEN
    FOR assignee IN SELECT value FROM jsonb_array_elements(p_assignees) LOOP
      member:=(assignee->>'staffUserId')::uuid;
      IF member=ANY(keep) THEN RAISE EXCEPTION 'PRJ_INVALID_INPUT: Duplicate assignee.'; END IF;
      keep:=array_append(keep,member);
      IF NOT EXISTS(SELECT 1 FROM public.project_allocations WHERE project_id=p_project_id AND staff_user_id=member AND active IS DISTINCT FROM false)
        OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=member AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=stamp) AND coalesce(raw_user_meta_data->>'staff_directory_active','true')<>'false') THEN
        RAISE EXCEPTION 'PRJ_INVALID_ASSIGNEE: Active allocated Staff List member required.';
      END IF;
      SELECT * INTO previous FROM public.project_activity_assignees WHERE activity_id=r.id AND staff_user_id=member FOR UPDATE;
      IF NOT FOUND THEN
        INSERT INTO public.project_activity_assignees(activity_id,staff_user_id,allocated_hours,allocated_hours_tbc,role,acceptance_status,assigned_at,assigned_by,created_at,updated_at)
          VALUES(r.id,member,(assignee->>'allocatedHours')::numeric,coalesce((assignee->>'allocatedHoursTbc')::boolean,false),coalesce(assignee->>'role','contributor'),'awaiting_response',stamp,p_actor_id,stamp,stamp);
      ELSIF previous.acceptance_status='removed' THEN
        UPDATE public.project_activity_assignees SET allocated_hours=(assignee->>'allocatedHours')::numeric,allocated_hours_tbc=coalesce((assignee->>'allocatedHoursTbc')::boolean,false),role=coalesce(assignee->>'role','contributor'),acceptance_status='awaiting_response',response_note=NULL,assigned_at=stamp,assigned_by=p_actor_id,accepted_at=NULL,declined_at=NULL,actioned_at=NULL,notified_at=NULL,removed_at=NULL,updated_at=stamp WHERE id=previous.id;
      ELSE
        UPDATE public.project_activity_assignees SET allocated_hours=(assignee->>'allocatedHours')::numeric,allocated_hours_tbc=coalesce((assignee->>'allocatedHoursTbc')::boolean,false),role=coalesce(assignee->>'role','contributor'),updated_at=stamp WHERE id=previous.id;
      END IF;
    END LOOP;
    FOR previous IN SELECT * FROM public.project_activity_assignees WHERE activity_id=r.id AND acceptance_status<>'removed' AND NOT(staff_user_id=ANY(keep)) FOR UPDATE LOOP
      IF previous.accepted_at IS NULL AND previous.declined_at IS NULL AND previous.actioned_at IS NULL THEN
        DELETE FROM public.project_activity_assignees WHERE id=previous.id;
      ELSE
        UPDATE public.project_activity_assignees SET acceptance_status='removed',removed_at=stamp,updated_at=stamp WHERE id=previous.id;
      END IF;
      UPDATE public.portal_events SET dismissed_at=stamp WHERE recipient_id=previous.staff_user_id AND source_table='project_activities' AND source_id=r.id AND event_type='project_activity_assigned' AND read_at IS NULL AND dismissed_at IS NULL;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('activity',to_jsonb(r),'assignmentSyncDone',p_multi);
END;
$$;
REVOKE ALL ON FUNCTION public.ec_save_project_activity_with_schedule(uuid,uuid,uuid,timestamptz,jsonb,jsonb,boolean,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ec_save_project_activity_with_schedule(uuid,uuid,uuid,timestamptz,jsonb,jsonb,boolean,integer) TO service_role;

CREATE TABLE IF NOT EXISTS public.project_activity_assignment_deliveries(
  delivery_key text PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  activity_id uuid NOT NULL REFERENCES public.project_activities(id) ON DELETE RESTRICT,
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  portal_event_id uuid NOT NULL REFERENCES public.portal_events(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.project_activity_assignment_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_activity_assignment_deliveries FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_activity_assignment_deliveries FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.project_activity_assignment_deliveries TO service_role;

-- Delivery and notified mark are one transaction. A failure rolls back all
-- attempted events/marks. Retry is independent of activation and idempotent.
CREATE OR REPLACE FUNCTION public.ec_reconcile_project_assignment_delivery(p_project_id uuid,p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE project public.projects%rowtype; item record; event_id uuid; delivery_id text;
  delivered integer:=0; reconciled integer:=0; stamp timestamptz:=clock_timestamp();
BEGIN
  IF NOT public.ec_project_integration_is_admin(p_actor_id) THEN RAISE EXCEPTION 'PRJ_FORBIDDEN: Active administrator required.' USING ERRCODE='42501'; END IF;
  SELECT * INTO project FROM public.projects WHERE id=p_project_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR project.status<>'active' OR project.activities_approval_status<>'approved' THEN
    RAISE EXCEPTION 'PRJ_NOT_ACTIVE: Assignment delivery requires an approved active project.';
  END IF;
  FOR item IN SELECT a.id AS activity_id,a.title,a.task_category,a.budget_hours,a.budget_hours_tbc,a.due_date,s.id AS assignment_id,s.staff_user_id,s.assigned_at
    FROM public.project_activities a JOIN public.project_activity_assignees s ON s.activity_id=a.id
    WHERE a.project_id=p_project_id AND a.is_active=true AND s.acceptance_status NOT IN ('removed','declined') AND s.notified_at IS NULL ORDER BY a.id,s.id FOR UPDATE OF a,s LOOP
    delivery_id:=item.assignment_id::text||':'||coalesce(extract(epoch FROM item.assigned_at)::text,'legacy');
    SELECT portal_event_id INTO event_id FROM public.project_activity_assignment_deliveries WHERE delivery_key=delivery_id;
    IF NOT FOUND THEN
      -- Adopt a prior confirmed event from before this transaction's activation;
      -- do not duplicate it just because an old notified-mark write failed.
      SELECT id INTO event_id FROM public.portal_events WHERE recipient_id=item.staff_user_id AND source_table='project_activities' AND source_id=item.activity_id AND event_type='project_activity_assigned'
        AND (item.assigned_at IS NULL OR created_at>=item.assigned_at) ORDER BY created_at DESC,id LIMIT 1;
      IF NOT FOUND THEN
        INSERT INTO public.portal_events(recipient_id,event_type,severity,title,body,href,source_table,source_id)
          VALUES(item.staff_user_id,'project_activity_assigned','action_required','Work assignment: '||item.title,project.name||coalesce(' · '||item.task_category,'')||CASE WHEN item.budget_hours_tbc THEN ' · Budget hours TBC' ELSE coalesce(' · '||item.budget_hours::text||' budgeted hours','') END||coalesce(' · Due '||to_char(item.due_date,'DD Mon'),''),'/staff/notifications','project_activities',item.activity_id) RETURNING id INTO event_id;
        delivered:=delivered+1;
      END IF;
      INSERT INTO public.project_activity_assignment_deliveries(delivery_key,project_id,activity_id,recipient_id,portal_event_id) VALUES(delivery_id,p_project_id,item.activity_id,item.staff_user_id,event_id);
    END IF;
    UPDATE public.project_activity_assignees SET notified_at=stamp,updated_at=stamp WHERE id=item.assignment_id;
    reconciled:=reconciled+1;
  END LOOP;
  -- Scalar-only legacy activities are retained when no join record exists.
  FOR item IN SELECT a.* FROM public.project_activities a WHERE a.project_id=p_project_id AND a.is_active=true AND a.staff_user_id IS NOT NULL AND a.notified_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM public.project_activity_assignees s WHERE s.activity_id=a.id) ORDER BY a.id FOR UPDATE LOOP
    delivery_id:='scalar:'||item.id::text||':'||item.staff_user_id::text||':'||coalesce(extract(epoch FROM item.assigned_at)::text,'legacy');
    SELECT portal_event_id INTO event_id FROM public.project_activity_assignment_deliveries WHERE delivery_key=delivery_id;
    IF NOT FOUND THEN
      SELECT id INTO event_id FROM public.portal_events WHERE recipient_id=item.staff_user_id AND source_table='project_activities' AND source_id=item.id AND event_type='project_activity_assigned' AND (item.assigned_at IS NULL OR created_at>=item.assigned_at) ORDER BY created_at DESC,id LIMIT 1;
      IF NOT FOUND THEN
        INSERT INTO public.portal_events(recipient_id,event_type,severity,title,body,href,source_table,source_id) VALUES(item.staff_user_id,'project_activity_assigned','action_required','Work assignment: '||item.title,project.name||coalesce(' · '||item.task_category,'')||CASE WHEN item.budget_hours_tbc THEN ' · Budget hours TBC' ELSE coalesce(' · '||item.budget_hours::text||' budgeted hours','') END||coalesce(' · Due '||to_char(item.due_date,'DD Mon'),''),'/staff/notifications','project_activities',item.id) RETURNING id INTO event_id;
        delivered:=delivered+1;
      END IF;
      INSERT INTO public.project_activity_assignment_deliveries(delivery_key,project_id,activity_id,recipient_id,portal_event_id) VALUES(delivery_id,p_project_id,item.id,item.staff_user_id,event_id);
    END IF;
    UPDATE public.project_activities SET notified_at=stamp WHERE id=item.id;
    reconciled:=reconciled+1;
  END LOOP;
  RETURN jsonb_build_object('success',true,'notified',delivered,'reconciled',reconciled);
END;
$$;
REVOKE ALL ON FUNCTION public.ec_reconcile_project_assignment_delivery(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ec_reconcile_project_assignment_delivery(uuid,uuid) TO service_role;
COMMIT;
