import { goto } from '$app/navigation';

/*
 * The browser half of the passkey ceremonies: the server speaks base64url JSON, WebAuthn wants bytes.
 * Password manager extensions can answer with look-alike objects, so results are cast, not instanceof checked.
 */

export type PasskeyCreationOptions = PublicKeyCredentialCreationOptionsJSON;
export type PasskeyRequestOptions = PublicKeyCredentialRequestOptionsJSON;

export function passkeysSupported(): boolean {
	return typeof PublicKeyCredential === 'function';
}

/** `proof` names what the server still needs: the password, or a code from the authenticator app. */
export type PasskeyReply<T> =
	| { ok: true; data: T }
	| { ok: false; status: number; error: string; proof?: 'password' | 'code' };

const UNREACHABLE = 'Could not reach TroopToTask. Check your connection and try again.';

export async function passkeyRequest<T>(
	url: string,
	method: 'POST' | 'PATCH' | 'DELETE',
	body: unknown,
	/** False once the view that asked is gone, so a late reply cannot move the person. */
	isCurrent: () => boolean = () => true
): Promise<PasskeyReply<T>> {
	try {
		const response = await fetch(url, {
			method,
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		// A session that ended or was suspended answers with a redirect to the page that explains why.
		if (response.redirected) {
			if (isCurrent()) await goto(response.url);
			return { ok: false, status: response.status, error: '' };
		}
		const payload = (await response.json()) as T & { error?: unknown; proof?: unknown };
		if (response.ok) return { ok: true, data: payload };
		return {
			ok: false,
			status: response.status,
			error: typeof payload.error === 'string' ? payload.error : UNREACHABLE,
			...(payload.proof === 'password' || payload.proof === 'code' ? { proof: payload.proof } : {})
		};
	} catch {
		return { ok: false, status: 0, error: UNREACHABLE };
	}
}

function toBytes(value: string): Uint8Array<ArrayBuffer> {
	return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
}

function toText(buffer: ArrayBuffer): string {
	return btoa(String.fromCharCode(...new Uint8Array(buffer)))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
}

const withBytes = (list: PublicKeyCredentialDescriptorJSON[] | undefined) =>
	list?.map((entry) => ({ ...entry, id: toBytes(entry.id) }) as PublicKeyCredentialDescriptor);

// NotAllowedError also covers a prompt that timed out and a device with no passkey to offer.
const CANCELLED = new Set(['NotAllowedError', 'AbortError']);

async function prompt(request: () => Promise<Credential | null>): Promise<PublicKeyCredential | null> {
	try {
		return (await request()) as PublicKeyCredential | null;
	} catch (error) {
		if (error instanceof DOMException && CANCELLED.has(error.name)) return null;
		throw error;
	}
}

/** Resolves null when the person closes the prompt, or `signal` aborts it. */
export async function createPasskey(options: PasskeyCreationOptions, signal: AbortSignal) {
	const publicKey = {
		...options,
		challenge: toBytes(options.challenge),
		user: { ...options.user, id: toBytes(options.user.id) },
		excludeCredentials: withBytes(options.excludeCredentials)
	} as PublicKeyCredentialCreationOptions;
	const credential = await prompt(() => navigator.credentials.create({ publicKey, signal }));
	if (!credential) return null;
	const response = credential.response as AuthenticatorAttestationResponse;
	return {
		id: credential.id,
		rawId: toText(credential.rawId),
		type: 'public-key',
		response: {
			clientDataJSON: toText(response.clientDataJSON),
			attestationObject: toText(response.attestationObject),
			transports: response.getTransports?.()
		}
	};
}

/** Resolves null when the person closes the prompt, or `signal` aborts it. */
export async function getPasskey(options: PasskeyRequestOptions, signal: AbortSignal) {
	const publicKey = {
		...options,
		challenge: toBytes(options.challenge),
		allowCredentials: withBytes(options.allowCredentials)
	} as PublicKeyCredentialRequestOptions;
	const credential = await prompt(() => navigator.credentials.get({ publicKey, signal }));
	if (!credential) return null;
	const response = credential.response as AuthenticatorAssertionResponse;
	return {
		id: credential.id,
		rawId: toText(credential.rawId),
		type: 'public-key',
		response: {
			clientDataJSON: toText(response.clientDataJSON),
			authenticatorData: toText(response.authenticatorData),
			signature: toText(response.signature),
			userHandle: response.userHandle ? toText(response.userHandle) : undefined
		}
	};
}
