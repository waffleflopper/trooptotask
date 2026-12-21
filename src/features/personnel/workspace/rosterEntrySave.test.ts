import { describe, expect, it, vi } from 'vitest';
import { saveRosterEntry, saveRosterEntryBatch } from './rosterEntrySave';

const target = { orgId: 'org-1', personId: 'person-9' };

function fetchReturning(response: Response | Error) {
	return vi.fn<typeof fetch>(async () => {
		if (response instanceof Error) throw response;
		return response;
	});
}

describe('saveRosterEntry', () => {
	it('posts a follow-up with a trimmed title and its due date to the Person’s follow-ups', async () => {
		const fetchFn = fetchReturning(new Response('{}', { status: 201 }));

		await saveRosterEntry(fetchFn, target, {
			kind: 'follow-up',
			title: '  Get CPR/BLS recert  ',
			notes: ' on the Nov class roster ',
			dueDate: '2026-10-09'
		});

		const [url, init] = fetchFn.mock.calls[0];
		expect(url).toBe('/org/org-1/api/personnel/person-9/follow-ups');
		expect(init?.method).toBe('POST');
		expect(JSON.parse(init?.body as string)).toEqual({
			title: 'Get CPR/BLS recert',
			notes: 'on the Nov class roster',
			dueDate: '2026-10-09'
		});
	});
});

describe('saveRosterEntryBatch', () => {
	const ids = ['person-1', 'person-2', 'person-3'];

	it('posts one follow-up for every Person and returns who got it and who was skipped', async () => {
		const fetchFn = fetchReturning(
			Response.json({ writtenIds: ['person-1', 'person-3'], unavailableIds: ['person-2'] }, { status: 201 })
		);

		const result = await saveRosterEntryBatch(fetchFn, 'org-1', ids, {
			kind: 'follow-up',
			title: 'Turn in CIF hand receipt',
			notes: '',
			dueDate: '2026-10-30'
		});

		const [url, init] = fetchFn.mock.calls[0];
		expect(url).toBe('/org/org-1/api/personnel/follow-ups/batch');
		expect(JSON.parse(init?.body as string)).toEqual({
			personnelIds: ids,
			title: 'Turn in CIF hand receipt',
			notes: '',
			dueDate: '2026-10-30'
		});
		expect(result).toEqual({ writtenIds: ['person-1', 'person-3'], unavailableIds: ['person-2'] });
	});

	it('says the entries may have been saved when the answer names People it was not asked about', async () => {
		const fetchFn = fetchReturning(Response.json({ writtenIds: ['someone-else'], unavailableIds: [] }));

		await expect(saveRosterEntryBatch(fetchFn, 'org-1', ids, { kind: 'note', text: 'Hi' })).rejects.toThrow(
			'The entries may have been saved. Check a Log before trying again.'
		);
	});

	describe('with more People than one request takes', () => {
		const people = Array.from({ length: 504 }, (_, index) => `person-${index}`);
		const entry = { kind: 'note', text: 'Safety brief signed' } as const;
		const echo = (init?: RequestInit) => {
			const { personnelIds } = JSON.parse(init?.body as string) as { personnelIds: string[] };
			return Response.json({ writtenIds: personnelIds, unavailableIds: [] }, { status: 201 });
		};

		it('writes a note for 504 People in requests of at most 100', async () => {
			const fetchFn = vi.fn<typeof fetch>(async (_url, init) => echo(init));

			const result = await saveRosterEntryBatch(fetchFn, 'org-1', people, entry);

			expect(fetchFn.mock.calls.map(([, init]) => JSON.parse(init?.body as string).personnelIds.length)).toEqual([
				100, 100, 100, 100, 100, 4
			]);
			expect(result.writtenIds).toEqual(people);
			expect(result.interrupted).toBeUndefined();
		});

		it('says who got nothing when a later request fails, so a retry does not write the note twice', async () => {
			let calls = 0;
			const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
				calls++;
				return calls === 1 ? echo(init) : Response.json({ message: 'Try later' }, { status: 503 });
			});

			const result = await saveRosterEntryBatch(fetchFn, 'org-1', people, entry);

			expect(result.writtenIds).toHaveLength(100);
			expect(result.interrupted?.notDoneIds).toEqual(people.slice(100));
		});
	});
});
