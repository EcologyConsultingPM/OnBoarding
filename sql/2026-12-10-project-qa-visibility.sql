-- Review-only additive visibility extension. No user overrides or grants are seeded.
-- Apply with the QA foundation migration before deploying QA routes.
BEGIN;
DO $$
DECLARE
  existing_expression text;
BEGIN
  IF to_regclass('public.portal_visibility_overrides') IS NULL THEN
    RAISE EXCEPTION 'QA_VISIBILITY_SCHEMA_REQUIRED: portal visibility table is missing';
  END IF;
  SELECT pg_get_expr(conbin, conrelid) INTO existing_expression
  FROM pg_constraint
  WHERE conrelid = 'public.portal_visibility_overrides'::regclass
    AND conname = 'portal_visibility_overrides_resource_key_check'
    AND contype = 'c';
  IF existing_expression IS NULL THEN
    RAISE EXCEPTION 'QA_VISIBILITY_CONSTRAINT_REQUIRED: review the existing resource-key constraint';
  END IF;
  IF position('admin.projects.qa' IN existing_expression) = 0
     OR position('staff.qa' IN existing_expression) = 0 THEN
    ALTER TABLE public.portal_visibility_overrides
      DROP CONSTRAINT portal_visibility_overrides_resource_key_check;
    EXECUTE format(
      'ALTER TABLE public.portal_visibility_overrides ADD CONSTRAINT portal_visibility_overrides_resource_key_check CHECK ((%s) OR resource_key IN (%L, %L))',
      existing_expression, 'admin.projects.qa', 'staff.qa'
    );
  END IF;
END $$;
COMMIT;
