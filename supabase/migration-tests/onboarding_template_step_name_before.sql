BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261113120000') THEN
    RAISE EXCEPTION 'Onboarding template step name fixture requires the preceding schema';
  END IF;
END;
$$;

CREATE SCHEMA IF NOT EXISTS upgrade_fixture;
INSERT INTO auth.users (id, email) VALUES
  ('5c0f7a10-0000-4000-8000-000000000001', 'step-name-unique@example.test');
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('5c0f7a10-0000-4000-8000-000000000101', 'Step Name Unique', '5c0f7a10-0000-4000-8000-000000000001');
INSERT INTO public.onboarding_templates (id, organization_id, name) VALUES
  ('5c0f7a10-0000-4000-8000-000000000401', '5c0f7a10-0000-4000-8000-000000000101', 'In-processing'),
  ('5c0f7a10-0000-4000-8000-000000000402', '5c0f7a10-0000-4000-8000-000000000101', 'Out-processing');
-- One name in two templates is allowed: the key is per template.
INSERT INTO public.onboarding_template_steps (id, organization_id, template_id, name, step_type, sort_order) VALUES
  ('5c0f7a10-0000-4000-8000-000000000501', '5c0f7a10-0000-4000-8000-000000000101', '5c0f7a10-0000-4000-8000-000000000401', 'Sign DA 31', 'paperwork', 0),
  ('5c0f7a10-0000-4000-8000-000000000502', '5c0f7a10-0000-4000-8000-000000000101', '5c0f7a10-0000-4000-8000-000000000401', 'Meet the commander', 'checkbox', 1),
  ('5c0f7a10-0000-4000-8000-000000000503', '5c0f7a10-0000-4000-8000-000000000101', '5c0f7a10-0000-4000-8000-000000000402', 'Sign DA 31', 'paperwork', 0);
CREATE TABLE upgrade_fixture.onboarding_template_step_name_before AS
  SELECT id, to_jsonb(s) AS saved FROM public.onboarding_template_steps s
  WHERE organization_id = '5c0f7a10-0000-4000-8000-000000000101';
DO $$
BEGIN
  IF (SELECT count(*) FROM upgrade_fixture.onboarding_template_step_name_before) <> 3 THEN
    RAISE EXCEPTION 'Onboarding template step name upgrade fixture is incomplete';
  END IF;
END;
$$;
COMMIT;
