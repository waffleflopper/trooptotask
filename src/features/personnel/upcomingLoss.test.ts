import { describe, it, expect } from 'vitest';
import { evaluateUpcomingLosses } from './upcomingLoss';
import type { Personnel } from '$features/personnel/personnel.types';

function makePerson(overrides: Partial<Personnel> = {}): Personnel {
	return {
		id: 'p1',
		rank: 'SGT',
		lastName: 'Smith',
		firstName: 'John',
		mos: '11B',
		clinicRole: '',
		ets: null,
		deros: null,
		groupId: null,
		groupName: '',
		archivedAt: null,
		...overrides
	};
}

function addDays(base: string, days: number): string {
	const d = new Date(base + 'T00:00:00');
	d.setDate(d.getDate() + days);
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

const TODAY = '2026-04-14';
const WINDOW = 180;

describe('evaluateUpcomingLosses', () => {
	it('omits personnel with no ETS or DEROS dates', () => {
		const person = makePerson({ ets: null, deros: null });
		const result = evaluateUpcomingLosses([person], WINDOW, TODAY);
		expect(result).toHaveLength(0);
	});

	it('includes a person whose ETS falls within the warning window', () => {
		const etsDate = addDays(TODAY, 90);
		const person = makePerson({ id: 'p1', ets: etsDate });
		const result = evaluateUpcomingLosses([person], WINDOW, TODAY);

		expect(result).toHaveLength(1);
		expect(result[0].triggerType).toBe('ETS');
		expect(result[0].targetDate).toBe(etsDate);
	});

	it('excludes a person whose ETS falls beyond the warning window', () => {
		const person = makePerson({ ets: addDays(TODAY, WINDOW + 1) });
		const result = evaluateUpcomingLosses([person], WINDOW, TODAY);
		expect(result).toHaveLength(0);
	});

	it('excludes a person whose ETS is in the past', () => {
		const person = makePerson({ ets: addDays(TODAY, -1) });
		const result = evaluateUpcomingLosses([person], WINDOW, TODAY);
		expect(result).toHaveLength(0);
	});

	it('includes ETS exactly on the last day of the window (boundary inclusive)', () => {
		const person = makePerson({ ets: addDays(TODAY, WINDOW) });
		const result = evaluateUpcomingLosses([person], WINDOW, TODAY);
		expect(result).toHaveLength(1);
	});

	it('includes a person whose DEROS falls within the warning window', () => {
		const derosDate = addDays(TODAY, 60);
		const person = makePerson({ id: 'p2', deros: derosDate });
		const result = evaluateUpcomingLosses([person], WINDOW, TODAY);

		expect(result).toHaveLength(1);
		expect(result[0].triggerType).toBe('PCS / DEROS');
		expect(result[0].targetDate).toBe(derosDate);
	});

	it('shows only the nearer date when both ETS and DEROS are in-window', () => {
		const person = makePerson({
			id: 'p3',
			ets: addDays(TODAY, 60),
			deros: addDays(TODAY, 30)
		});
		const result = evaluateUpcomingLosses([person], WINDOW, TODAY);

		expect(result).toHaveLength(1);
		expect(result[0].triggerType).toBe('PCS / DEROS');
		expect(result[0].daysRemaining).toBe(30);
	});

	it('returns the soonest-departing person at index 0', () => {
		const people = [
			makePerson({ id: 'p1', ets: addDays(TODAY, 120) }),
			makePerson({ id: 'p2', deros: addDays(TODAY, 10) })
		];
		const result = evaluateUpcomingLosses(people, WINDOW, TODAY);
		expect(result[0].personId).toBe('p2');
	});

	it('counts whole days across a daylight-saving change', () => {
		const person = makePerson({ ets: '2026-11-09' });
		const [entry] = evaluateUpcomingLosses([person], WINDOW, '2026-10-26');
		expect(entry.daysRemaining).toBe(14);
	});
});
