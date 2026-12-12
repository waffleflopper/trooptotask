import type { SupabaseClient } from '$lib/server/database';
import { sendAuthEmail, sendTwoFactorResetNotice } from './authEmailDelivery.server';
import { createIdentityPlatformSupportReader } from './platformSupportReader.server';
import type { IdentityPlatformAccountEmailPort } from './contracts';

export function createIdentityPlatformAccountEmailPort(client: SupabaseClient): IdentityPlatformAccountEmailPort {
	const accounts = createIdentityPlatformSupportReader(client);
	return {
		async getUserEmailById(userId) {
			const account = await accounts.getAuthUser(userId);
			if (account.status === 'auth_error') return { status: 'provider_error', message: account.message };
			if (account.status === 'not_found' || !account.user.email) return { status: 'not_found' };
			return { status: 'found', email: account.user.email };
		},
		async sendPasswordResetEmail(input) {
			const result = await sendAuthEmail({
				supabase: client,
				type: 'recovery',
				email: input.email,
				redirectTo: input.redirectTo,
				expectedUserId: input.userId
			});
			return result === 'sent' ? { ok: true } : { ok: false, message: 'Failed to send password reset email' };
		},
		async removeTwoFactorAndSessions(userId) {
			// A delete whose response was lost may still have committed; a retry would then report nothing to reset.
			const factorIsGone = async (id: string) => {
				const { data, error } = await client.auth.admin.mfa.listFactors({ userId });
				return !error && !!data && !data.factors.some((factor) => factor.id === id);
			};
			try {
				const { data, error } = await client.auth.admin.mfa.listFactors({ userId });
				if (error || !data) return 'provider_error';
				const verified = data.factors.filter((factor) => factor.status === 'verified');
				if (verified.length === 0) return 'none';
				// Sessions go first: after a failure the operator can run the reset again, which a removed factor would block.
				const revoked = await client.rpc('revoke_user_sessions', { p_user_id: userId });
				if (revoked.error) return 'provider_error';
				for (const factor of verified) {
					const removed = await client.auth.admin.mfa.deleteFactor({ id: factor.id, userId });
					if (removed.error && !(await factorIsGone(factor.id))) return 'provider_error';
				}
				return 'removed';
			} catch {
				return 'provider_error';
			}
		},
		async sendTwoFactorResetNotice(email) {
			return { ok: (await sendTwoFactorResetNotice(email)) === 'sent' };
		}
	};
}
