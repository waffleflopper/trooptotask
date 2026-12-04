import type { SettingsMemberRow } from './contracts';

export type OwnershipTransferCandidate = Pick<SettingsMemberRow, 'id' | 'userId' | 'email' | 'membershipRole'> & {
	name: string | null;
};

export function ownershipCandidateLabel({ name, email }: Pick<OwnershipTransferCandidate, 'name' | 'email'>): string {
	return name ? `${name} (${email})` : (email ?? 'Unknown member');
}
