// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import SecurityPage from '$features/identity/SecurityPage.svelte';
import Login from './login/+page.svelte';

/* A submit reaches the server unless the page's enhance callback cancels it. */
const sent = vi.hoisted(() => ({ passwordSignIns: 0 }));
vi.mock('$app/forms', () => ({
	enhance: (form: HTMLFormElement, submit: (input: { cancel: () => void }) => unknown) => {
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			let cancelled = false;
			submit({ cancel: () => (cancelled = true) });
			if (!cancelled) sent.passwordSignIns += 1;
		});
	}
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidateAll: vi.fn() }));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/auth/login') } }));

const prompt = { get: vi.fn(), create: vi.fn() };
const posted: { url: string; body: Record<string, unknown> }[] = [];
let replies: Record<string, () => Promise<Response>> = {};

/** A promise the test settles when it chooses, standing in for a slow prompt or server. */
function held<T>() {
	let release!: (value: T) => void;
	const promise = new Promise<T>((resolve) => (release = resolve));
	return { promise, release };
}
const settled = () => new Promise((resolve) => setTimeout(resolve));
const bytes = () => new Uint8Array([1, 2, 3]).buffer;

beforeEach(() => {
	sent.passwordSignIns = 0;
	posted.length = 0;
	replies = {};
	vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
	Object.defineProperty(navigator, 'credentials', { configurable: true, value: prompt });
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init: RequestInit) => {
			posted.push({ url, body: JSON.parse(String(init.body)) });
			return replies[url]!();
		})
	);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

const newCredential = () => ({
	id: 'new',
	rawId: bytes(),
	response: { clientDataJSON: bytes(), attestationObject: bytes() }
});
const addOptions = async () =>
	Response.json({ ticket: 'ticket-1', options: { challenge: 'AQID', user: { id: 'AQID' } } });
function renderSecurity() {
	return render(SecurityPage, {
		props: {
			security: { hasMFA: false, currentEmail: 'synthetic@example.test', pendingEmail: null },
			passwordCompletion: null,
			form: null,
			mfaSetupHref: '/auth/mfa-setup',
			passkeys: {
				status: 'ready',
				passkeys: [{ id: 'k1', name: 'Old key', createdAt: '2026-01-01T00:00:00Z', lastUsedAt: null }]
			}
		}
	});
}
async function submitWithPassword(opener: string, form: string) {
	await fireEvent.click(screen.getByRole('button', { name: opener }));
	await fireEvent.input(screen.getByLabelText('Current password'), { target: { value: 'synthetic-password' } });
	await fireEvent.submit(screen.getByRole('form', { name: form }));
}
const submitAdd = () => submitWithPassword('Add a passkey', 'Add a passkey');
const submitRemove = () => submitWithPassword('Remove Old key', 'Remove Old key');
async function submitRename() {
	await fireEvent.click(screen.getByRole('button', { name: 'Rename Old key' }));
	await fireEvent.submit(screen.getByRole('form', { name: 'Rename Old key' }));
}

it('saves the passkey the device made when another panel is asked for while the prompt is open', async () => {
	const device = held<unknown>();
	prompt.create.mockReturnValue(device.promise);
	replies['/api/account/passkeys/options'] = addOptions;
	replies['/api/account/passkeys'] = async () => Response.json({ passkey: {} });
	renderSecurity();
	await submitAdd();
	await settled();

	for (const name of ['Rename Old key', 'Remove Old key']) {
		const trigger = screen.getByRole('button', { name });
		expect(trigger).toBeDisabled();
		await fireEvent.click(trigger);
	}
	device.release(newCredential());
	await settled();

	expect(posted.at(-1)).toMatchObject({ url: '/api/account/passkeys', body: { ticket: 'ticket-1' } });
	expect(screen.getByRole('status')).toHaveTextContent('Passkey added.');
	expect(screen.getByRole('button', { name: 'Add a passkey' })).toHaveFocus();
});

/* What a session that has ended gets back: the browser has already followed the reply to Sign In. */
const signedOut = () =>
	Object.defineProperties(new Response('{}'), {
		redirected: { value: true },
		url: { value: 'http://localhost/auth/login' }
	});

