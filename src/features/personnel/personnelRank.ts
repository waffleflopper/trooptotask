import { BUILT_IN_RANK_CATALOG, compareRankCodes, type RankCatalogEntry } from './rankCatalog';

type RankedPerson = { rank: string; lastName: string; firstName: string; id: string };

function compareNames(a: RankedPerson, b: RankedPerson): number {
	return (
		a.lastName.localeCompare(b.lastName, 'en-US') ||
		a.firstName.localeCompare(b.firstName, 'en-US') ||
		a.rank.localeCompare(b.rank, 'en-US') ||
		a.id.localeCompare(b.id, 'en-US')
	);
}

/** Highest rank first, by the built-in rank catalog, so every service sorts the same way. */
export function comparePersonnelByRankThenName(a: RankedPerson, b: RankedPerson): number {
	return comparePersonnelByCatalogRankThenName(a, b);
}

export function comparePersonnelByCatalogRankThenName(
	a: RankedPerson,
	b: RankedPerson,
	catalog: readonly RankCatalogEntry[] = BUILT_IN_RANK_CATALOG
): number {
	const rankDiff = compareRankCodes(a.rank, b.rank, { catalog });
	if (rankDiff !== 0) {
		return rankDiff;
	}
	return compareNames(a, b);
}
