import { afterEach, describe, expect, it } from 'vitest';
import { clearErrorReferences, recordErrorReference, takeFreshErrorReference } from './errorReportLedger';

afterEach(() => clearErrorReferences());

describe('error report ledger', () => {
	it('never offers a failure from another organization, and keeps it for its own', () => {
		recordErrorReference('ref-1', 'alpha', 1000);

		expect(takeFreshErrorReference('bravo', 1100)).toBeNull();
		expect(takeFreshErrorReference(null, 1100)).toBeNull();
		expect(takeFreshErrorReference('alpha', 1200)).toBe('ref-1');
	});
});
