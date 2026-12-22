import type { SupabaseClient } from '$lib/server/database';
import { env } from '$env/dynamic/private';
import { SUPPORT_EMAIL } from '$lib/domain/supportContact';
import { getAdminClient } from '$lib/server/supabase';

type AuthEmailResult = 'sent' | 'user_not_found' | 'failed';

interface SendAuthEmailInput {
	supabase: SupabaseClient;
	type: 'recovery';
	email: string;
	redirectTo: string;
	expectedUserId?: string;
}

function isMissingUser(error: { code?: string } | null): boolean {
	return error?.code === 'user_not_found';
}

function escapeHtmlAttribute(value: string): string {
	return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export async function sendAuthEmail(
	input: SendAuthEmailInput,
	fetchImpl: typeof fetch = fetch
): Promise<AuthEmailResult> {
	const apiKey = env.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
	const from = env.RESEND_FROM_EMAIL ?? process.env.RESEND_FROM_EMAIL;
	if (!apiKey || !from) {
		console.error('[auth-email] Resend delivery is not configured');
		return 'failed';
	}

	let result: Awaited<ReturnType<typeof input.supabase.auth.admin.generateLink>>;
	try {
		result = await input.supabase.auth.admin.generateLink({
			type: input.type,
			email: input.email,
			options: { redirectTo: input.redirectTo }
		});
	} catch {
		console.error('[auth-email] Supabase link generation failed');
		return 'failed';
	}
	const { data, error } = result;
	if (isMissingUser(error)) return 'user_not_found';
	if (error) {
		console.error('[auth-email] Supabase link generation failed');
		return 'failed';
	}

	const tokenHash = data?.properties?.hashed_token;
	if (
		!tokenHash ||
		data.properties.verification_type !== input.type ||
		data.user?.email?.toLowerCase() !== input.email.toLowerCase() ||
		(input.expectedUserId && data.user.id !== input.expectedUserId)
	) {
		console.error('[auth-email] Supabase returned an unexpected link identity or type');
		return 'failed';
	}

	const link = new URL(input.redirectTo);
	link.searchParams.set('token_hash', tokenHash);
	const url = link.toString();
	const subject = 'Reset your TroopToTask password';
	const text = `Use this link to reset your TroopToTask password.\n\n${url}\n\nIf you did not request this, you can ignore this email.`;
	const html = `<p>Use this link to reset your TroopToTask password.</p><p><a href="${escapeHtmlAttribute(url)}">Reset your password</a></p><p>If you did not request this, you can ignore this email.</p>`;

	try {
		const response = await fetchImpl('https://api.resend.com/emails', {
			method: 'POST',
			headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
			body: JSON.stringify({ from, to: [input.email], subject, text, html })
		});
		if (!response.ok) {
			console.error('[auth-email] Resend rejected email with status:', response.status);
			return 'failed';
		}
	} catch {
		console.error('[auth-email] Resend delivery failed');
		return 'failed';
	}

	return 'sent';
}

export function sendPublicRecoveryEmail(email: string, redirectTo: string): Promise<AuthEmailResult> {
	return sendAuthEmail({ supabase: getAdminClient(), type: 'recovery', email, redirectTo });
}

/* Account notices carry no link or token, only plain paragraphs. */
async function sendAccountNotice(
	email: string,
	subject: string,
	paragraphs: string[],
	fetchImpl: typeof fetch,
	signal?: AbortSignal
): Promise<Exclude<AuthEmailResult, 'user_not_found'>> {
	const apiKey = env.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
	const from = env.RESEND_FROM_EMAIL ?? process.env.RESEND_FROM_EMAIL;
	if (!apiKey || !from) {
		console.error('[auth-email] Resend delivery is not configured');
		return 'failed';
	}
	const text = paragraphs.join('\n\n');
	const html = paragraphs.map((paragraph) => `<p>${escapeHtmlAttribute(paragraph)}</p>`).join('');
	try {
		const response = await fetchImpl('https://api.resend.com/emails', {
			method: 'POST',
			headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
			body: JSON.stringify({ from, to: [email], subject, text, html }),
			signal
		});
		if (!response.ok) {
			console.error('[auth-email] Resend rejected email with status:', response.status);
			return 'failed';
		}
	} catch {
		console.error('[auth-email] Resend delivery failed');
		return 'failed';
	}
	return 'sent';
}

export function sendTwoFactorResetNotice(email: string, fetchImpl: typeof fetch = fetch) {
	return sendAccountNotice(
		email,
		'Two-factor was reset on your TroopToTask account',
		[
			'A TroopToTask platform operator reset two-factor on your account, and you were signed out on every device.',
			'Sign in with your password. To turn two-factor back on, open your account menu and choose "Turn on two-factor".',
			`If you did not ask for this, contact ${SUPPORT_EMAIL}.`
		],
		fetchImpl
	);
}

export function sendPasskeyAddedNotice(email: string, addedAt: string, fetchImpl: typeof fetch = fetch) {
	const when = new Intl.DateTimeFormat('en-US', {
		year: 'numeric',
		month: 'long',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
		timeZone: 'UTC',
		timeZoneName: 'short'
	}).format(new Date(addedAt));
	return sendAccountNotice(
		email,
		'A passkey was added to your TroopToTask account',
		[
			`A passkey was added to your TroopToTask account on ${when}.`,
			"If you added it, you don't need to do anything.",
			'If you didn\'t, open Account > Sign-in & security and choose "Remove" next to it under "Passkeys".',
			'Then reset your password with "Forgot password?" on the sign-in page. A reset removes every passkey on your account and signs out your other devices.',
			`Then contact support at ${SUPPORT_EMAIL}.`
		],
		fetchImpl,
		AbortSignal.timeout(10_000)
	);
}
