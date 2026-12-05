import { describe, expect, it } from 'vitest';
import type { SettingsRankCatalogRow } from './settingsSectionTypes';
import { groupRanks, RANK_LANE_ORDER } from './ranksCatalog';

function summary(active: { personnel: number; trainingApplicability: number }, historical: number, canDelete = false) {
	return {
		code: 'A',
		activeReferences: { ...active, total: active.personnel + active.trainingApplicability },
		historicalReferences: { signInRosterFilters: historical, signInRosterSnapshots: 0, total: historical },
		canDelete
	};
}

function rank(code: string, overrides: Partial<SettingsRankCatalogRow> = {}): SettingsRankCatalogRow {
	return {
		code,
		label: `${code} label`,
		service: 'custom',
		serviceLabel: 'Custom',
		category: 'custom',
		categoryLabel: 'Custom',
		payGrade: 'E-5',
		payGradeLabel: 'E-5',
		state: 'active',
		source: 'custom',
		sortOrder: 500,
		referenceSummary: summary({ personnel: 0, trainingApplicability: 0 }, 0, true),
		warnings: [],
		commands: { canEdit: true, canDelete: true, deleteDisabledReason: null },
		...overrides
	};
}

describe('RANK_LANE_ORDER', () => {
	it('orders In use from unused to most held', () => {
		const ranks = [
			rank('PEOPLE-3', { referenceSummary: summary({ personnel: 3, trainingApplicability: 0 }, 0) }),
			rank('HISTORY', { referenceSummary: summary({ personnel: 0, trainingApplicability: 0 }, 9) }),
			rank('PEOPLE-1', { referenceSummary: summary({ personnel: 1, trainingApplicability: 0 }, 0) }),
			rank('UNUSED'),
			rank('TRAINING', { referenceSummary: summary({ personnel: 0, trainingApplicability: 2 }, 0) })
		];

		expect(ranks.sort(RANK_LANE_ORDER.inUse).map((entry) => entry.code)).toEqual([
			'UNUSED',
			'HISTORY',
			'TRAINING',
			'PEOPLE-1',
			'PEOPLE-3'
		]);
	});
});

describe('groupRanks', () => {
	const services = [{ value: 'army' as const }, { value: 'civilian' as const }, { value: 'custom' as const }];

	it('splits each branch into categories in pay grade order and keeps custom ranks apart', () => {
		const board = groupRanks(
			[
				rank('SGT', { service: 'army', category: 'enlisted', categoryLabel: 'Enlisted', payGrade: 'E-5' }),
				rank('DET-SGT', { payGrade: 'E-6' }),
				rank('CIV', { service: 'civilian', category: 'civilian', payGrade: 'ungraded' }),
				rank('CPT', { service: 'army', category: 'officer', categoryLabel: 'Officer', payGrade: 'O-3' }),
				rank('SFC', { service: 'army', category: 'enlisted', categoryLabel: 'Enlisted', payGrade: 'E-7' })
			],
			services
		);

		expect(
			board.branches.map((branch) => [
				branch.service,
				branch.categories.map((group) => [group.label, group.ranks.map((entry) => entry.code)])
			])
		).toEqual([
			[
				'army',
				[
					['Officer', ['CPT']],
					['Enlisted', ['SFC', 'SGT']]
				]
			],
			['civilian', [['Custom', ['CIV']]]]
		]);
		expect(board.custom.map((entry) => entry.code)).toEqual(['DET-SGT']);
	});
});
