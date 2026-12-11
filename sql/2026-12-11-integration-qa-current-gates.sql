-- PREPARED / UNAPPLIED. Requires the separately reviewed 2026-12-10-deliverable-qa.sql extension.
-- Never reapply the four base QA migrations. Activation requires authorised staging/ledger review.
BEGIN;
CREATE OR REPLACE FUNCTION public.project_qa_current_gate_approval(p_project_id uuid, w jsonb, p_gate_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE g jsonb := w #> ARRAY['gates',p_gate_id]; d jsonb; signing jsonb;
BEGIN
  IF w->>'projectId' IS DISTINCT FROM p_project_id::text THEN RETURN false; END IF;
  signing := g->'approval';
  d := w->'delegations'->(signing->'delegation'->>'id');
  PERFORM public.project_qa_lock_signatories(p_project_id, ARRAY[(g->>'ownerId')::uuid,(g->>'reviewerId')::uuid,(g->>'approverId')::uuid]);
  RETURN coalesce(g->>'status'='approved' AND signing->>'version'=g->>'version'
    AND signing->>'actorId'=g->>'approverId'
    AND g->>'ownerId' <> g->>'reviewerId' AND g->>'ownerId' <> g->>'approverId' AND g->>'reviewerId' <> g->>'approverId'
    AND public.project_qa_is_member(p_project_id,(g->>'ownerId')::uuid)
    AND public.project_qa_is_member(p_project_id,(g->>'reviewerId')::uuid)
    AND public.project_qa_is_member(p_project_id,(g->>'approverId')::uuid)
    AND d->>'id'=signing->'delegation'->>'id'
    AND public.project_qa_current_authority(w,signing,g->>'approverId','gate:'||p_gate_id), false);
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_current_gate_approval(uuid,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.project_qa_current_gate_approval(uuid,jsonb,text) TO service_role;

CREATE OR REPLACE FUNCTION public.project_qa_require_gate(p_project_id uuid, p_gate_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w jsonb; extension jsonb; source_deliverables jsonb; item jsonb; identity text; bucket text; consumed text;
BEGIN
  -- Preserve parent-before-workspace lock order and the pre-workspace exception.
  PERFORM id FROM public.projects WHERE id=p_project_id FOR UPDATE;
  SELECT workspace INTO w FROM public.project_qa_workspaces WHERE project_id=p_project_id;
  IF w IS NULL THEN RETURN NULL; END IF;
  IF p_gate_id NOT IN ('G0','G1','G2','G3','G4','GF') THEN RAISE EXCEPTION 'QA_GATE_BLOCKED: Unknown gate.'; END IF;
  FOR consumed IN SELECT unnest(CASE p_gate_id
    WHEN 'G0' THEN ARRAY['G0'] WHEN 'G1' THEN ARRAY['G0','G1']
    WHEN 'G2' THEN ARRAY['G0','G1','G2'] WHEN 'G3' THEN ARRAY['G0','G1','G2','G3']
    WHEN 'G4' THEN ARRAY['G0','G1','G2','G3','G4'] ELSE ARRAY['G0','G1','G2','G3','G4','GF'] END)
  LOOP
    IF NOT public.project_qa_current_gate_approval(p_project_id,w,consumed) THEN
      RAISE EXCEPTION 'QA_GATE_BLOCKED: Current % recorded authority and active independent signatories are required.', consumed USING ERRCODE='P0001';
    END IF;
  END LOOP;
  -- Retain the extension's exact source and independent output acceptance checks.
  extension := w->'deliverableQA';
  IF extension IS NOT NULL THEN
    PERFORM d.id FROM public.project_deliverables d WHERE d.project_id=p_project_id AND d.is_active=true ORDER BY d.id FOR SHARE;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id',d.id::text,'type',coalesce(d.deliverable_type,''),'title',coalesce(d.title,''),'dueDate',d.due_date) ORDER BY d.id),'[]'::jsonb)
      INTO source_deliverables FROM public.project_deliverables d WHERE d.project_id=p_project_id AND d.is_active=true;
    IF extension->'sourceDeliverables' IS DISTINCT FROM source_deliverables OR NOT public.project_qa_current_deliverable_plan(p_project_id,w) THEN
      RAISE EXCEPTION 'QA_GATE_BLOCKED: Current deliverable QA plan and Senior Ecologist authority are required.';
    END IF;
    IF p_gate_id='GF' THEN
      FOREACH bucket IN ARRAY ARRAY['outputs','components'] LOOP
        FOR identity,item IN SELECT key,value FROM jsonb_each(extension->bucket) LOOP
          IF NOT public.project_qa_current_deliverable_approval(p_project_id,w,item,(CASE WHEN bucket='outputs' THEN 'qa-output:' ELSE 'qa-component:' END)||identity) THEN
            RAISE EXCEPTION 'QA_GATE_BLOCKED: Every deliverable and linked component needs current independent acceptance and exact authority.';
          END IF;
        END LOOP;
      END LOOP;
    END IF;
  END IF;
  RETURN w;
END;
$$;
REVOKE ALL ON FUNCTION public.project_qa_require_gate(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.project_qa_require_gate(uuid,text) TO service_role;
COMMIT;
