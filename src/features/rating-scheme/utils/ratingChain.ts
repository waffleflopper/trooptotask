import { payGradePrecedence, resolveBuiltInRank } from '$features/personnel/contracts';
import type { PersonnelLookup } from '$features/personnel/contracts';
import { personShortName } from '$lib/domain/personName';
import type { RatingSchemeEntry } from '../rating-scheme.types';

/**
 * "X rates Y" means X fills any chain role on Y's active entry. Robert's two rules for a chain:
 * no loop (A rates B, B rates A, or any longer ring), and every chain role holds at least the rated
 * person's grade. Equal grade is fine. Self-rating is a separate finding (R-C1) and is not a loop here.
 */
export const CHAIN_ROLE_FIELDS = {
	rater: 'raterPersonId',
	intermediateRater: 'intermediateRaterPersonId',
	seniorRater: 'seniorRaterPersonId',
	reviewer: 'reviewerPersonId'
} as const;

export type ChainRole = keyof typeof CHAIN_ROLE_FIELDS;

export const CHAIN_ROLES = Object.keys(CHAIN_ROLE_FIELDS) as ChainRole[];

export type RatingChain = Pick<RatingSchemeEntry, 'ratedPersonId' | (typeof CHAIN_ROLE_FIELDS)[ChainRole]>;

export type ChainProblem =
	| { kind: 'loop'; people: string[] } // each person rates the next, and the last rates the first
	| { kind: 'lower-rank'; raterId: string; ratedId: string };

type NamedPerson = Parameters<typeof personShortName>[0];

/** Archived and completed evaluations are history, so the chain rules ignore them. */
export function isOpenEvaluation(entry: Pick<RatingSchemeEntry, 'archivedAt' | 'workflowStatus'>): boolean {
	return entry.archivedAt === null && entry.workflowStatus !== 'completed';
}

/** The people in `roles` on the chain, other than the rated person, each once. */
function ratersIn(chain: RatingChain, roles: readonly ChainRole[]): string[] {
	const ids = roles.map((role) => chain[CHAIN_ROLE_FIELDS[role]]);
	return [...new Set(ids)].filter((id): id is string => !!id && id !== chain.ratedPersonId);
}

function pathBetween(rates: Map<string, Set<string>>, from: string, to: string): string[] | null {
	const cameFrom = new Map<string, string | null>([[from, null]]);
	const queue = [from];
	for (const person of queue) {
		if (person === to) {
			const path = [person];
			for (let back = cameFrom.get(person); back; back = cameFrom.get(back)) path.unshift(back);
			return path;
		}
		for (const next of rates.get(person) ?? []) {
			if (cameFrom.has(next)) continue;
			cameFrom.set(next, person);
			queue.push(next);
		}
	}
	return null;
}

/** A loop through a person in `roles` on `chain`, using `others` (the other active entries) for the rest. */
function findRatingLoop(
	chain: RatingChain,
	others: readonly RatingChain[],
	roles: readonly ChainRole[]
): string[] | null {
	const rates = new Map<string, Set<string>>();
	for (const entry of [chain, ...others]) {
		for (const rater of ratersIn(entry, CHAIN_ROLES)) {
			rates.set(rater, (rates.get(rater) ?? new Set()).add(entry.ratedPersonId));
		}
	}
	for (const rater of ratersIn(chain, roles)) {
		const path = pathBetween(rates, chain.ratedPersonId, rater);
		if (path) return [rater, ...path.slice(0, -1)];
	}
	return null;
}

/** Lower number is a higher grade. Null when the rank has no grade to compare. */
function gradeOf(rank: string | undefined): number | null {
	const entry = rank === undefined ? undefined : resolveBuiltInRank(rank);
	return entry && entry.payGrade !== 'ungraded' ? payGradePrecedence(entry.payGrade) : null;
}

/** Problems on `chain` that involve a person in `roles`. `others` are the other active entries. */
export function findChainProblems(
	chain: RatingChain,
	others: readonly RatingChain[],
	roles: readonly ChainRole[],
	rankOf: (personId: string) => string | undefined
): ChainProblem[] {
	const loop = findRatingLoop(chain, others, roles);
	const ratedGrade = gradeOf(rankOf(chain.ratedPersonId));
	const lowerRanked = ratersIn(chain, roles).filter((raterId) => {
		const raterGrade = gradeOf(rankOf(raterId));
		return ratedGrade !== null && raterGrade !== null && raterGrade > ratedGrade;
	});
	return [
		...(loop ? [{ kind: 'loop' as const, people: loop }] : []),
		...lowerRanked.map((raterId) => ({ kind: 'lower-rank' as const, raterId, ratedId: chain.ratedPersonId }))
	];
}

export function describeChainProblem(
	problem: ChainProblem,
	personFor: (personId: string) => NamedPerson | undefined,
	refusal = false
): string {
	const name = (id: string) => {
		const person = personFor(id);
		return person ? personShortName(person) : 'Someone';
	};
	if (problem.kind === 'lower-rank') {
		return `${name(problem.raterId)} cannot rate ${name(problem.ratedId)}, who outranks them.`;
	}
	const links = problem.people.map(
		(id, index) => `${name(id)} rates ${name(problem.people[(index + 1) % problem.people.length])}`
	);
	const list = links.length > 1 ? `${links.slice(0, -1).join(', ')} and ${links.at(-1)}` : links[0];
	return `${refusal ? 'This makes a rating loop' : 'Rating loop'}: ${list}.`;
}

/** A plain warning for every active entry that breaks a rule, keyed by entry id. */
export function ratingChainWarnings(
	entries: readonly RatingSchemeEntry[],
	personnel: readonly PersonnelLookup[]
): Map<string, string[]> {
	const people = new Map(personnel.map((person) => [person.id, person]));
	const active = entries.filter(isOpenEvaluation);
	const warnings = new Map<string, string[]>();
	for (const entry of active) {
		const problems = findChainProblems(entry, active, CHAIN_ROLES, (id) => people.get(id)?.rank);
		if (problems.length)
			warnings.set(
				entry.id,
				problems.map((problem) => describeChainProblem(problem, (id) => people.get(id)))
			);
	}
	return warnings;
}
