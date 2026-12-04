export interface RatingSchemeSupportReader {
	countEntriesByOrganization(organizationIds: string[]): Promise<Map<string, number>>;
}
