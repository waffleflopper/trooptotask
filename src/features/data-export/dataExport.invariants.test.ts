import { describe, expect, it } from 'vitest';
import { FEATURE_KEYS, featureExportNote, type FeatureKey } from '$lib/access/featureSwitches';
import { disabledExportAreaKeys } from '$features/data-export/exportAreas';
import { loadOrganizationExportPayload } from '$features/data-export/organizationExport.server';
import { buildOrganizationDataExportWorkbook } from '$features/data-export/organizationExportWorkbook.server';
import {
	ORGANIZATION_DATA_EXPORT_AREA_KEYS,
	ORGANIZATION_DATA_EXPORT_SECTIONS
} from '$features/data-export/organizationDataExportManifest.server';

const ORG_ID = '11111111-1111-4111-8111-111111111111';

const featureSubsets: FeatureKey[][] = Array.from({ length: 2 ** FEATURE_KEYS.length }, (_, mask) =>
	FEATURE_KEYS.filter((_, bit) => mask & (2 ** bit))
);

function sectionReads(rowsPerSection: (key: string) => number) {
	return Object.fromEntries(
		ORGANIZATION_DATA_EXPORT_SECTIONS.map((section) => [
			section.key,
			async () => Array.from({ length: rowsPerSection(section.key) }, (_, index) => ({ id: `${section.key}-${index}` }))
		])
	) as unknown as Parameters<typeof loadOrganizationExportPayload>[1];
}

describe('data export invariants', () => {
	it('PROVEN by exhaustion over all 64 feature-switch combinations: the export holds exactly the enabled areas, each section once, with true row counts', async () => {
		const rowsFor = (key: string) => key.length % 3;
		for (const disabledFeatures of featureSubsets) {
			const omitted = disabledExportAreaKeys(disabledFeatures);
			const payload = await loadOrganizationExportPayload(ORG_ID, { ...sectionReads(rowsFor), disabledFeatures });
			const expected = ORGANIZATION_DATA_EXPORT_SECTIONS.filter((section) => !omitted.has(section.areaKey));
			expect(Object.keys(payload.sections)).toEqual(expected.map((section) => section.key));
			expect(payload.sectionInventory.map((row) => [row.key, row.rowCount])).toEqual(
				expected.map((section) => [section.key, rowsFor(section.key)])
			);
			expect(payload.organizationId).toBe(ORG_ID);
			expect(payload.notes).toEqual(disabledFeatures.map(featureExportNote));
		}
	});

	it('PROVEN by exhaustion over all 64 feature-switch combinations: the export workbook builds, with one sheet per section and names Excel accepts', async () => {
		for (const disabledFeatures of featureSubsets) {
			const payload = await loadOrganizationExportPayload(ORG_ID, { ...sectionReads(() => 1), disabledFeatures });
			const { workbook } = await buildOrganizationDataExportWorkbook({ payload });
			const names = workbook.worksheets.map((sheet) => sheet.name);
			expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
			expect(names.every((name) => name.length <= 31 && !/[\\/*?:[\]]/.test(name))).toBe(true);
			expect(names.filter((name) => name.startsWith('Raw - '))).toHaveLength(Object.keys(payload.sections).length);
		}
	});

	it('PROVEN by exhaustion: a turned-off feature removes a real export area, or the export holds none of its records', () => {
		for (const key of FEATURE_KEYS) {
			const [area] = disabledExportAreaKeys([key]);
			if ((ORGANIZATION_DATA_EXPORT_AREA_KEYS as readonly string[]).includes(area)) continue;
			expect(key).toBe('lossesAndAwards');
			expect(ORGANIZATION_DATA_EXPORT_SECTIONS.filter((section) => /award|loss/i.test(section.table))).toEqual([]);
		}
	});
});
