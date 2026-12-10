import { describe, expect, it } from 'vitest';
import { requestSubject } from './requestSubject';

describe('requestSubject', () => {
	it('leaves a plain personnel name alone', () => {
		expect(requestSubject('personnel', 'SPC Doe, Jane')).toBe('SPC Doe, Jane');
	});

	it('strips the legacy archive prefix from a personnel request, once', () => {
		expect(requestSubject('personnel', 'Archive SPC Doe, Jane')).toBe('SPC Doe, Jane');
		expect(requestSubject('personnel', 'Archive Archive Doe')).toBe('Archive Doe');
	});

	it('leaves other request types alone', () => {
		expect(requestSubject('training_type', 'Archive range qualification')).toBe('Archive range qualification');
	});
});
