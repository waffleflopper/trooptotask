import type { SupabaseClient } from '$lib/server/database';
import { mapProviderPasswordError, validatePassword } from './passwordPolicy';
import type { PasswordCompletionState, PendingAuthFlow } from './contracts';
import { passwordAttempt, type PasswordAttempt } from './passwordCompletion.server';
import { checkSessionAssurance } from './sessionAssurance.server';
import { removePasskeysForRecovery } from './passkeys.server';
import { verifyPasswordProof } from './passwordProof.server';
import { checkPasswordUpdateRateLimit } from './passwordUpdateRateLimit.server';
import { durableRateLimitAuditDetails } from '$lib/access/index.server';

type PasswordUpdateIdentity = {
	supabase: SupabaseClient;
	user: { id: string; email?: string } | null;
	session: { user: { id: string }; access_token: string; expires_at?: number } | null;
	authFlow: PendingAuthFlow;
};

type PasswordUpdateResult =
	| {
			status:
				| 'inactive'
				| 'invalid-input'
				| 'invalid-action'
				| 'password-required'
				| 'current-password-required'
				| 'password-mismatch'
				| 'email-unavailable'
				| 'incorrect-password'
				| 'proof-unavailable'
				| 'assurance-unavailable'
				| 'expired'
				| 'mfa-required';
	  }
	| { status: 'invalid-password'; error: string }
	| { status: 'reconciliation'; state: PasswordCompletionState; error: string | null }
	| { status: 'revocation-pending'; userId: string; remaining: 'sessions' | 'passkeys' }
	| {
			status: 'limited';
			retryAfterSeconds: number;
			userId: string;
			userEmail: string | null;
			ip: string;
			auditDetails: Record<string, unknown>;
	  }
	| { status: 'complete'; clearRecoveryFlow: boolean };

export async function updateIdentityPassword(
	locals: PasswordUpdateIdentity,
	readInput: () => Promise<Record<string, unknown> | null>,
	getClientAddress: () => string
): Promise<PasswordUpdateResult> {
	const { user, session } = locals;
	if (
		typeof user?.id !== 'string' ||
		!user.id ||
		session?.user?.id !== user.id ||
		typeof session.access_token !== 'string' ||
		!/^\S+$/.test(session.access_token) ||
		typeof session.expires_at !== 'number' ||
		!Number.isFinite(session.expires_at) ||
		session.expires_at <= Date.now() / 1000
	) {
		return { status: 'inactive' };
	}
	const userId = user.id;
	const userEmail = typeof user.email === 'string' ? user.email : null;
	const input = await readInput();
	if (!input) return { status: 'invalid-input' };
	const { currentPassword, password, confirmPassword, action } = input;
	const attempt = await passwordAttempt(locals);
	if ((attempt === 'expired' && action !== 'restart') || attempt === 'unavailable')
		return reconciliationResult(attempt);
	if (attempt || action !== undefined) {
		const limited = await checkPasswordLimit({ getClientAddress, userId, userEmail });
		if (limited) return limited;
		const denied = await authorizeCompletion(locals);
		if (denied) return denied;
		if (action === 'restart') {
			const restarted = await passwordAttempt(locals, 'restart');
			return restarted === null ? { status: 'complete', clearRecoveryFlow: false } : reconciliationResult(restarted);
		}
		if (action !== undefined && action !== 'complete') return { status: 'invalid-action' };
		if (!attempt || typeof attempt === 'string') return reconciliationResult(attempt);
		if (attempt.expiresAt <= Date.now() / 1000) return reconciliationResult('expired');
		const reconciled =
			attempt.state === 'started' && action === 'complete'
				? await passwordAttempt(locals, 'reconcile', attempt.id)
				: attempt;
		if (!reconciled || typeof reconciled === 'string' || !['pending', 'complete'].includes(reconciled.state))
			return reconciliationResult(reconciled);
		return finishPasswordCompletion(locals, reconciled);
	}
	if (typeof password !== 'string') {
		return { status: 'password-required' };
	}
	const passwordError = validatePassword(password);
	if (passwordError) {
		return { status: 'invalid-password', error: passwordError };
	}
	if (session.expires_at <= Date.now() / 1000) return { status: 'inactive' };

	const isRecoveryOrInviteFlow = locals.authFlow === 'recovery' || locals.authFlow === 'invite';

	if (!isRecoveryOrInviteFlow) {
		if (typeof currentPassword !== 'string' || !currentPassword) {
			return { status: 'current-password-required' };
		}

		if (typeof confirmPassword !== 'string' || password !== confirmPassword) {
			return { status: 'password-mismatch' };
		}

		const email = userEmail;
		if (!email) {
			return { status: 'email-unavailable' };
		}

		const limitedResponse = await checkPasswordLimit({
			getClientAddress,
			userId,
			userEmail: email
		});
		if (limitedResponse) {
			return limitedResponse;
		}
		if (session.expires_at <= Date.now() / 1000) return { status: 'inactive' };

		const proof = await verifyPasswordProof(userId, email, currentPassword).catch(() => 'unavailable' as const);
		if (proof === 'incorrect') {
			return { status: 'incorrect-password' };
		}
		if (proof !== 'accepted') {
			return { status: 'proof-unavailable' };
		}
		if (session.expires_at <= Date.now() / 1000) return { status: 'inactive' };
	} else {
		const limitedResponse = await checkPasswordLimit({
			getClientAddress,
			userId,
			userEmail
		});
		if (limitedResponse) {
			return limitedResponse;
		}
		if (session.expires_at <= Date.now() / 1000) return { status: 'inactive' };
	}

	const denied = await authorizeCompletion(locals);
	if (denied) return denied;
	const admitted = await passwordAttempt(locals, 'begin');
	if (!admitted || typeof admitted === 'string' || !admitted.acquired) return reconciliationResult(admitted);
	const mutation = await Promise.resolve()
		.then(() => locals.supabase.auth.updateUser({ password, data: { ttt_password_attempt: admitted.id } }))
		.catch(() => null);
	const providerError = mutation?.error ? mapProviderPasswordError(mutation.error) : null;
	const reconciled = await passwordAttempt(locals, 'reconcile', admitted.id);
	if (!reconciled || typeof reconciled === 'string' || !['pending', 'complete'].includes(reconciled.state))
		return reconciliationResult(reconciled, providerError);
	return finishPasswordCompletion(locals, reconciled);
}

