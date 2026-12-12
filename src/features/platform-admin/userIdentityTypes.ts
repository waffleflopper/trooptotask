export type PlatformUserIdentityCommandResult =
	| { status: 'email_sent_audit_failed'; email: string; message: string }
	| { status: 'sent'; email: string; message: string }
	| { status: 'not_found' }
	| { status: 'provider_error'; message: string }
	| { status: 'rate_limited'; message: string };

export type PlatformTwoFactorResetResult =
	| { status: 'reset'; message: string }
	| { status: 'reset_audit_failed'; message: string }
	| { status: 'incomplete'; message: string }
	| { status: 'not_enrolled' }
	| { status: 'not_found' }
	| { status: 'provider_error' };

export interface PlatformUserIdentityCommands {
	sendPasswordReset(input: { userId: string; inboundOrigin: string }): Promise<PlatformUserIdentityCommandResult>;
	resetTwoFactor(input: { userId: string }): Promise<PlatformTwoFactorResetResult>;
}
