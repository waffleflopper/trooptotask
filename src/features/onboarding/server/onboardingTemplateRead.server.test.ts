import { describe, it, expect } from 'vitest';
import { createQueryPortsContext } from '$features/onboarding/server/onboardingPersistence.test-support.server';
import { fetchOnboardingTemplateActivity } from './onboardingTemplateRead.server';

describe('fetchOnboardingTemplateActivity', () => {
	it('counts in-progress packets per template, including templates with none', async () => {
		const ctx = createQueryPortsContext();
		ctx.store.seed('onboarding_templates', [
			{ id: 'tmpl-1', name: 'Basic Checklist', organization_id: 'test-org' },
			{ id: 'tmpl-2', name: 'Advanced Checklist', organization_id: 'test-org' }
		]);
		ctx.store.seed('personnel_onboardings', [
			{ id: 'p1', template_id: 'tmpl-1', status: 'in_progress', organization_id: 'test-org' },
			{ id: 'p2', template_id: 'tmpl-1', status: 'in_progress', organization_id: 'test-org' },
			{ id: 'p3', template_id: 'tmpl-1', status: 'completed', organization_id: 'test-org' }
		]);

		expect(await fetchOnboardingTemplateActivity(ctx)).toEqual({ 'tmpl-1': 2, 'tmpl-2': 0 });
	});
});
