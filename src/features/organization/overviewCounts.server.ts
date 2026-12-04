export interface OrganizationOverviewCountsPort {
	countActiveUngroupedPeople(): Promise<number>;
	countMembersCoveringNoGroups(): Promise<number>;
}
