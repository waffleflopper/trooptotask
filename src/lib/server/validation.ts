import { isUuid } from '$lib/utils/inputSchemas';

const EMAIL_REGEX =
	/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

const HIGH_SURROGATE = /[\ud800-\udbff]$/;

/** Trims, collapses whitespace and cuts to `maxLength` UTF-16 units, never inside a surrogate pair and never ending in a space. */
export function sanitizeString(input: string | null | undefined, maxLength: number = 255): string {
	if (!input) return '';
	const collapsed = input.trim().replace(/\s+/g, ' ');
	const cut = collapsed.length > maxLength ? collapsed.slice(0, maxLength).replace(HIGH_SURROGATE, '') : collapsed;
	return cut.trimEnd();
}

export function validateEmail(email: string): boolean {
	if (!email || email.length > 254) return false;
	return EMAIL_REGEX.test(email);
}

export function validateUUID(id: string | null | undefined): boolean {
	return isUuid(id);
}

export function validateEnum<T extends string>(value: string | null | undefined, allowed: readonly T[]): T | null {
	if (!value) return null;
	return allowed.includes(value as T) ? (value as T) : null;
}

export function requireString(input: string | null | undefined, maxLength: number = 255): string | null {
	const sanitized = sanitizeString(input, maxLength);
	return sanitized.length > 0 ? sanitized : null;
}