async function revokeOtherSessions(locals: PasswordUpdateIdentity, expiresAt: number): Promise<boolean> {
	if (!(expiresAt > Date.now() / 1000)) return false;
	try {
		// The session helper suppresses 401/403/404. Use the explicit-token SDK call
		// so denial cannot be mistaken for revocation; no service-role credential is used.
		return (await locals.supabase.auth.admin.signOut(locals.session!.access_token, 'others'))?.error === null;
	} catch {
		return false;
	}
}

// A passkey can sign in until it is deleted, so a pass that removed any is followed by another sign-out.
const REMOVAL_PASSES = 3;

/*
 * Signs out the other sessions. A recovery also removes every passkey. Sessions end first, so an unexpired token
 * cannot add a passkey after the list is read, and only a list that is empty after a sign-out finishes the job.
 */
async function endOtherAccess(
	locals: PasswordUpdateIdentity,
	attempt: PasswordAttempt
): Promise<'sessions' | 'passkeys' | null> {
	for (let pass = 0; pass < REMOVAL_PASSES; pass++) {
		if (!(await revokeOtherSessions(locals, attempt.expiresAt))) return 'sessions';
		if (attempt.flow !== 'recovery') return null;
		const listed = await removePasskeysForRecovery(locals.supabase, locals.user!.id);
		if (listed === 0) return null;
		if (listed === null) break;
	}
	// The reset stays pending either way, but a passkey removed just now may have signed in first.
	await revokeOtherSessions(locals, attempt.expiresAt);
	return 'passkeys';
}

async function finishPasswordCompletion(
	locals: PasswordUpdateIdentity,
	attempt: PasswordAttempt
): Promise<PasswordUpdateResult> {
	if (attempt.state !== 'complete') {
		const remaining = await endOtherAccess(locals, attempt);
		if (remaining) return { status: 'revocation-pending', userId: locals.user!.id, remaining };
		const completed = await passwordAttempt(locals, 'complete', attempt.id);
		if (!completed || typeof completed === 'string' || completed.state !== 'complete')
			return reconciliationResult(completed);
	}
	return { status: 'complete', clearRecoveryFlow: attempt.flow === 'recovery' };
}

function reconciliationResult(
	attempt: Awaited<ReturnType<typeof passwordAttempt>>,
	error: string | null = null
): PasswordUpdateResult {
	const state = typeof attempt === 'object' ? attempt?.state : attempt;
	return { status: 'reconciliation', state: state ?? null, error };
}

async function authorizeCompletion(locals: PasswordUpdateIdentity): Promise<PasswordUpdateResult | null> {
	const assurance = await checkSessionAssurance(locals, locals.session!);
	if (assurance === 'unavailable') return { status: 'assurance-unavailable' };
	if (assurance === 'expired') return { status: 'expired' };
	if (assurance === 'mfa_required') return { status: 'mfa-required' };
	return null;
}

async function checkPasswordLimit(input: {
	getClientAddress: () => string;
	userId: string;
	userEmail: string | null;
}): Promise<PasswordUpdateResult | null> {
	const ip = input.getClientAddress();
	const rateLimit = await checkPasswordUpdateRateLimit({ userId: input.userId, ip });
	if (!rateLimit.limited) return null;
	return {
		status: 'limited',
		retryAfterSeconds: Math.max(1, Math.ceil(rateLimit.retryAfterMs / 1000)),
		userId: input.userId,
		userEmail: input.userEmail,
		ip,
		auditDetails: durableRateLimitAuditDetails(rateLimit)
	};
}
