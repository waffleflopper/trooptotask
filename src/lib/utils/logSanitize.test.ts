import { describe, expect, it } from 'vitest';
import { sanitizeErrorForLog } from './logSanitize';

describe('sanitizeErrorForLog', () => {
	it('masks emails in Error messages while keeping the error name', () => {
		const err = new Error('Failed for jane.doe@example.com');
		err.name = 'RouteProcessingError';

		const sanitized = sanitizeErrorForLog(err);

		expect(sanitized).toContain('name=RouteProcessingError');
		expect(sanitized).toContain('[email]');
		expect(sanitized).not.toContain('jane.doe@example.com');
	});

	it('masks formatted phone numbers in Error messages', () => {
		const sanitized = sanitizeErrorForLog(new Error('Failed for phone 555-123-4567 and (907) 555-0101'));

		expect(sanitized).toContain('[number]');
		expect(sanitized).not.toContain('555-123-4567');
		expect(sanitized).not.toContain('(907) 555-0101');
	});

	it('masks formatted ID numbers in Supabase diagnostics', () => {
		const sanitized = sanitizeErrorForLog({
			message: 'duplicate key',
			details: 'Key (ssn)=(123-45-6789) already exists.'
		});

		expect(sanitized).toContain('details=Key (ssn)=[?] already exists.');
		expect(sanitized).not.toContain('123-45-6789');
	});

	it('extracts Supabase-shaped diagnostics and masks emails', () => {
		const sanitized = sanitizeErrorForLog({
			message: 'duplicate key',
			code: '23505',
			details: 'Key (email)=(jane.doe@example.com) already exists.'
		});

		expect(sanitized).toContain('message=duplicate key');
		expect(sanitized).toContain('code=23505');
		expect(sanitized).toContain('details=Key (email)=[?] already exists.');
		expect(sanitized).not.toContain('jane.doe@example.com');
	});

	it('drops the failing row a check violation repeats in its details', () => {
		const sanitized = sanitizeErrorForLog({
			message: 'new row violates check constraint "notifications_type_check"',
			code: '23514',
			details: 'Failing row contains (8a1f, null, Report reply, Jane Smith answered your report, f).',
			hint: null
		});

		expect(sanitized).toBe(
			'message=new row violates check constraint "notifications_type_check" code=23514 details=Failing row contains [?]'
		);
	});

	it('redacts the key value in an Error and keeps the rest of the sentence and every stack frame', () => {
		const err = new Error('Key (name)=(Test Group) already exists.');
		err.stack = `Error: ${err.message}\n    at save (file.ts:1:2)\n    at run (other.ts:3:4)`;

		expect(sanitizeErrorForLog(err)).toBe(
			'name=Error message=Key (name)=[?] already exists. stack=Error: Key (name)=[?] already exists.\n    at save (file.ts:1:2)\n    at run (other.ts:3:4)'
		);
	});

	it('keeps stack frames after a failing row, and masks a value whose closing parenthesis is past the fifth line', () => {
		const row = new Error('Failing row contains (1, Test Group, f).');
		row.stack = `Error: ${row.message}\n    at save (file.ts:1:2)`;
		expect(sanitizeErrorForLog(row)).toBe(
			'name=Error message=Failing row contains [?] stack=Error: Failing row contains [?]\n    at save (file.ts:1:2)'
		);

		const long = new Error('Key (name)=(Test) Group\nline two\nline three\nline four\nline five\nend) already exists.');
		long.stack = `Error: ${long.message}\n    at save (file.ts:1:2)`;
		expect(sanitizeErrorForLog(long)).toBe(
			'name=Error message=Key (name)=[?] already exists. stack=Error: Key (name)=[?] already exists.\n    at save (file.ts:1:2)'
		);
	});

	it('redacts the whole stack when it does not hold the current message', () => {
		const err = new Error('Key (name)=(Test Group) already exists.');
		err.stack = `Error: ${err.message}\n    at save (file.ts:1:2)`;
		err.message = 'save failed';

		expect(sanitizeErrorForLog(err)).toBe('name=Error message=save failed stack=Error: Key (name)=[?]');
	});

	it('redacts the whole stack when the current message is only a prefix of the stack header', () => {
		const err = new Error('Key (name)=(SECRET) already exists.');
		err.stack = `Error: ${err.message}\n    at save (file.ts:1:2)`;
		err.message = 'Key (name)';

		const sanitized = sanitizeErrorForLog(err);

		expect(sanitized).not.toContain('SECRET');
		expect(sanitized).toBe('name=Error message=Key (name) stack=Error: Key (name)=[?]');
	});

	it('ignores nested payload fields that are not allowlisted', () => {
		const sanitized = sanitizeErrorForLog({
			message: 'failed',
			record: { firstName: 'Jane', phone: '5551234567' }
		});

		expect(sanitized).toContain('message=failed');
		expect(sanitized).not.toContain('Jane');
		expect(sanitized).not.toContain('5551234567');
	});

	it('scans a 100,000-character run with no @ in linear time and still masks an address at the end of a long run', () => {
		for (const char of ['!', 'a', '.']) {
			const started = performance.now();
			sanitizeErrorForLog(new Error(char.repeat(100_000)));
			expect(performance.now() - started, char).toBeLessThan(250);
		}
		const address = `${'x'.repeat(2_000)}!jane@example.com`;
		expect(sanitizeErrorForLog(`before ${address} after`)).toBe('before [email] after');
	});
});
