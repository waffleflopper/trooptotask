export interface ApprovalAttention {
	kind: 'archive' | 'deletion';
	count: number;
	oldestCreatedAt: string;
}

export interface InvitationAttention {
	id: string;
	email: string;
	expiresAt: string;
	reason: 'deliveryFailed' | 'expiringSoon';
}

export interface InvitationsAttention {
	pending: number;
	attention: readonly InvitationAttention[];
}

export interface AdminAttention {
	approvals: Promise<readonly ApprovalAttention[]>;
	invitations: Promise<InvitationsAttention>;
}

export interface AdminAttentionSnapshot {
	approvals: readonly ApprovalAttention[];
	invitations: readonly InvitationAttention[];
}
