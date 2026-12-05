import { describe, expect, it } from 'vitest';
import { OVERVIEW_CHECKS, readOverviewChecks, summarizeOverview, type OverviewSources } from './settingsOverview';

describe('summarizeOverview', () => {
	it('is all set only when every check settled at zero', () => {
		expect(summarizeOverview([{ count: 0 }, { count: 0 }])).toEqual({ kind: 'allSet' });
	});

	it('says it is incomplete rather than all set when a check failed and nothing else is outstanding', () => {
		expect(summarizeOverview([{ count: 0 }, 'failed'])).toEqual({ kind: 'incomplete' });
	});
});

describe('overview checks', () => {
	const sources: OverviewSources = {
		pendingApprovals: Promise.resolve(4),
		invitationsToFollowUp: Promise.resolve({ deliveryFailed: 2, expiringSoon: 3 }),
		membersCoveringNoGroups: Promise.resolve(1),
		ungroupedPeople: Promise.resolve(6),
		featuresNotSetUp: Promise.resolve(['evaluations'])
	};

	it('reads each check into a count, in the order the Overview lists them', async () => {
		const read = await Promise.all(
			OVERVIEW_CHECKS.map(async (check) => [check.key, (await check.read(sources)).count])
		);

		expect(read).toEqual([
			['approvals', 4],
			['invitations', 5],
			['memberScopes', 1],
			['ungrouped', 6],
			['features', 1]
		]);
	});

	it('leaves no unhandled rejection when a source fails, as server rendering attaches no handler', async () => {
		const unhandled: unknown[] = [];
		const record = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', record);
		try {
			const failure = new Error('Invitations unavailable');
			const reads = readOverviewChecks({ ...sources, invitationsToFollowUp: Promise.reject(failure) });
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(unhandled).toEqual([]);
			await expect(reads[1]).rejects.toBe(failure);
			expect((await reads[0]).count).toBe(4);
		} finally {
			process.off('unhandledRejection', record);
		}
	});
});