it.each([
	{ action: 'asking to add one', url: '/api/account/passkeys/options', submit: submitAdd },
	{ action: 'saving a new one', url: '/api/account/passkeys', submit: submitAdd },
	{ action: 'renaming one', url: '/api/account/passkeys/k1', submit: submitRename },
	{ action: 'removing one', url: '/api/account/passkeys/k1', submit: submitRemove }
])('does not move a person who left while $action', async ({ url, submit }) => {
	const reply = held<Response>();
	prompt.create.mockResolvedValue(newCredential());
	replies['/api/account/passkeys/options'] = addOptions;
	replies[url] = () => reply.promise;
	const view = renderSecurity();
	await submit();
	await settled();
	expect(posted.at(-1)?.url).toBe(url);
	view.unmount();
	reply.release(signedOut());
	await settled();
	expect(goto).not.toHaveBeenCalled();
});

function startPasskeySignIn() {
	const device = held<unknown>();
	const verified = held<Response>();
	const options = held<Response>();
	prompt.get.mockReturnValue(device.promise);
	replies['/api/auth/passkey/sign-in/options'] = () => options.promise;
	replies['/api/auth/passkey/sign-in/verify'] = () => verified.promise;
	const view = render(Login, {
		props: { data: { viewer: null, reauth: false, nextPath: null, passkeys: true }, form: null }
	});
	return {
		view,
		answerOptions: () => options.release(Response.json({ challengeId: 'c', options: { challenge: 'AQID' } })),
		usePasskey: () =>
			device.release({
				id: 'k',
				rawId: bytes(),
				response: { clientDataJSON: bytes(), authenticatorData: bytes(), signature: bytes() }
			}),
		accept: () => verified.release(Response.json({ redirectTo: '/dashboard' })),
		refuse: () => verified.release(Response.json({ error: 'Refused' }, { status: 401 }))
	};
}
const passwordForm = () => screen.getByTestId('login-submit').closest('form')!;

it('sends no password sign-in while a passkey sign-in is pending', async () => {
	const attempt = startPasskeySignIn();
	await fireEvent.click(await screen.findByTestId('login-passkey'));

	expect(screen.getByTestId('login-submit')).toBeDisabled();
	await fireEvent.submit(passwordForm());
	expect(sent.passwordSignIns).toBe(0);

	attempt.answerOptions();
	await settled();
	attempt.usePasskey();
	await settled();
	attempt.refuse();
	await settled();
	await fireEvent.submit(passwordForm());
	expect(sent.passwordSignIns).toBe(1);
});

it('offers no passkey sign-in while a password sign-in is pending', async () => {
	startPasskeySignIn();
	const passkey = await screen.findByTestId('login-passkey');
	await fireEvent.submit(passwordForm());
	expect(sent.passwordSignIns).toBe(1);
	expect(passkey).toBeDisabled();
});

it('opens no prompt for a person who left while the challenge was on its way', async () => {
	const attempt = startPasskeySignIn();
	await fireEvent.click(await screen.findByTestId('login-passkey'));
	attempt.view.unmount();
	attempt.answerOptions();
	await settled();
	expect(prompt.get).not.toHaveBeenCalled();
});

it('does not move a person who left while their passkey was being checked', async () => {
	const attempt = startPasskeySignIn();
	await fireEvent.click(await screen.findByTestId('login-passkey'));
	attempt.answerOptions();
	await settled();
	attempt.usePasskey();
	await settled();
	attempt.view.unmount();
	attempt.accept();
	await settled();
	expect(goto).not.toHaveBeenCalled();
});

/* A device prompt nobody answers. Only the page can close it, and Chrome refuses a second one meanwhile. */
const unanswered = ({ signal }: { signal?: AbortSignal }) =>
	new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));

async function openSignInPrompt() {
	const attempt = startPasskeySignIn();
	prompt.get.mockImplementation(unanswered);
	await fireEvent.click(await screen.findByTestId('login-passkey'));
	attempt.answerOptions();
	await settled();
	return attempt.view;
}
async function openAddPrompt() {
	prompt.create.mockImplementation(unanswered);
	replies['/api/account/passkeys/options'] = addOptions;
	const view = renderSecurity();
	await submitAdd();
	await settled();
	return view;
}

it.each([
	{ place: 'Sign In', open: openSignInPrompt, asked: prompt.get },
	{ place: 'Sign-in & security', open: openAddPrompt, asked: prompt.create }
])('closes the open device prompt when the person leaves $place', async ({ open, asked }) => {
	const view = await open();
	const [{ signal }] = asked.mock.calls[0] as [{ signal: AbortSignal }];
	view.unmount();
	expect(signal?.aborted).toBe(true);
});
