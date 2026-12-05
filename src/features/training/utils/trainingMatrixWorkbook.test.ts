import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { Personnel } from '$features/personnel/contracts';
import type { PersonnelTraining, TrainingType } from '../training.types';
import { writeWorkbookBuffer } from '$lib/utils/workbook';
import { buildTrainingMatrixWorkbook, type TrainingMatrixWorkbookInput } from './trainingMatrixWorkbook';

const EXPORT_DATE = '2026-06-15';

function person(id: string, lastName: string, firstName: string, clinicRole = 'NCO'): Personnel {
	return { id, lastName, firstName, clinicRole, rank: 'SPC', mos: '68W', groupId: 'alpha', groupName: 'Alpha' };
}

function type(id: string, name: string, sortOrder: number, overrides: Partial<TrainingType> = {}): TrainingType {
	return {
		archivedAt: null,
		id,
		name,
		sortOrder,
		description: null,
		expirationMonths: 12,
		warningDaysYellow: 60,
		warningDaysOrange: 30,
		appliesToRoles: [],
		appliesToMos: [],
		appliesToRanks: [],
		excludedRoles: [],
		excludedMos: [],
		excludedRanks: [],
		color: '#22c55e',
		expirationDateOnly: false,
		canBeExempted: false,
		exemptPersonnelIds: [],
		isOptional: false,
		...overrides
	};
}

function record(
	personnelId: string,
	trainingTypeId: string,
	completionDate: string | null,
	expirationDate: string | null
): PersonnelTraining {
	return {
		id: `${personnelId}:${trainingTypeId}`,
		personnelId,
		trainingTypeId,
		completionDate,
		expirationDate,
		notes: null,
		certificateUrl: null
	};
}

function yearBefore(expires: string): string {
	return `${Number(expires.slice(0, 4)) - 1}${expires.slice(4)}`;
}

function addDays(date: string, days: number): string {
	const next = new Date(`${date}T00:00:00Z`);
	next.setUTCDate(next.getUTCDate() + days);
	return next.toISOString().slice(0, 10);
}

