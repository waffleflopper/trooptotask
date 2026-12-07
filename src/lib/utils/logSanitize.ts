const DOMAIN_LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?';
/** Every address `validateEmail` accepts: its local-part characters, then dotted labels with no required TLD. */
const EMAIL_PATTERN = new RegExp(`[A-Za-z0-9.!#$%&'*+/=?^_\`{|}~-]+@${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})*`, 'g');
const FORMATTED_ID_PATTERN = /(?=(\d{3}[-\s.]\d{2}[-\s.]\d{4}))/g;
const FORMATTED_PHONE_PATTERN = /(?=((?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}))/g;
const LONG_DIGIT_PATTERN = /(?<!\d)(?=(\d{7,}))/g;
const NUMBER_PATTERNS = [FORMATTED_ID_PATTERN, FORMATTED_PHONE_PATTERN, LONG_DIGIT_PATTERN];
const MAX_LOG_LENGTH = 1000;
const TRUNCATED_MARKER = '… [truncated]';
const LOG_OBJECT_KEYS = ['name', 'message', 'code', 'details', 'hint'] as const;
const FAILING_ROW = /Failing row contains\s*\([\s\S]*/i;
/** A key's values run to the last `)` that ends the sentence, because a value can hold `) ` itself. Without one, to the end. */
const KEY_VALUE = /\)=\((?:[\s\S]*\)(?=[\s.,;]|$)|[\s\S]*)/g;

export function sanitizeErrorForLog(err: unknown): string {
	const extracted = extractDiagnosticString(err);
	const masked = maskSensitiveText(extracted);

	if (masked.length <= MAX_LOG_LENGTH) {
		return masked;
	}

	return `${masked.slice(0, MAX_LOG_LENGTH - TRUNCATED_MARKER.length)}${TRUNCATED_MARKER}`;
}

function extractDiagnosticString(err: unknown): string {
	if (err instanceof Error) {
		const parts = [`name=${err.name}`, `message=${withoutRowValues(err.message)}`];

		if (err.stack) {
			parts.push(`stack=${withoutRowValues(err.stack.split('\n').slice(0, 5).join('\n'))}`);
		}

		return parts.join(' ');
	}

	if (err && typeof err === 'object') {
		const record = err as Record<string, unknown>;

		return LOG_OBJECT_KEYS.flatMap((key) => {
			const value = record[key];

			if (typeof value === 'string' || typeof value === 'number') {
				return `${key}=${withoutRowValues(String(value))}`;
			}

			return [];
		}).join(' ');
	}

	return withoutRowValues(String(err));
}

/** Postgres names a constraint's key and repeats a failing row in its detail; the names help, the values never do. */
function withoutRowValues(text: string): string {
	return text.replace(FAILING_ROW, 'Failing row contains [?]').replace(KEY_VALUE, ')=[?]');
}

function maskSensitiveText(value: string): string {
	return maskNumbers(value.replace(EMAIL_PATTERN, '[email]'));
}

function maskNumbers(value: string): string {
	const spans = NUMBER_PATTERNS.flatMap((pattern) =>
		Array.from(value.matchAll(pattern), (match) => ({ from: match.index, to: match.index + match[1].length }))
	).sort((a, b) => a.from - b.from);
	let masked = '';
	let end = 0;
	for (const { from, to } of spans) {
		if (from >= end) masked += `${value.slice(end, from)}[number]`;
		end = Math.max(end, to);
	}
	return masked + value.slice(end);
}
