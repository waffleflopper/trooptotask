BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

SELECT results_eq(
  $$SELECT id, to_jsonb(s) FROM public.onboarding_template_steps s
    WHERE organization_id = '5c0f7a10-0000-4000-8000-000000000101' ORDER BY id$$,
  $$SELECT id, saved FROM upgrade_fixture.onboarding_template_step_name_before ORDER BY id$$,
  'the upgrade keeps every step and its values');
SELECT throws_ok(
  $$INSERT INTO public.onboarding_template_steps (organization_id, template_id, name, step_type)
    VALUES ('5c0f7a10-0000-4000-8000-000000000101', '5c0f7a10-0000-4000-8000-000000000401', 'Sign DA 31', 'checkbox')$$,
  '23505', NULL, 'a template refuses a second step with the same name');
SELECT throws_ok(
  $$UPDATE public.onboarding_template_steps SET name = 'Sign DA 31'
    WHERE id = '5c0f7a10-0000-4000-8000-000000000502'$$,
  '23505', NULL, 'renaming a step to a name its template already holds is refused');
SELECT lives_ok(
  $$INSERT INTO public.onboarding_template_steps (organization_id, template_id, name, step_type)
    VALUES ('5c0f7a10-0000-4000-8000-000000000101', '5c0f7a10-0000-4000-8000-000000000402', 'Meet the commander', 'checkbox')$$,
  'another template may hold a step of the same name');
SELECT * FROM finish();
ROLLBACK;
