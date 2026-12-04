import type { Session } from '@supabase/supabase-js';
import type { SupabaseClient } from '$lib/server/database';
import { isMfaStepUpRequired } from './mfaGate.server';

type SessionAssurance = 'allowed' | 'mfa_required' | 'expired' | 'unavailable';

export async function checkSessionAssurance(
	{ supabase }: { supabase: SupabaseClient },
	session: Pick<Session, 'access_token' | 'expires_at'>
): Promise<SessionAssurance> {
	try {
		const result = await supabase.auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
		if (
			result?.error !== null ||
			!['aal1', 'aal2'].includes(result.data?.currentLevel ?? '') ||
			!['aal1', 'aal2'].includes(result.data?.nextLevel ?? '')
		)
			return 'unavailable';
		if (
			typeof session.expires_at !== 'number' ||
			!Number.isFinite(session.expires_at) ||
			session.expires_at <= Date.now() / 1000
		)
			return 'expired';
		return isMfaStepUpRequired(result.data) ? 'mfa_required' : 'allowed';
	} catch {
		return 'unavailable';
	}
}