async function exportSheet(
	input: Omit<TrainingMatrixWorkbookInput, 'exportDate' | 'groups'>
): Promise<ExcelJS.Worksheet> {
	const workbook = await buildTrainingMatrixWorkbook({
		...input,
		exportDate: EXPORT_DATE,
		groups: [{ id: 'alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 }]
	});
	const parsed = new ExcelJS.Workbook();
	await parsed.xlsx.load(
		Buffer.from(await writeWorkbookBuffer(workbook)) as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]
	);
	return parsed.getWorksheet('Training Matrix')!;
}

function cellColors(sheet: ExcelJS.Worksheet, address: string): { fill: unknown; font: unknown } {
	const cell = sheet.getCell(address);
	return { fill: (cell.fill as ExcelJS.FillPattern).fgColor?.argb, font: cell.font?.color?.argb };
}

async function expiryColors(daysFromExport: number[], typeOverrides: Partial<TrainingType> = {}): Promise<unknown[]> {
	const people = daysFromExport.map((_, index) => person(`p${index}`, `Person${String(index).padStart(2, '0')}`, 'A'));
	const sheet = await exportSheet({
		personnel: people,
		trainingTypes: [type('annual', 'Annual', 0, typeOverrides)],
		trainings: daysFromExport.map((days, index) =>
			record(`p${index}`, 'annual', yearBefore(addDays(EXPORT_DATE, days)), null)
		)
	});
	return daysFromExport.map((_, index) => cellColors(sheet, `D${index + 3}`).fill);
}

describe('Training matrix workbook', () => {
	it('exports one alphabetical row per person with all globally ordered types and literal recorded dates or completion states', async () => {
		const sheet = await exportSheet({
			personnel: [
				person('baker', 'Baker', 'Blair'),
				person('zoe', 'Able', 'Zoe', 'Medic'),
				person('avery', 'Able', 'Avery')
			],
			trainingTypes: [
				type('exempted', 'Exemptible', 7, { canBeExempted: true, exemptPersonnelIds: ['avery'] }),
				type('optional', 'Optional', 6, { isOptional: true }),
				type('incomplete', 'Incomplete', 5),
				type('expiry', 'Clearance', 4, { expirationDateOnly: true, expirationMonths: null, isOptional: true }),
				type('orientation', 'Orientation', 3, { expirationMonths: null, isOptional: true }),
				type('annual', 'Annual', 2),
				type('targeted', 'Targeted', 1, { excludedRoles: ['NCO'] }),
				type('formula', '=HYPERLINK("https://example.test","Course")', 0)
			],
			trainings: [
				record('avery', 'annual', '2020-01-15', '2021-01-15'),
				record('baker', 'annual', '2026-01-20', '2027-01-20'),
				record('avery', 'targeted', '2026-02-01', '2027-02-01'),
				record('avery', 'exempted', '2026-03-01', '2027-03-01'),
				record('avery', 'orientation', null, null),
				record('baker', 'orientation', '2024-06-10', null),
				record('avery', 'expiry', null, '2027-04-10'),
				record('baker', 'expiry', '2024-01-01', '2027-05-10'),
				record('avery', 'incomplete', null, '2027-07-01'),
				record('baker', 'optional', null, null),
				record('foreign', 'annual', '2026-09-01', '2027-09-01')
			]
		});
		const rows: unknown[][] = [];
		sheet.eachRow((row, rowNumber) => {
			if (rowNumber > 1) rows.push((row.values as unknown[]).slice(1));
		});
		expect(rows).toEqual([
			[
				'Name',
				'Rank',
				'Group',
				'=HYPERLINK("https://example.test","Course")',
				'Targeted',
				'Annual',
				'Orientation (completion only)',
				'Clearance (expiration only)',
				'Incomplete',
				'Optional',
				'Exemptible'
			],
			[
				'Able, Avery',
				'SPC',
				'Alpha',
				'missing',
				'2026-02-01',
				'2020-01-15',
				'completed (no date)',
				'2027-04-10',
				'missing',
				'not required',
				'exempt'
			],
			[
				'Able, Zoe',
				'SPC',
				'Alpha',
				'missing',
				'missing',
				'missing',
				'not required',
				'not required',
				'missing',
				'not required',
				'missing'
			],
			[
				'Baker, Blair',
				'SPC',
				'Alpha',
				'missing',
				'not required',
				'2026-01-20',
				'2024-06-10',
				'2027-05-10',
				'missing',
				'not required',
				'missing'
			]
		]);
		expect(sheet.getCell('D2').type).toBe(ExcelJS.ValueType.String);
	});

	it('keeps an empty authorized roster empty even when records exist', async () => {
		const sheet = await exportSheet({
			personnel: [],
			trainingTypes: [type('annual', 'Annual', 0)],
			trainings: [record('hidden', 'annual', '2026-01-01', '2027-01-01')]
		});
		expect(sheet.getSheetValues().slice(2)).toEqual([[undefined, 'Name', 'Rank', 'Group', 'Annual']]);
	});

	it('uses the export date for the default warning boundaries', async () => {
		expect(await expiryColors([-1, 0, 30, 31, 60, 61])).toEqual([
			'FFFEE2E2',
			'FFFFEDD5',
			'FFFFEDD5',
			'FFFEF9C3',
			'FFFEF9C3',
			'FFDCFCE7'
		]);
	});

	it('colors by the completion date and the type months, ignoring a stored expiration date', async () => {
		const sheet = await exportSheet({
			personnel: [person('avery', 'Able', 'Avery')],
			trainingTypes: [type('annual', 'Annual', 0)],
			trainings: [record('avery', 'annual', '2020-01-01', '2027-06-15')]
		});
		expect([sheet.getCell('D3').value, cellColors(sheet, 'D3').fill]).toEqual(['2020-01-01', 'FFFEE2E2']);
	});
});
