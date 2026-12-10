-- An onboarding template holds one step of each name. Without a key, a second step with the same name could be saved,
-- and the lookup by (template, name) that reads one row then met two. Run the duplicate check before applying this:
-- the key cannot be added while a template still holds two steps of one name.
ALTER TABLE public.onboarding_template_steps
  ADD CONSTRAINT onboarding_template_steps_template_name_unique UNIQUE (organization_id, template_id, name);
