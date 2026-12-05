import { describe, it, expect } from 'vitest';
import { sanitizeString, validateEmail, validateUUID, validateEnum, requireString } from './validation';

describe('sanitizeString', () => {
	it('caps at maxLength', () => {
		expect(sanitizeString('abcdef', 3)).toBe('abc');
	});
});

describe('validateEmail', () => {
	it('rejects invalid emails', () => {
		expect(validateEmail('')).toBe(false);
		expect(validateEmail('not-an-email')).toBe(false);
		expect(validateEmail('@missing-local.com')).toBe(false);
		expect(validateEmail('missing-domain@')).toBe(false);
	});
});

describe('validateUUID', () => {
	it('rejects invalid UUIDs', () => {
		expect(validateUUID('not-a-uuid')).toBe(false);
		expect(validateUUID('550e8400-e29b-41d4-a716')).toBe(false);
		expect(validateUUID('')).toBe(false);
	});
});

describe('validateEnum', () => {
	const roles = ['owner', 'admin', 'member'] as const;

	it('returns null for invalid values', () => {
		expect(validateEnum('superadmin', roles)).toBeNull();
		expect(validateEnum('', roles)).toBeNull();
	});
});

describe('requireString', () => {
	it('returns null for empty string', () => {
		expect(requireString('')).toBeNull();
		expect(requireString('   ')).toBeNull();
	});
});
