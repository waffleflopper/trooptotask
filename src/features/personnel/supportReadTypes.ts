export interface PersonnelSupportReader {
	countActivePersonnelByOrganization(organizationIds: string[]): Promise<Map<string, number>>;
	countActivePersonnelForOrganization(organizationId: string): Promise<number>;
}
