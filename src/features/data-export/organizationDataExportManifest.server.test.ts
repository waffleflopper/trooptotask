import { describe, expect, it } from 'vitest';
import {
	assertOrganizationDataExportManifestIsSafe,
	ORGANIZATION_DATA_EXPORT_SECTIONS
} from './organizationDataExportManifest.server';

describe('Organization Data Export manifest', () => {
	it('keeps section keys safe and unique', () => {
		expect(() => assertOrganizationDataExportManifestIsSafe()).not.toThrow();
		const keys = ORGANIZATION_DATA_EXPORT_SECTIONS.map((section) => section.key);

		expect(new Set(keys).size).toBe(keys.length);
	});
});
