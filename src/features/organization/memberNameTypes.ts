export type MemberNameSource = 'account' | 'organization';

export interface OrganizationMemberLabelRow {
	user_id: string;
	rank: string | null;
	first_name: string | null;
	last_name: string | null;
	email: string | null;
	name_source: MemberNameSource | null;
}
