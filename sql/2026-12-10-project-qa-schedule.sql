-- Apply after QA state and operations migrations. No seed or backfill.
BEGIN;
CREATE OR REPLACE FUNCTION public.project_qa_save_schedule(p_project_id uuid,p_actor_id uuid,p_expected_qa_version integer,p_schedule jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE item jsonb; old_row public.project_schedule_items%rowtype; saved_row public.project_schedule_items%rowtype;
  activity public.project_activities%rowtype; saved jsonb := '[]'::jsonb; keep_ids uuid[] := '{}';
  item_id uuid; row_id uuid; current_qa integer; position integer := 0; updates integer := 0;
  new_status text; new_progress numeric; start_day text; end_day text; new_locked boolean; changed boolean; date_changed boolean; stamp timestamptz := now();
BEGIN
  IF NOT public.project_qa_is_admin(p_actor_id) THEN RAISE EXCEPTION 'QA_FORBIDDEN: Active administrator access is required.'; END IF;
  PERFORM id FROM public.projects WHERE id=p_project_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QA_NOT_FOUND: Project is unavailable.'; END IF;
  SELECT version INTO current_qa FROM public.project_qa_workspaces WHERE project_id=p_project_id;
  IF current_qa IS NULL OR current_qa IS DISTINCT FROM p_expected_qa_version THEN RAISE EXCEPTION 'QA_STALE_VERSION: Reload the current QA workspace before saving the schedule.'; END IF;
  IF jsonb_typeof(p_schedule) <> 'array' OR jsonb_array_length(p_schedule)>200 THEN RAISE EXCEPTION 'QA_INVALID_INPUT: Provide no more than 200 schedule items.'; END IF;
  IF EXISTS(SELECT 1 FROM public.portal_visibility_overrides WHERE user_id=p_actor_id AND resource_key IN ('admin','admin.projects') AND is_visible=false)
      AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_actor_id AND lower(email) IN ('aaron.dooley@ecologyconsulting.au','tony.webster@ecologyconsulting.au')) THEN RAISE EXCEPTION 'QA_FORBIDDEN: Project Operations is not visible to this administrator.'; END IF;
  -- Check every protected transition before the first source write. All later
  -- checks and updates retain the parent lock and share this transaction.
  FOR item IN SELECT value FROM jsonb_array_elements(p_schedule) LOOP
    IF NULLIF(trim(item->>'title'),'') IS NULL THEN RAISE EXCEPTION 'QA_INVALID_INPUT: Each schedule item needs a title.'; END IF;
    item_id := CASE WHEN COALESCE(item->>'id','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN (item->>'id')::uuid ELSE NULL END;
    IF item_id IS NOT NULL AND item_id=ANY(keep_ids) THEN RAISE EXCEPTION 'QA_INVALID_INPUT: A schedule item cannot appear twice.'; END IF;
    SELECT * INTO old_row FROM public.project_schedule_items WHERE id=item_id AND project_id=p_project_id AND is_active=true;
    IF FOUND THEN keep_ids:=array_append(keep_ids,item_id); END IF;
    new_status := CASE WHEN item->>'status' IN ('not_commenced','active','need_info','paused_other','qa_review','completed') THEN item->>'status' ELSE COALESCE(old_row.status,'not_commenced') END;
    new_progress := CASE WHEN COALESCE(item->>'progressPercent','') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN greatest(0,least(100,(item->>'progressPercent')::numeric)) ELSE COALESCE(old_row.progress_percent,0) END;
    IF new_status IN ('active','qa_review','completed') OR new_progress>0 THEN
      PERFORM public.project_qa_require_gate(p_project_id,'G0');
      FOR activity IN SELECT * FROM public.project_activities WHERE project_id=p_project_id AND is_active=true AND schedule_item_id=item_id LOOP
        IF lower(trim(COALESCE(activity.task_category,'')))='fieldwork & travel' THEN PERFORM public.project_qa_require_field_release(p_project_id,activity.id,NULL); END IF;
      END LOOP;
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.project_activities a JOIN public.project_schedule_items s ON s.id=a.schedule_item_id WHERE s.project_id=p_project_id AND s.is_active=true AND NOT(s.id=ANY(keep_ids)) AND a.is_active=true) THEN RAISE EXCEPTION 'QA_SCHEDULE_LINKED: Retire or relink active work activities before removing their Gantt row.'; END IF;
  UPDATE public.project_schedule_items SET is_active=false,updated_at=stamp WHERE project_id=p_project_id AND is_active=true AND NOT(id=ANY(keep_ids));
  FOR item IN SELECT value FROM jsonb_array_elements(p_schedule) LOOP
    position:=position+1;
    item_id := CASE WHEN COALESCE(item->>'id','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN (item->>'id')::uuid ELSE NULL END;
    SELECT * INTO old_row FROM public.project_schedule_items WHERE id=item_id AND project_id=p_project_id AND is_active=true;
    row_id := CASE WHEN FOUND THEN old_row.id ELSE gen_random_uuid() END;
    new_status := CASE WHEN item->>'status' IN ('not_commenced','active','need_info','paused_other','qa_review','completed') THEN item->>'status' ELSE COALESCE(old_row.status,'not_commenced') END;
    new_progress := CASE WHEN COALESCE(item->>'progressPercent','') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN greatest(0,least(100,(item->>'progressPercent')::numeric)) ELSE COALESCE(old_row.progress_percent,0) END;
    start_day:=NULLIF(trim(item->>'startDate'),''); end_day:=NULLIF(trim(item->>'endDate'),'');
    new_locked:=COALESCE((item->>'locked')::boolean,false) OR (COALESCE(old_row.locked,false) AND item->>'locked' IS DISTINCT FROM 'false');
    INSERT INTO public.project_schedule_items(id,project_id,sort_order,title,detail,start_date,end_date,milestone,progress_percent,status,locked,is_active,updated_at)
    VALUES(row_id,p_project_id,position,trim(item->>'title'),NULLIF(trim(item->>'detail'),''),start_day,end_day,COALESCE((item->>'milestone')::boolean,false),new_progress,new_status,new_locked,true,stamp)
    ON CONFLICT(id) DO UPDATE SET sort_order=excluded.sort_order,title=excluded.title,detail=excluded.detail,start_date=excluded.start_date,end_date=excluded.end_date,milestone=excluded.milestone,progress_percent=excluded.progress_percent,status=excluded.status,locked=excluded.locked,is_active=true,updated_at=stamp
    RETURNING * INTO saved_row;
    saved:=saved||jsonb_build_array(jsonb_build_object('id',saved_row.id,'sort_order',saved_row.sort_order,'title',saved_row.title,'detail',saved_row.detail,'start_date',saved_row.start_date,'end_date',saved_row.end_date,'milestone',saved_row.milestone,'progress_percent',saved_row.progress_percent,'status',saved_row.status,'locked',saved_row.locked,'is_active',saved_row.is_active));
    FOR activity IN SELECT * FROM public.project_activities WHERE project_id=p_project_id AND schedule_item_id=saved_row.id AND is_active=true LOOP
      new_progress:=CASE WHEN saved_row.status='completed' THEN 100 ELSE saved_row.progress_percent END;
      start_day:=COALESCE(saved_row.start_date,saved_row.end_date); end_day:=COALESCE(saved_row.end_date,saved_row.start_date);
      date_changed:=activity.start_date IS DISTINCT FROM start_day::date OR activity.due_date IS DISTINCT FROM end_day::date;
      changed:=activity.status IS DISTINCT FROM saved_row.status OR COALESCE(activity.progress_percent,0)<>COALESCE(new_progress,0) OR date_changed OR COALESCE(activity.locked,false)<>COALESCE(saved_row.locked,false);
      UPDATE public.project_activities SET status=saved_row.status,progress_percent=new_progress,start_date=start_day::date,due_date=end_day::date,locked=saved_row.locked,pause_reason=CASE WHEN saved_row.status='paused_other' THEN 'Updated from the project Schedule.' ELSE NULL END,started_at=CASE WHEN saved_row.status='active' AND started_at IS NULL THEN stamp ELSE started_at END,completed_at=CASE WHEN saved_row.status='completed' AND completed_at IS NULL THEN stamp ELSE completed_at END,updated_at=stamp WHERE id=activity.id;
      IF changed THEN updates:=updates+1; END IF;
      IF (activity.status IS DISTINCT FROM saved_row.status OR COALESCE(activity.progress_percent,0)<>COALESCE(new_progress,0) OR date_changed) AND activity.staff_user_id IS NOT NULL THEN
        INSERT INTO public.project_activity_history(activity_id,project_id,staff_user_id,previous_status,new_status,note,changed_by,changed_at) VALUES(activity.id,activity.project_id,activity.staff_user_id,activity.status,saved_row.status,'Status, completion and dates synchronised atomically from the project Schedule ('||new_progress::text||'%).',p_actor_id,stamp);
      END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('success',true,'count',position,'schedule',saved,'linkedActivityUpdates',updates);
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_save_schedule(uuid,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.project_qa_save_schedule(uuid,uuid,integer,jsonb) TO service_role;
CREATE OR REPLACE FUNCTION public.project_qa_schedule_transition_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE activity record;
BEGIN
  IF NEW.is_active AND (NEW.status IN ('active','qa_review','completed') OR COALESCE(NEW.progress_percent,0)>0)
      AND (TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.progress_percent IS DISTINCT FROM OLD.progress_percent) THEN
    PERFORM public.project_qa_require_gate(NEW.project_id,'G0');
    FOR activity IN SELECT id,task_category FROM public.project_activities WHERE project_id=NEW.project_id AND is_active=true AND (schedule_item_id=NEW.id OR id=NEW.generated_from_activity_id) LOOP
      IF lower(trim(COALESCE(activity.task_category,'')))='fieldwork & travel' THEN PERFORM public.project_qa_require_field_release(NEW.project_id,activity.id,NULL); END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_schedule_transition_guard() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS project_qa_schedule_guard ON public.project_schedule_items;
CREATE TRIGGER project_qa_schedule_guard BEFORE INSERT OR UPDATE OF status,progress_percent ON public.project_schedule_items FOR EACH ROW EXECUTE FUNCTION public.project_qa_schedule_transition_guard();
COMMIT;
