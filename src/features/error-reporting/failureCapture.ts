export interface CapturedFailure {
	name: string;
	code: string | null;
	message: string;
}

export const MAX_CAPTURED_MESSAGE_LENGTH = 300;
const MAX_NORMALIZED_INPUT_LENGTH = 2000;
const MAX_NAME_LENGTH = 80;
export const MAX_CODE_LENGTH = 40;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SVELTE_ERROR_LINK = /^https:\/\/svelte\.dev\/e\/([a-z_]{1,60})$/;
const URL_OR_APP_PATH = /\bhttps?:\/\/\S+|\/org\/\S+/gi;
const PERSON_NAME = /\b[A-Z][a-z'-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'-]+)+\b|\b[A-Z]{2,},?\s+[A-Z]{2,}\b/g;
const QUOTED = /"[^"]*"|'[^']*'|`[^`]*`/g;
const UNCLOSED_QUOTE = /["'`]/;
const KEY_VALUE_PAIR = /\([^()]*\)\s*=\s*\([^()]*\)/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const TOKEN_RUN = /[A-Za-z0-9._~+/=-]{20,}/g;
const WORD = /^[A-Z]?[a-z-]+$/;
const IDENTIFIER = /^(?:[A-Z][A-Z0-9]*(?:_[A-Z][A-Z0-9]*)+|[a-z][a-z0-9]*(?:[._][a-z][a-z0-9]*)+)$/;
const DIGIT_RUN = /\d+/g;
const NAME_SHAPE = /^[A-Za-z_$][A-Za-z0-9_$.]*$/;
export const CODE_SHAPE = /^[A-Za-z0-9_.:-]+$/;

function readField(source: unknown, key: 'name' | 'message' | 'code'): unknown {
	if (source === null || typeof source !== 'object') return undefined;
	return (source as Record<string, unknown>)[key];
}

function cutAt(text: string, marker: RegExp): string {
	const match = marker.exec(text);
	return match ? text.slice(0, match.index) : text;
}

function maskOpaqueRun(run: string): string {
	const shape = run.replace(/\.+$/, '');
	if (WORD.test(shape) || IDENTIFIER.test(shape)) return run;
	const ids = run.replace(UUID, '[id]');
	return /[A-Za-z0-9]/.test(ids.replaceAll('[id]', '')) ? '[token]' : ids;
}

export function normalizeFailureMessage(raw: string): string {
	const svelteCode = SVELTE_ERROR_LINK.exec(raw)?.[1];
	if (svelteCode) return `Svelte error ${svelteCode}`;
	const withoutValues = cutAt(cutAt(raw.slice(0, MAX_NORMALIZED_INPUT_LENGTH), /Failing row contains/i), /\bDETAIL\b/);
	const quotesMasked = withoutValues.replace(URL_OR_APP_PATH, '[url]').replace(EMAIL, '[email]').replace(QUOTED, '?');
	const closed = raw.length > MAX_NORMALIZED_INPUT_LENGTH ? cutAt(quotesMasked, UNCLOSED_QUOTE) : quotesMasked;
	return closed
		.replace(KEY_VALUE_PAIR, '?')
		.replace(TOKEN_RUN, maskOpaqueRun)
		.replace(PERSON_NAME, '[name]')
		.replace(DIGIT_RUN, '[n]')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, MAX_CAPTURED_MESSAGE_LENGTH);
}

export function sanitizeFailureForCapture(failure: unknown): CapturedFailure {
	const rawName = readField(failure, 'name');
	const name = typeof rawName === 'string' && NAME_SHAPE.test(rawName) ? rawName.slice(0, MAX_NAME_LENGTH) : 'Error';

	const rawMessage = readField(failure, 'message');
	const message = normalizeFailureMessage(typeof rawMessage === 'string' ? rawMessage : '');

	const rawCode = readField(failure, 'code');
	const codeText = typeof rawCode === 'number' ? String(rawCode) : rawCode;
	const code =
		typeof codeText === 'string' && CODE_SHAPE.test(codeText) && codeText.length <= MAX_CODE_LENGTH ? codeText : null;

	return { name, code, message };
}

export const ERROR_KINDS = ['server_response', 'server_exception', 'render', 'transport', 'unconfirmed_write'] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

export const CLIENT_REPORT_KINDS = ['render', 'transport', 'unconfirmed_write', 'server_exception'] as const;
export type ClientReportKind = (typeof CLIENT_REPORT_KINDS)[number];

export type FailureSource =
	| { source: 'server'; status: number; unknownException: boolean }
	| { source: 'client-navigation'; caught: 'app' | 'framework' | 'unknown'; status: number }
	| { source: 'fetch-rejection'; method: string }
	| { source: 'window-error' };

export function classifyFailure(input: FailureSource): ErrorKind | null {
	switch (input.source) {
		case 'server':
			if (input.status >= 400 && input.status <= 499) return null;
			if (input.unknownException) return 'server_exception';
			return input.status >= 500 ? 'server_response' : null;
		case 'client-navigation':
			if (input.caught === 'framework' || (input.status >= 400 && input.status <= 499)) return null;
			return input.caught === 'unknown' ? 'render' : input.status >= 500 ? 'server_exception' : null;
		case 'fetch-rejection':
			return input.method === 'GET' || input.method === 'HEAD' ? 'transport' : 'unconfirmed_write';
		case 'window-error':
			return 'render';
	}
}
