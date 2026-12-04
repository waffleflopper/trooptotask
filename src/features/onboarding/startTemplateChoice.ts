import type { OnboardingTemplate } from './onboarding.types';

export function preselectedTemplateId(templates: readonly OnboardingTemplate[]): string {
	const defaultTemplate = templates.find((template) => template.isDefault);
	if (defaultTemplate) return defaultTemplate.id;
	return templates.length === 1 ? templates[0].id : '';
}
