export interface OnboardingSupportReader {
	countTemplateStepsByOrganization(organizationIds: string[]): Promise<Map<string, number>>;
}
