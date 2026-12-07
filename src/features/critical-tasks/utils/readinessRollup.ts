export interface ReadinessFact<S extends string = string> {
	subjectKey: string;
	requirementKey: string;
	state: S;
}

export interface ReadinessTallyConfig<S extends string = string, Z extends 0 | null = 0 | null> {
	readyStates: readonly S[];
	inapplicableStates?: readonly S[];
	zeroApplicablePercent: Z;
}

export interface ReadinessTally<S extends string = string, Z extends 0 | null = 0 | null> {
	applicable: number;
	ready: number;
	percent: number | Z;
	stateCounts: ReadonlyMap<S, number>;
}

export interface ReadinessFoldOptions {
	seedKeys?: readonly string[];
}

export interface ReadinessGridOptions {
	seedRowKeys?: readonly string[];
	seedColKeys?: readonly string[];
}

interface MutableTally<S extends string> {
	applicable: number;
	ready: number;
	stateCounts: Map<S, number>;
}

function newMutableTally<S extends string>(): MutableTally<S> {
	return { applicable: 0, ready: 0, stateCounts: new Map() };
}

function accumulate<S extends string>(
	tally: MutableTally<S>,
	state: S,
	readyStates: ReadonlySet<S>,
	inapplicableStates: ReadonlySet<S>
): void {
	tally.stateCounts.set(state, (tally.stateCounts.get(state) ?? 0) + 1);
	if (inapplicableStates.has(state)) return;
	tally.applicable += 1;
	if (readyStates.has(state)) tally.ready += 1;
}

/**
 * A whole percent that never rounds up. A threshold of N% is met exactly when the percent is N or more, and
 * 100 means every applicable item is ready. Callers handle zero applicable items.
 */
export function readinessPercent(ready: number, applicable: number): number {
	return Math.floor((ready * 100) / applicable);
}

function finalize<S extends string, Z extends 0 | null>(
	tally: MutableTally<S>,
	zeroApplicablePercent: Z
): ReadinessTally<S, Z> {
	return {
		applicable: tally.applicable,
		ready: tally.ready,
		percent: tally.applicable === 0 ? zeroApplicablePercent : readinessPercent(tally.ready, tally.applicable),
		stateCounts: tally.stateCounts
	};
}

function configSets<S extends string>(
	config: ReadinessTallyConfig<S, 0 | null>
): {
	readyStates: ReadonlySet<S>;
	inapplicableStates: ReadonlySet<S>;
} {
	return {
		readyStates: new Set(config.readyStates),
		inapplicableStates: new Set(config.inapplicableStates ?? [])
	};
}

export function tallyReadiness<S extends string, Z extends 0 | null>(
	facts: readonly ReadinessFact<S>[],
	config: ReadinessTallyConfig<S, Z>
): ReadinessTally<S, Z> {
	const { readyStates, inapplicableStates } = configSets(config);
	const tally = newMutableTally<S>();
	for (const fact of facts) {
		accumulate(tally, fact.state, readyStates, inapplicableStates);
	}
	return finalize(tally, config.zeroApplicablePercent);
}

export function tallyReadinessBy<S extends string, Z extends 0 | null>(
	facts: readonly ReadinessFact<S>[],
	config: ReadinessTallyConfig<S, Z>,
	keyOf: (fact: ReadinessFact<S>) => string,
	options: ReadinessFoldOptions = {}
): ReadonlyMap<string, ReadinessTally<S, Z>> {
	const { readyStates, inapplicableStates } = configSets(config);
	const buckets = new Map<string, MutableTally<S>>();
	for (const key of options.seedKeys ?? []) {
		if (!buckets.has(key)) buckets.set(key, newMutableTally());
	}
	for (const fact of facts) {
		const key = keyOf(fact);
		let bucket = buckets.get(key);
		if (!bucket) {
			bucket = newMutableTally();
			buckets.set(key, bucket);
		}
		accumulate(bucket, fact.state, readyStates, inapplicableStates);
	}
	const result = new Map<string, ReadinessTally<S, Z>>();
	for (const [key, bucket] of buckets) {
		result.set(key, finalize(bucket, config.zeroApplicablePercent));
	}
	return result;
}

export function tallyReadinessGrid<S extends string, Z extends 0 | null>(
	facts: readonly ReadinessFact<S>[],
	config: ReadinessTallyConfig<S, Z>,
	rowKeyOf: (fact: ReadinessFact<S>) => string,
	colKeyOf: (fact: ReadinessFact<S>) => string,
	options: ReadinessGridOptions = {}
): ReadonlyMap<string, ReadonlyMap<string, ReadinessTally<S, Z>>> {
	const { readyStates, inapplicableStates } = configSets(config);

	const colKeys: string[] = [];
	const colKeySet = new Set<string>();
	const addColKey = (key: string) => {
		if (!colKeySet.has(key)) {
			colKeySet.add(key);
			colKeys.push(key);
		}
	};
	for (const key of options.seedColKeys ?? []) addColKey(key);

	const rowKeys: string[] = [];
	const rowKeySet = new Set<string>();
	const addRowKey = (key: string) => {
		if (!rowKeySet.has(key)) {
			rowKeySet.add(key);
			rowKeys.push(key);
		}
	};
	for (const key of options.seedRowKeys ?? []) addRowKey(key);

	const cells = new Map<string, Map<string, MutableTally<S>>>();
	for (const fact of facts) {
		const rowKey = rowKeyOf(fact);
		const colKey = colKeyOf(fact);
		addRowKey(rowKey);
		addColKey(colKey);
		let row = cells.get(rowKey);
		if (!row) {
			row = new Map();
			cells.set(rowKey, row);
		}
		let cell = row.get(colKey);
		if (!cell) {
			cell = newMutableTally();
			row.set(colKey, cell);
		}
		accumulate(cell, fact.state, readyStates, inapplicableStates);
	}

	const result = new Map<string, ReadonlyMap<string, ReadinessTally<S, Z>>>();
	for (const rowKey of rowKeys) {
		const sourceRow = cells.get(rowKey);
		const row = new Map<string, ReadinessTally<S, Z>>();
		for (const colKey of colKeys) {
			const cell = sourceRow?.get(colKey) ?? newMutableTally<S>();
			row.set(colKey, finalize(cell, config.zeroApplicablePercent));
		}
		result.set(rowKey, row);
	}
	return result;
}
