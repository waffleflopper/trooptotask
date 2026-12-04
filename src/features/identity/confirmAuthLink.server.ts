import type { SupabaseClient } from '$lib/server/database';
import { getAuthConfirmState } from './authConfirm.server';
import { createAuthSessionMarker } from './mfaGate.server';

type ConfirmationResult =
	| { status: 'invalid' }
	| { status: 'sign-in'; next: string }
	| {
			status: 'confirmed';
			next: string;
			cookie: NonNullable<ReturnType<typeof createAuthSessionMarker>>;
	  };

export async function confirmAuthLink(
	{ supabase }: { supabase: SupabaseClient },
	input: {
		tokenHash: string | null;
		type: string | null;
		next: string | null;
	}
): Promise<ConfirmationResult> {
	const confirmation = getAuthConfirmState(input);
	if (confirmation.status !== 'valid') return { status: 'invalid' };

	let verified: Awaited<ReturnType<typeof supabase.auth.verifyOtp>>;
	try {
		verified = await supabase.auth.verifyOtp({
			token_hash: confirmation.tokenHash,
			type: confirmation.type
		});
	} catch {
		return { status: 'invalid' };
	}
	if (verified.error) return { status: 'invalid' };

	const { session, user } = verified.data ?? {};
	if (confirmation.type === 'invite' || confirmation.type === 'recovery') {
		if (!session || !user) return { status: 'invalid' };
		const cookie = createAuthSessionMarker(confirmation.type, session, user);
		return cookie ? { status: 'confirmed', next: confirmation.next, cookie } : { status: 'invalid' };
	}

	return { status: 'sign-in', next: confirmation.next };
}
