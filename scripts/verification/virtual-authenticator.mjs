import { puppeteer } from '../../node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import { Blocked } from './core.mjs';
import { ownedPrintEndpoint } from './print-capture.mjs';

const fail = (code, message) => {
	throw new Blocked(code, message);
};
const usage = 'Use passkey add PAGE EXACT_URL, or passkey allow|refuse|hold|state PAGE.';
// Chrome drops a virtual authenticator when the DevTools session that added it detaches, so each one stays
// attached for the life of the worker.
const attached = new Map();

async function add({ state, session, input, call }, inspectOwnership, connect) {
	if (attached.has(input.pageId)) fail('PASSKEY_PAGE', 'This page already has a virtual authenticator.');
	if (URL.parse(input.expectedUrl ?? '')?.origin !== state.origin) fail('PASSKEY_URL', usage);
	const endpoint = await inspectOwnership(state, session);
	const pages = (await call('list_pages', {})).structuredContent?.pages;
	const native = Array.isArray(pages) ? pages.filter((page) => page.url === input.expectedUrl) : [];
	if (native.length !== 1 || native[0].id !== input.pageId)
		fail('PASSKEY_PAGE', 'Native page ID and unique exact URL must agree.');
	const browser = await connect({ browserWSEndpoint: endpoint, defaultViewport: null });
	try {
		const matches = (await browser.pages()).filter((page) => !page.isClosed() && page.url() === input.expectedUrl);
		if (matches.length !== 1) fail('PASSKEY_PAGE', 'The URL must identify one live owned page.');
		const client = await matches[0].createCDPSession();
		await client.send('WebAuthn.enable');
		const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
			options: {
				protocol: 'ctap2',
				transport: 'internal',
				hasResidentKey: true,
				hasUserVerification: true,
				isUserVerified: true,
				automaticPresenceSimulation: true
			}
		});
		attached.set(input.pageId, { browser, client, authenticatorId });
	} catch (error) {
		await Promise.resolve(browser.disconnect()).catch(() => {});
		throw error;
	}
}

/**
 * A platform authenticator (Face ID, fingerprint, screen lock) for one page of the owned browser. `refuse` makes the
 * next ceremony fail with the same NotAllowedError a dismissed prompt raises. `hold` leaves the next prompt open,
 * unanswered, until the page aborts it or `allow` is used.
 */
export async function virtualAuthenticator(
	{ state, session, input, call },
	{ inspectOwnership = ownedPrintEndpoint, connect = (options) => puppeteer.connect(options) } = {}
) {
	if (!state.passkeys) fail('PASSKEYS_OFF', 'Passkeys need a worker started with launch --passkeys.');
	if (!Number.isSafeInteger(input.pageId) || input.pageId < 1) fail('PASSKEY_INPUT', usage);
	if (input.action === 'add') await add({ state, session, input, call }, inspectOwnership, connect);
	const authenticator = attached.get(input.pageId);
	if (!authenticator) fail('PASSKEY_PAGE', 'This page has no virtual authenticator; add one first.');
	const { client, authenticatorId } = authenticator;
	if (input.action === 'allow' || input.action === 'hold')
		await client.send('WebAuthn.setAutomaticPresenceSimulation', {
			authenticatorId,
			enabled: input.action === 'allow'
		});
	if (input.action === 'allow' || input.action === 'refuse')
		await client.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: input.action === 'allow' });
	else if (!['add', 'hold', 'state'].includes(input.action)) fail('PASSKEY_INPUT', usage);
	const { credentials } = await client.send('WebAuthn.getCredentials', { authenticatorId });
	// Never return a credential's private key.
	return {
		status: 'PASS',
		pageId: input.pageId,
		action: input.action,
		credentials: credentials.map(({ rpId, signCount, isResidentCredential }) => ({
			rpId,
			signCount,
			discoverable: isResidentCredential
		}))
	};
}
