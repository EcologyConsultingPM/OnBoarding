-- Review-only migration. Apply after 2026-12-10-project-qa.sql.
-- Existing projects retain legacy behaviour until a QA workspace is first saved.
BEGIN;

CREATE OR REPLACE FUNCTION public.project_qa_require_gate(p_project_id uuid, p_gate_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w jsonb; g jsonb;
BEGIN
  -- Same parent lock as project_qa_commit: a check and its source update cannot
  -- race a concurrent QA reopening. Do not lock workspace first.
  PERFORM id FROM public.projects WHERE id = p_project_id FOR UPDATE;
  SELECT workspace INTO w FROM public.project_qa_workspaces WHERE project_id = p_project_id;
  IF w IS NULL THEN RETURN NULL; END IF;
  g := w #> ARRAY['gates', p_gate_id];
  IF g IS NULL OR g->>'status' <> 'approved'
      OR g #>> '{approval,version}' IS DISTINCT FROM g->>'version' THEN
    RAISE EXCEPTION 'QA_GATE_BLOCKED: Current % approval is required for this project operation.', p_gate_id USING ERRCODE = 'P0001';
  END IF;
  RETURN w;
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_require_gate(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.project_qa_require_gate(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.project_qa_require_field_release(p_project_id uuid, p_activity_id uuid, p_user_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w jsonb; release_record jsonb; plan jsonb; requirement jsonb; participant uuid; valid_plan boolean := false; plan_id text;
BEGIN
  w := public.project_qa_require_gate(p_project_id, 'G1');
  IF w IS NULL THEN RETURN; END IF;
  FOR release_record IN SELECT value FROM jsonb_array_elements(COALESCE(w #> '{gates,G1,releases}', '[]'::jsonb)) LOOP
    plan_id := release_record->>'planId';
    plan := w #> ARRAY['plans',plan_id];
    IF plan IS NULL OR plan->>'status' <> 'approved'
        OR plan->>'version' IS DISTINCT FROM release_record->>'planVersion'
        OR plan #>> '{approval,version}' IS DISTINCT FROM plan->>'version' THEN CONTINUE; END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(plan->'requirements','[]'::jsonb)) r WHERE r->>'activityId' = p_activity_id::text) THEN CONTINUE; END IF;
    valid_plan := true;
    FOR requirement IN SELECT value FROM jsonb_array_elements(COALESCE(plan->'requirements','[]'::jsonb)) WHERE value->>'activityId' = p_activity_id::text LOOP
      IF NOT public.project_qa_is_member(p_project_id,(requirement->>'userId')::uuid)
          OR requirement #>> '{readiness,planVersion}' IS DISTINCT FROM plan->>'version'
          OR NOT COALESCE((requirement #>> '{readiness,whs}')::boolean,false)
          OR NOT COALESCE((requirement #>> '{readiness,access}')::boolean,false)
          OR NOT COALESCE((requirement #>> '{readiness,equipment}')::boolean,false)
          OR NOT COALESCE((requirement #>> '{readiness,emergency}')::boolean,false)
          OR COALESCE((requirement #>> '{readiness,competenceExpiresAt}')::timestamptz,'-infinity'::timestamptz) <= now()
          OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(w->'acknowledgements','[]'::jsonb)) a WHERE a->>'planId' = plan_id AND a->>'planVersion' = plan->>'version' AND a->>'activityId' = p_activity_id::text AND a->>'userId' = requirement->>'userId' AND COALESCE(a->>'requirementsVersion','1') = COALESCE(plan->>'requirementsVersion','1')) THEN valid_plan := false; EXIT; END IF;
    END LOOP;
    IF NOT valid_plan THEN CONTINUE; END IF;
    -- Every person actually commencing this field activity must appear in the
    -- released exact plan. A newly added person cannot use another person's ack.
    FOR participant IN
      SELECT p_user_id WHERE p_user_id IS NOT NULL
      UNION
      SELECT staff_user_id FROM public.project_activity_assignees WHERE activity_id = p_activity_id AND removed_at IS NULL AND acceptance_status IN ('accepted','actioned')
      UNION
      SELECT a.staff_user_id FROM public.project_activities a WHERE a.id = p_activity_id AND a.staff_user_id IS NOT NULL AND a.acceptance_status IN ('accepted','actioned') AND NOT EXISTS (SELECT 1 FROM public.project_activity_assignees s WHERE s.activity_id = a.id)
    LOOP
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(plan->'requirements','[]'::jsonb)) r WHERE r->>'activityId' = p_activity_id::text AND r->>'userId' = participant::text) THEN valid_plan := false; EXIT; END IF;
    END LOOP;
    IF valid_plan THEN RETURN; END IF;
  END LOOP;
  RAISE EXCEPTION 'QA_FIELD_RELEASE_REQUIRED: This activity and its current participants require a current approved plan, personal acknowledgements and valid readiness.' USING ERRCODE = 'P0001';
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_require_field_release(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.project_qa_require_field_release(uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.project_qa_require_archive(p_project_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp AS $$
DECLARE w jsonb; current_version text;
BEGIN
  w := public.project_qa_require_gate(p_project_id,'GF');
  IF w IS NULL THEN RETURN; END IF;
  current_version := w #>> '{gates,GF,version}';
  IF w #>> '{release,status}' <> 'archived'
      OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(w #> '{release,submissions}','[]'::jsonb)) r WHERE r->>'finalGateVersion' = current_version AND r->'evidence' IS NOT NULL AND NULLIF(r->>'declaration','') IS NOT NULL)
      OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(w #> '{release,archives}','[]'::jsonb)) r WHERE r->>'finalGateVersion' = current_version AND r->'evidence' IS NOT NULL AND NULLIF(r->>'declaration','') IS NOT NULL) THEN
    RAISE EXCEPTION 'QA_ARCHIVE_REQUIRED: Record the current final submission receipt and QA archive evidence before archiving this project.' USING ERRCODE = 'P0001';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_require_archive(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.project_qa_require_archive(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.project_qa_source_transition_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pid uuid; category text; activity_id uuid; starts_work boolean;
BEGIN
  IF TG_TABLE_NAME = 'projects' THEN
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('active','complete','archived') THEN
      IF NEW.status = 'archived' THEN PERFORM public.project_qa_require_archive(NEW.id); ELSE PERFORM public.project_qa_require_gate(NEW.id, CASE WHEN NEW.status = 'active' THEN 'G0' ELSE 'GF' END); END IF;
    END IF;
    IF NEW.activities_approval_status = 'approved' AND NEW.activities_approval_status IS DISTINCT FROM OLD.activities_approval_status THEN PERFORM public.project_qa_require_gate(NEW.id,'G0'); END IF;
  ELSIF TG_TABLE_NAME = 'project_activities' THEN
    starts_work := NEW.status IN ('active','qa_review','completed') OR COALESCE(NEW.progress_percent,0) > 0 OR NEW.acceptance_status = 'actioned';
    IF starts_work AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.progress_percent IS DISTINCT FROM OLD.progress_percent OR NEW.acceptance_status IS DISTINCT FROM OLD.acceptance_status OR NEW.task_category IS DISTINCT FROM OLD.task_category) THEN
      PERFORM public.project_qa_require_gate(NEW.project_id,'G0');
      IF lower(trim(COALESCE(NEW.task_category,''))) = 'fieldwork & travel' THEN PERFORM public.project_qa_require_field_release(NEW.project_id,NEW.id,CASE WHEN NEW.acceptance_status = 'actioned' THEN NEW.staff_user_id ELSE NULL END); END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'project_activity_assignees' THEN
    IF NEW.acceptance_status = 'actioned' AND (TG_OP = 'INSERT' OR NEW.acceptance_status IS DISTINCT FROM OLD.acceptance_status) THEN
      SELECT project_id, task_category INTO pid,category FROM public.project_activities WHERE id = NEW.activity_id;
      PERFORM public.project_qa_require_gate(pid,'G0');
      IF lower(trim(COALESCE(category,''))) = 'fieldwork & travel' THEN PERFORM public.project_qa_require_field_release(pid,NEW.activity_id,NEW.staff_user_id); END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'project_closeouts' THEN
    IF NEW.status IN ('closed','archived') AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN IF NEW.status = 'archived' THEN PERFORM public.project_qa_require_archive(NEW.project_id); ELSE PERFORM public.project_qa_require_gate(NEW.project_id,'GF'); END IF; END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_source_transition_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS project_qa_lifecycle_guard ON public.projects;
CREATE TRIGGER project_qa_lifecycle_guard BEFORE UPDATE OF status, activities_approval_status ON public.projects FOR EACH ROW EXECUTE FUNCTION public.project_qa_source_transition_guard();
DROP TRIGGER IF EXISTS project_qa_activity_guard ON public.project_activities;
CREATE TRIGGER project_qa_activity_guard BEFORE INSERT OR UPDATE OF status, progress_percent, acceptance_status, task_category ON public.project_activities FOR EACH ROW EXECUTE FUNCTION public.project_qa_source_transition_guard();
DROP TRIGGER IF EXISTS project_qa_participant_guard ON public.project_activity_assignees;
CREATE TRIGGER project_qa_participant_guard BEFORE INSERT OR UPDATE OF acceptance_status ON public.project_activity_assignees FOR EACH ROW EXECUTE FUNCTION public.project_qa_source_transition_guard();
DO $$ BEGIN
  IF to_regclass('public.project_closeouts') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS project_qa_closeout_guard ON public.project_closeouts;
    CREATE TRIGGER project_qa_closeout_guard BEFORE INSERT OR UPDATE OF status ON public.project_closeouts FOR EACH ROW EXECUTE FUNCTION public.project_qa_source_transition_guard();
  END IF;
END $$;

-- One generic private reminder per project/person/Sydney day. No evidence,
-- financial detail, task comments or sign-off declarations enter this event.
CREATE TABLE IF NOT EXISTS public.project_qa_overdue_delivery (
  project_id uuid NOT NULL REFERENCES public.projects(id),
  recipient_id uuid NOT NULL REFERENCES auth.users(id),
  reminder_date date NOT NULL,
  event_id uuid NOT NULL,
  PRIMARY KEY(project_id,recipient_id,reminder_date)
);
ALTER TABLE public.project_qa_overdue_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_qa_overdue_delivery FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.project_qa_overdue_delivery TO service_role;

CREATE OR REPLACE FUNCTION public.project_qa_notify_overdue(p_now timestamptz DEFAULT now())
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp AS $$
DECLARE reminder_day date := (p_now AT TIME ZONE 'Australia/Sydney')::date; reminder record; inserted integer; sent integer := 0; event_uuid uuid;
BEGIN
  IF p_now > now() + interval '5 minutes' OR p_now < now() - interval '2 days' THEN RAISE EXCEPTION 'QA_REMINDER_TIME_INVALID'; END IF;
  FOR reminder IN
    WITH overdue AS (
      SELECT w.project_id,p.name,w.workspace,t.value AS task
      FROM public.project_qa_workspaces w JOIN public.projects p ON p.id = w.project_id
      CROSS JOIN LATERAL jsonb_each(w.workspace->'tasks') t
      WHERE p.deleted_at IS NULL AND p.status = 'active'
        AND t.value->>'dueDate' ~ '^\d{4}-\d{2}-\d{2}$'
        AND t.value->>'dueDate' < reminder_day::text
        AND t.value->>'status' NOT IN ('approved','closed','na_approved')
    ), recipients AS (
      SELECT project_id,name,CASE WHEN task->>'status' IN ('submitted','resubmitted') THEN task->>'reviewerId' WHEN task->>'status' IN ('awaiting_approval','na_proposed') THEN task->>'approverId' ELSE task->>'ownerId' END AS recipient FROM overdue
      UNION ALL SELECT project_id,name,workspace #>> '{governance,projectManagerId}' FROM overdue
      UNION ALL SELECT project_id,name,workspace #>> '{governance,seniorEcologistId}' FROM overdue
    )
    SELECT r.project_id,r.name,r.recipient::uuid AS recipient_id FROM recipients r JOIN auth.users u ON u.id::text = r.recipient
    WHERE r.recipient IS NOT NULL AND public.project_qa_is_member(r.project_id,r.recipient::uuid)
      AND NOT EXISTS (SELECT 1 FROM public.portal_visibility_overrides v WHERE v.user_id = r.recipient::uuid AND v.resource_key IN ('staff','staff.qa') AND v.is_visible = false)
    GROUP BY r.project_id,r.name,r.recipient
    ORDER BY r.project_id,r.recipient LIMIT 5000
  LOOP
    event_uuid := gen_random_uuid();
    INSERT INTO public.project_qa_overdue_delivery(project_id,recipient_id,reminder_date,event_id) VALUES(reminder.project_id,reminder.recipient_id,reminder_day,event_uuid) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    IF inserted = 1 THEN
      INSERT INTO public.portal_events(id,recipient_id,event_type,severity,title,body,href,source_table,source_id)
      VALUES(event_uuid,reminder.recipient_id,'project_qa_overdue','action_required','Overdue internal QA work',reminder.name || ': a QA deadline requires attention. Open Internal QA to see your current responsibility and any blockers.','/staff/qa?projectId=' || reminder.project_id::text,'project_qa_workspaces',reminder.project_id);
      sent := sent + 1;
    END IF;
  END LOOP;
  RETURN sent;
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_notify_overdue(timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.project_qa_notify_overdue(timestamptz) TO service_role;
COMMIT;
