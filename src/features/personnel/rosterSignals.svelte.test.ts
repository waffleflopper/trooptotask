import { describe, expect, it, vi } from 'vitest';
import type { PersonSignalCore, RosterSignalRead, SignalAccess } from './rosterSignals';
import { RosterSignals } from './rosterSignals.svelte';

vi.mock('$app/navigation', () => ({ invalidate: vi.fn() }));

const AS_OF = '2026-10-23';
const LEAVE = { id: 'leave', name: 'Leave', color: '#16a34a', textColor: '#ffffff', sortOrder: 0 };
const ACCESS: SignalAccess = {
	availability: true,
	training: false,
	criticalTasks: false,
	evaluations: false,
	followUps: false,
	counseling: false
};

function core(personnelId: string, today: 'present' | 'leave'): PersonSignalCore {
	return {
		personnelId,
		today: {
			kind: 'known',
			value: today === 'present' ? { kind: 'present' } : { kind: 'away', statusTypeId: 'leave' }
		},
		attention: { kind: 'withheld' },
		matches: {},
		openFollowUps: { kind: 'withheld' }
	};
}

function read(people: PersonSignalCore[], asOf = AS_OF, access = ACCESS): RosterSignalRead {
	return { asOf, access, statusTypes: [LEAVE], people };
}

function setup(browserDay: string | null = AS_OF) {
	const replies: PromiseWithResolvers<RosterSignalRead>[] = [];
	const readPeople = vi.fn((_orgId: string, _ids: string[]) => {
		const reply = Promise.withResolvers<RosterSignalRead>();
		replies.push(reply);
		return reply.promise;
	});
	const invalidate = vi.fn(async (_dependency: string) => {});
	const signals = new RosterSignals({ readPeople, invalidate, browserDay: () => browserDay });
	return { signals, readPeople, invalidate, replies };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const today = (signals: RosterSignals, id: string) => {
	const row = signals.row(id);
	return row.kind === 'ready' ? row.value.today : row.kind;
};

describe('RosterSignals', () => {
	it('moves the page to the new day instead of writing a refresh computed for another day', async () => {
		const { signals, replies, invalidate } = setup();
		signals.observe('org-1', AS_OF, Promise.resolve(read([core('a', 'present')])));
		await settle();

		const refreshed = signals.refresh(['a']);
		replies[0].resolve(read([core('a', 'leave')], '2026-10-24'));
		await refreshed;

		expect(invalidate).toHaveBeenCalledExactlyOnceWith('app:personnel-signals');
		expect(today(signals, 'a')).toEqual({ kind: 'known', value: { kind: 'present' } });
	});

	it('never asks the server about a person who has not been saved yet', async () => {
		const { signals, readPeople, replies } = setup();
		signals.observe('org-1', AS_OF, Promise.resolve(read([core('a', 'present')])));
		await settle();

		signals.ensure(['a', 'b', 'temp-3f6d1c52-8a8e-4a0c-9d57-0a1f1f5e2f11']);
		replies[0].resolve(read([core('b', 'present')]));
		await settle();
		await signals.refresh(['temp-3f6d1c52-8a8e-4a0c-9d57-0a1f1f5e2f11']);

		expect(readPeople).toHaveBeenCalledExactlyOnceWith('org-1', ['b']);
	});

	it('drops a lane for an Organization the page has left', async () => {
		const { signals } = setup();
		const left = Promise.withResolvers<RosterSignalRead>();
		signals.observe('org-1', AS_OF, left.promise);
		signals.observe('org-2', AS_OF, Promise.withResolvers<RosterSignalRead>().promise);
		left.resolve(read([core('a', 'present')]));
		await settle();

		expect(signals.status).toBe('pending');
		expect(signals.row('a')).toEqual({ kind: 'pending' });
	});
});
