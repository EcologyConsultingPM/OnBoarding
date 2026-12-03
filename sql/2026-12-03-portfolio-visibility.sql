-- Add one portfolio visibility resource without replacing the existing allow-list.
-- Preserve the exact live constraint expression, including keys introduced by
-- other releases. No visibility overrides, users, or project records are changed.
DO $migration$
DECLARE
  current_expression text;
BEGIN
  SELECT pg_get_expr(c.conbin, c.conrelid)
    INTO current_expression
    FROM pg_constraint AS c
   WHERE c.conrelid = 'public.portal_visibility_overrides'::regclass
     AND c.conname = 'portal_visibility_overrides_resource_key_check'
     AND c.contype = 'c';

  IF current_expression IS NULL THEN
    RAISE EXCEPTION 'Expected portal visibility resource constraint is missing';
  END IF;

  IF position('admin.projects.portfolio' IN current_expression) = 0 THEN
    ALTER TABLE public.portal_visibility_overrides
      DROP CONSTRAINT portal_visibility_overrides_resource_key_check;
    EXECUTE format(
      'ALTER TABLE public.portal_visibility_overrides ADD CONSTRAINT portal_visibility_overrides_resource_key_check CHECK ((%s) OR resource_key = %L)',
      current_expression,
      'admin.projects.portfolio'
    );
  END IF;
END
$migration$;

SELECT pg_notify('pgrst', 'reload schema');
