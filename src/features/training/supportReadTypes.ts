export interface TrainingSupportReader {
	countTrainingTypesByOrganization(organizationIds: string[]): Promise<Map<string, number>>;
}
