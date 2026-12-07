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
