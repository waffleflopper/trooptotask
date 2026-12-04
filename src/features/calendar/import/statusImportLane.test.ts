import { afterEach, describe, expect, it, vi } from 'vitest';
import { lastFirstSplitter, rosterPersonReference } from '$features/personnel';
import type { Personnel } from '$features/personnel/contracts';
import { buildNotImported, ImportSession, questionKey } from '$lib/components/patterns/import-flow';
import type { AvailabilityEntry, StatusType } from '../contracts';
import { createStatusImportLane, type StatusImportColumns, type StatusImportSource } from './statusImportLane';
import type { RereadResult } from '../contexts/CalendarRangeCoordinator.svelte';

function person(id: string, overrides: Partial<Personnel> = {}): Personnel {
	return {
		id,
		rank: 'SGT',
		lastName: 'Diaz',
		firstName: 'Renata',
		mos: '68W',
		clinicRole: '',
		groupId: 'g1',
		groupName: '1st Platoon',
		...overrides
	};
}

function status(id: string, name: string, shortLabel: string | null = null): StatusType {
	return {
		id,
		name,
		color: '#4a5568',
		textColor: '#ffffff',
		shortLabel,
		sortOrder: 0,
		rosterEffect: 'A',
		archivedAt: null
	};
}

const leave = status('leave', 'Leave', 'LV');
const appointment = status('appt', 'Appointment');
const tdy = status('tdy', 'TDY');
const OVERLAP = questionKey({ lane: 'overlap' });
const IN_FILE = questionKey({ lane: 'in-file-overlap' });

function entry(id: string, overrides: Partial<AvailabilityEntry> = {}): AvailabilityEntry {
	return {
		id,
		personnelId: 'diaz',
		statusTypeId: 'leave',
		startDate: '2026-11-05',
		endDate: '2026-11-12',
		note: null,
		...overrides
	};
}

const roster = [
	person('diaz'),
	person('castillo', { rank: 'SPC', lastName: 'Castillo', firstName: 'Mateo' }),
	person('banks-pfc', { rank: 'PFC', lastName: 'Banks', firstName: 'Tamara' }),
	person('banks-sgt', { rank: 'SGT', lastName: 'Banks', firstName: 'Tamara', groupName: '2nd Platoon' })
];

function source({
	personnel = roster,
	...overrides
}: Partial<StatusImportSource> & { personnel?: Personnel[] } = {}): StatusImportSource {
	return {
		orgId: 'org-1',
		orgUrlSegment: 'unit',
		person: rosterPersonReference<StatusImportColumns>(personnel),
		nameSplitter: lastFirstSplitter<StatusImportColumns>(),
		statusTypes: [leave, appointment, tdy],
		entries: [],
		loaded: [],
		reread: async () => 'read',
		isMounted: () => true,
		...overrides
	};
}

async function reviewed(csv: string, from: StatusImportSource = source()) {
	const lane = createStatusImportLane(from);
	const session = new ImportSession(() => lane);
	await session.chooseFile([new File([csv], 'statuses.csv')]);
	session.goTo('review');
	await vi.waitFor(() => expect(session.phase.step).toBe('review'));
	return session;
}

function changes(session: Awaited<ReturnType<typeof reviewed>>) {
	return session.review.rows.map((row) =>
		row.outcome === 'new' || row.outcome === 'update'
			? { outcome: row.outcome, change: row.change }
			: row.outcome === 'fix'
				? { outcome: row.outcome, problems: row.problems.map((problem) => problem.message) }
				: { outcome: row.outcome }
	);
}

const HEADER = 'Name,Status,From,To,Note';

afterEach(() => vi.unstubAllGlobals());

describe('calendar status import lane', () => {
	it('reads Last, First names and adds a status that touches nothing on the calendar', async () => {
		const session = await reviewed(`${HEADER}\n"Diaz, Renata",Leave,11/20/2026,2026-11-30,Thanksgiving`);
		expect(changes(session)).toEqual([
			{
				outcome: 'new',
				change: {
					personnelId: 'diaz',
					statusTypeId: 'leave',
					startDate: '2026-11-20',
					endDate: '2026-11-30',
					note: 'Thanksgiving',
					overlap: 'none'
				}
			}
		]);
	});

	it('asks once for an unknown status used by many rows and applies the answer to all of them', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",TDY - NTC,2026-11-14,2026-12-10,\n"Castillo, Mateo",TDY - NTC,2026-11-14,2026-12-10,\n"Banks, Tamara",TDY - NTC,2026-11-14,2026-12-10,`,
			source({
				personnel: [
					person('diaz'),
					person('castillo', { lastName: 'Castillo', firstName: 'Mateo' }),
					person('banks', { lastName: 'Banks', firstName: 'Tamara' })
				]
			})
		);
		const key = questionKey({ reference: 'status', key: 'tdy - ntc' });
		expect(session.review.questions).toEqual([
			expect.objectContaining({ key, title: 'Unknown status', subject: 'TDY - NTC', rowCount: 3 })
		]);
		session.answer(key, { kind: 'pick', optionId: 'tdy' });
		expect(session.review.counts).toMatchObject({ new: 3, fix: 0 });
		expect(changes(session).map((row) => row.change?.statusTypeId ?? null)).toEqual(['tdy', 'tdy', 'tdy']);
	});

	it('suggests the status a short code stands for', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",LV,2026-11-20,2026-11-21,\n"Diaz, Renata",APPT,2026-11-25,2026-11-25,`
		);
		expect(
			session.review.questions.map((question) => [
				question.subject,
				question.accepts.kind === 'pick' ? question.accepts.suggested : null
			])
		).toEqual([
			['LV', 'leave'],
			['APPT', 'appt']
		]);
	});

	it('asks which person for a shared name with only the namesakes, and Rank settles it', async () => {
		const session = await reviewed(
			`Rank,Last name,First name,Status,From,To\n,Banks,Tamara,Leave,2026-11-20,2026-11-21\nSGT,Banks,Tamara,Leave,2026-11-22,2026-11-23`
		);
		expect(session.review.questions).toEqual([
			expect.objectContaining({
				title: 'Which person?',
				subject: 'Banks, Tamara',
				rowCount: 1,
				accepts: expect.objectContaining({
					canCreate: false,
					options: [
						expect.objectContaining({ id: 'banks-pfc', label: 'PFC Banks, Tamara' }),
						expect.objectContaining({ id: 'banks-sgt', label: 'SGT Banks, Tamara' })
					]
				})
			})
		]);
		expect(changes(session)[1]).toMatchObject({ outcome: 'new', change: { personnelId: 'banks-sgt' } });
	});

	it('offers the whole roster for a name it cannot find', async () => {
		const session = await reviewed(`${HEADER}\n"Diaz, Renatta",Leave,2026-11-20,2026-11-21,`);
		const [question] = session.review.questions;
		expect(question.title).toBe('Unknown person');
		expect(question.accepts.kind === 'pick' && question.accepts.options.map((option) => option.id)).toEqual([
			'diaz',
			'castillo',
			'banks-pfc',
			'banks-sgt'
		]);
	});

	it('flags an end date before the start date on the To cell', async () => {
		const session = await reviewed(`${HEADER}\n"Diaz, Renata",Leave,2026-11-20,2026-11-02,`);
		expect(session.review.rows[0]).toMatchObject({ outcome: 'fix', problems: [{ field: 'endDate' }] });
		session.editCell(session.sourceRows[0].id, 'endDate', '2026-11-22');
		expect(session.review.rows[0].outcome).toBe('new');
	});

	it('leaves an entry already on the calendar unchanged, whatever its note', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",Leave,2026-11-05,2026-11-12,Block leave`,
			source({ entries: [entry('saved-leave', { note: 'Approved' })] })
		);
		expect(changes(session)).toEqual([{ outcome: 'unchanged' }]);
		expect(session.commitBlocker).toEqual(expect.any(String));
	});

	it('asks one file-level question for partial overlaps and applies skip, keep or replace', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",Leave,2026-11-03,2026-11-09,\n"Castillo, Mateo",Appointment,2026-11-14,2026-11-14,\n"Banks, Tamara",TDY,2026-11-01,2026-11-02,`,
			source({
				personnel: [
					person('diaz'),
					person('castillo', { lastName: 'Castillo', firstName: 'Mateo' }),
					person('banks', { lastName: 'Banks', firstName: 'Tamara' })
				],
				entries: [
					entry('diaz-leave'),
					entry('castillo-tdy', {
						personnelId: 'castillo',
						statusTypeId: 'tdy',
						startDate: '2026-11-10',
						endDate: '2026-11-20'
					}),
					entry('castillo-appt', {
						personnelId: 'castillo',
						statusTypeId: 'appt',
						startDate: '2026-11-14',
						endDate: '2026-11-14'
					}),
					entry('banks-later', { personnelId: 'banks', startDate: '2026-11-03', endDate: '2026-11-04' })
				]
			})
		);
		expect(session.review.questions).toEqual([
			expect.objectContaining({ key: OVERLAP, title: 'Rows overlap the calendar', rowCount: 1 })
		]);
		expect(changes(session)).toEqual([
			{
				outcome: 'fix',
				problems: [
					expect.stringContaining('2026-11-05 → 2026-11-12 Leave'),
					expect.stringContaining('2026-11-05 → 2026-11-12 Leave')
				]
			},
			{ outcome: 'unchanged' },
			{ outcome: 'new', change: expect.objectContaining({ personnelId: 'banks', overlap: 'none' }) }
		]);

		session.answer(OVERLAP, { kind: 'skip' });
		expect(session.review.rows[0]).toMatchObject({ outcome: 'skipped', question: OVERLAP });

		session.answer(OVERLAP, { kind: 'pick', optionId: 'keep' });
		expect(changes(session)[0]).toEqual({
			outcome: 'new',
			change: expect.objectContaining({ personnelId: 'diaz', overlap: 'keep' })
		});

		session.answer(OVERLAP, { kind: 'pick', optionId: 'replace' });
		expect(session.review.rows[0]).toMatchObject({
			outcome: 'update',
			change: {
				personnelId: 'diaz',
				overlap: 'replace',
				replaces: [
					{ id: 'diaz-leave', statusTypeId: 'leave', startDate: '2026-11-05', endDate: '2026-11-12', note: null }
				]
			},
			diff: [{ label: 'Replaces', before: '2026-11-05 → 2026-11-12 Leave', after: '' }]
		});
	});

	it('lists each entry a replacement removes on its own line, dates first and earliest first', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",TDY,2026-11-01,2026-11-30,`,
			source({
				entries: [
					entry('diaz-appt', { statusTypeId: 'appt', startDate: '2026-11-20', endDate: '2026-11-20' }),
					entry('diaz-leave')
				]
			})
		);
		session.answer(OVERLAP, { kind: 'pick', optionId: 'replace' });
		expect(session.review.rows[0]).toMatchObject({
			outcome: 'update',
			diff: [
				{ label: 'Replaces', before: '2026-11-05 → 2026-11-12 Leave', after: '' },
				{ label: 'Replaces', before: '2026-11-20 → 2026-11-20 Appointment', after: '' }
			]
		});
	});

	it('sends the reviewed notes with replacements, including an empty note', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",TDY,2026-11-01,2026-11-30,`,
			source({ entries: [entry('approved', { note: 'Approved leave' }), entry('empty')] })
		);
		session.answer(OVERLAP, { kind: 'pick', optionId: 'replace' });
		const bodies: unknown[] = [];
		vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
			bodies.push(JSON.parse(String(init.body)));
			return Response.json({ added: 1, removed: 2, errors: [] });
		});

		await session.commit();

		expect(bodies).toEqual([
			expect.objectContaining({
				entries: [
					expect.objectContaining({
						replaces: [
							expect.objectContaining({ id: 'approved', note: 'Approved leave' }),
							expect.objectContaining({ id: 'empty', note: null })
						]
					})
				]
			})
		]);
	});

	it('holds a row replacing 501 saved entries in Review until Keep both or Skip is chosen', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",TDY,2026-11-01,2026-11-30,`,
			source({ entries: Array.from({ length: 501 }, (_, index) => entry(`saved-${index}`)) })
		);
		session.answer(OVERLAP, { kind: 'pick', optionId: 'replace' });
		expect(session.review.rows[0]).toMatchObject({
			outcome: 'fix',
			problems: [expect.objectContaining({ field: 'startDate' })]
		});
		expect(session.commitBlocker).toEqual(expect.any(String));
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		await session.commit();
		expect(fetch).not.toHaveBeenCalled();

		session.answer(OVERLAP, { kind: 'skip' });
		expect(session.review.rows[0].outcome).toBe('skipped');
		session.answer(OVERLAP, { kind: 'pick', optionId: 'keep' });
		expect(session.review.rows[0]).toMatchObject({ outcome: 'new', change: { overlap: 'keep' } });
		expect(session.commitBlocker).toBeNull();
	});

	it('keeps a row replacing 500 saved entries in one request', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",TDY,2026-11-01,2026-11-30,`,
			source({ entries: Array.from({ length: 500 }, (_, index) => entry(`saved-${index}`)) })
		);
		session.answer(OVERLAP, { kind: 'pick', optionId: 'replace' });
		expect(session.review.rows[0].outcome).toBe('update');
		const replaced: string[][] = [];
		vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
			const { entries } = JSON.parse(String(init.body));
			replaced.push(...entries.map((row: { replaces: { id: string }[] }) => row.replaces.map(({ id }) => id)));
			return Response.json({ added: 1, removed: 500, errors: [] });
		});
		await session.commit();
		expect(replaced).toEqual([Array.from({ length: 500 }, (_, index) => `saved-${index}`)]);
	});

	it('loads saved entries across every date in the file before Review opens', async () => {
		const reread = vi.fn(async (): Promise<RereadResult> => 'read');
		await reviewed(
			`${HEADER}\n"Diaz, Renata",Leave,2026-11-20,2026-11-30,\n"Diaz, Renata",Leave,2027-01-02,2026-12-30,\n"Diaz, Renata",Leave,2026-10-01,bad,`,
			source({ reread })
		);
		expect(reread).toHaveBeenCalledWith({ availability: { rangeStart: '2026-10-01', rangeEnd: '2027-01-02' } });
	});

	it('reads saved entries in windows the calendar allows, skipping years the file never mentions', async () => {
		const reread = vi.fn(async (): Promise<RereadResult> => 'read');
		await reviewed(
			[
				HEADER,
				'"Diaz, Renata",Leave,2026-12-20,2027-01-05,',
				'"Diaz, Renata",Leave,2062-03-01,2062-03-01,',
				'"Diaz, Renata",Leave,2026-01-10,2026-01-12,',
				'"Castillo, Mateo",TDY,2063-01-01,2064-06-30,'
			].join('\n'),
			source({ reread })
		);
		expect(reread.mock.calls).toEqual([
			[{ availability: { rangeStart: '2026-01-10', rangeEnd: '2027-01-05' } }],
			[{ availability: { rangeStart: '2062-03-01', rangeEnd: '2062-03-01' } }],
			[{ availability: { rangeStart: '2063-01-01', rangeEnd: '2064-01-01' } }],
			[{ availability: { rangeStart: '2064-01-02', rangeEnd: '2064-06-30' } }]
		]);
	});

	it.each(['read', 'failed', 'abandoned'] as const)(
		'stops reading, and says nothing, once the import page has unmounted during a read that %s',
		async (result) => {
			let mounted = true;
			const reread = vi.fn(async (): Promise<RereadResult> => {
				mounted = false;
				return result;
			});
			const lane = createStatusImportLane(source({ reread, isMounted: () => mounted }));
			const session = new ImportSession(() => lane);
			await session.chooseFile([
				new File(
					[`${HEADER}\n"Diaz, Renata",Leave,2026-11-20,2026-11-21,\n"Diaz, Renata",Leave,2062-03-01,2062-03-01,`],
					'statuses.csv'
				)
			]);

			session.goTo('review');
			await vi.waitFor(() => expect(session.phase).toEqual({ step: 'review' }));
			expect(reread).toHaveBeenCalledTimes(1);
		}
	);

	it('holds two rows for one person that overlap each other until the user keeps both or skips one', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",Leave,2026-11-20,2026-11-25,\n"Diaz, Renata",TDY,2026-11-24,2026-11-30,\n"Castillo, Mateo",Leave,2026-11-20,2026-11-25,`
		);
		const outcomes = () => session.review.rows.map((row) => row.outcome);
		expect(outcomes()).toEqual(['fix', 'fix', 'new']);
		expect(session.review.questions).toEqual([expect.objectContaining({ key: IN_FILE, rowCount: 2 })]);

		session.answer(IN_FILE, { kind: 'pick', optionId: 'keep' });
		expect(outcomes()).toEqual(['new', 'new', 'new']);

		session.answer(IN_FILE, { kind: 'skip' });
		expect(outcomes()).toEqual(['new', 'skipped', 'new']);

		session.answer(IN_FILE, null);
		session.setRowSkipped(session.sourceRows[0].id, true);
		expect(outcomes()).toEqual(['skipped', 'new', 'new']);
	});

	it('holds a replacement of an entry another row keeps until the user skips one of the two rows', async () => {
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",Leave,2026-11-05,2026-11-12,\n"Diaz, Renata",TDY,2026-11-10,2026-11-15,`,
			source({ entries: [entry('diaz-leave')] })
		);
		const outcomes = () => session.review.rows.map((row) => row.outcome);
		const [kept, replacing] = session.sourceRows.map((row) => row.id);

		session.answer(OVERLAP, { kind: 'pick', optionId: 'keep' });
		expect(outcomes()).toEqual(['unchanged', 'new']);

		session.answer(OVERLAP, { kind: 'pick', optionId: 'replace' });
		expect(outcomes()).toEqual(['fix', 'fix']);

		session.setRowSkipped(replacing, true);
		expect(outcomes()).toEqual(['unchanged', 'skipped']);

		session.setRowSkipped(replacing, false);
		session.setRowSkipped(kept, true);
		expect(session.review.rows[1]).toMatchObject({
			outcome: 'update',
			change: { replaces: [{ id: 'diaz-leave' }] }
		});
	});

	it('reads only the dates a correction adds, once', async () => {
		const reread = vi.fn(async (): Promise<RereadResult> => 'read');
		const session = await reviewed(`${HEADER}\n"Diaz, Renata",Leave,2026-11-20,2026-11-21,`, source({ reread }));
		const row = session.sourceRows[0].id;

		session.editCell(row, 'endDate', '2026-12-10');
		await vi.waitFor(() => expect(session.commitBlocker).toBeNull());
		session.editCell(row, 'endDate', '2026-12-05');
		await vi.waitFor(() => expect(session.commitBlocker).toBeNull());

		expect(reread.mock.calls).toEqual([
			[{ availability: { rangeStart: '2026-11-20', rangeEnd: '2026-11-21' } }],
			[{ availability: { rangeStart: '2026-11-22', rangeEnd: '2026-12-10' } }]
		]);
	});

	it.each([
		['failed', 'The calendar for these dates could not be loaded. Try again.'],
		['abandoned', 'Calendar access changed. Start the import again.']
	] as const)(
		'keeps Review closed and says why when the read is %s, and reads it again next time',
		async (result, message) => {
			const reread = vi.fn(async (): Promise<RereadResult> => result);
			const lane = createStatusImportLane(source({ reread }));
			const session = new ImportSession(() => lane);
			await session.chooseFile([new File([`${HEADER}\n"Diaz, Renata",Leave,2026-11-20,2026-11-21,`], 'statuses.csv')]);

			session.goTo('review');
			await vi.waitFor(() => expect(session.phase).toEqual({ step: 'columns', error: message }));

			reread.mockResolvedValueOnce('read');
			session.goTo('review');
			await vi.waitFor(() => expect(session.phase.step).toBe('review'));
			expect(reread).toHaveBeenCalledTimes(2);
		}
	);

	it('tells the server which saved rows from earlier requests a row may overlap', async () => {
		const bodies: { entries: Record<string, unknown>[] }[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				const body = JSON.parse(String(init.body));
				bodies.push(body);
				const errors = bodies.length === 1 ? [{ index: 1, message: 'The calendar changed for this person.' }] : [];
				return Response.json({ added: body.entries.length - errors.length, removed: 0, errors });
			})
		);
		const lane = createStatusImportLane(source());
		const base = { statusTypeId: 'leave', note: null, overlap: 'none' as const };
		await lane.commitChunk([
			{ ...base, personnelId: 'diaz', startDate: '2026-11-20', endDate: '2026-11-25' },
			{ ...base, personnelId: 'castillo', startDate: '2026-11-20', endDate: '2026-11-25' }
		]);
		await lane.commitChunk([
			{ ...base, personnelId: 'diaz', statusTypeId: 'tdy', startDate: '2026-11-24', endDate: '2026-11-30' },
			{ ...base, personnelId: 'castillo', statusTypeId: 'tdy', startDate: '2026-11-24', endDate: '2026-11-30' }
		]);

		expect(bodies.map((body) => body.entries.map((entry) => entry.alongside))).toEqual([
			[undefined, undefined],
			[[{ statusTypeId: 'leave', startDate: '2026-11-20', endDate: '2026-11-25' }], undefined]
		]);
	});

	it('splits a chunk so no request replaces more than 500 entries', async () => {
		const sizes: number[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				const { entries } = JSON.parse(String(init.body));
				sizes.push(entries.length);
				return Response.json({ added: entries.length, removed: entries.length * 2, errors: [] });
			})
		);
		const lane = createStatusImportLane(source());
		const replaced = (index: number, half: number) => ({
			id: `saved-${index}-${half}`,
			statusTypeId: 'leave',
			startDate: '2026-11-20',
			endDate: '2026-11-20',
			note: null
		});
		const rows = Array.from({ length: 251 }, (_, index) => ({
			personnelId: `person-${index}`,
			statusTypeId: 'tdy',
			startDate: '2026-11-20',
			endDate: '2026-11-20',
			note: null,
			overlap: 'replace' as const,
			replaces: [replaced(index, 0), replaced(index, 1)]
		}));

		expect(await lane.commitChunk(rows)).toEqual({
			kind: 'saved',
			results: Array.from({ length: 251 }, () => ({ kind: 'updated' }))
		});
		expect(sizes).toEqual([250, 1]);
	});

	it.each([
		{ count: 251, replacements: 2, statusCode: 503, confirmed: 250, rejected: 1, notAttempted: 0 },
		{ count: 501, replacements: 3, statusCode: 503, confirmed: 166, rejected: 166, notAttempted: 169 },
		{ count: 501, replacements: 3, statusCode: 403, confirmed: 166, rejected: 166, notAttempted: 169 }
	])(
		'retains confirmed replacements for $count rows when the next request returns $statusCode',
		async ({ count, replacements, statusCode, confirmed, rejected, notAttempted }) => {
			const people = Array.from({ length: count }, (_, index) =>
				person(`person-${index}`, { lastName: `Person${index}` })
			);
			const saved = people.flatMap((person) =>
				Array.from({ length: replacements }, (_, index) =>
					entry(`${person.id}-${index}`, {
						personnelId: person.id,
						startDate: `2026-11-0${5 + index}`,
						endDate: `2026-11-0${5 + index}`
					})
				)
			);
			const session = await reviewed(
				`${HEADER}\n${people.map((person) => `"${person.lastName}, Renata",TDY,2026-11-05,2026-11-12,`).join('\n')}`,
				source({ personnel: people, entries: saved })
			);
			session.answer(OVERLAP, { kind: 'pick', optionId: 'replace' });
			const attempted: string[][] = [];
			vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
				const { entries } = JSON.parse(String(init.body));
				attempted.push(entries.map((entry: { personnelId: string }) => entry.personnelId));
				if (attempted.length === 2)
					return Response.json({ message: 'Calendar access revoked' }, { status: statusCode });
				return Response.json({ added: entries.length, removed: entries.length * replacements, errors: [] });
			});

			await session.commit();

			expect(attempted.map((ids) => [ids.length, ids[0], ids.at(-1)])).toEqual([
				[confirmed, 'person-0', `person-${confirmed - 1}`],
				[rejected, `person-${confirmed}`, `person-${confirmed + rejected - 1}`]
			]);
			if (session.phase.step !== 'done' || !session.file || !session.layout) throw new Error('Import did not finish');
			const { receipt } = session.phase;
			expect(receipt).toMatchObject({
				added: 0,
				updated: confirmed,
				failed: statusCode === 403 ? rejected : 0,
				unconfirmed: statusCode === 503 ? rejected : 0,
				notAttempted,
				stopped: statusCode === 503 ? { kind: 'unconfirmed' } : { kind: 'refused', message: 'Calendar access revoked' }
			});
			expect(receipt.notImported.map(({ row }) => row.raw.lastName)).toEqual(
				people.slice(confirmed).map((person) => person.lastName)
			);
			const workbook = await buildNotImported(session.file, session.layout, receipt, session.lane.splitters);
			const retryNames: unknown[] = [];
			workbook.worksheets[0].eachRow((row, index) => {
				if (index > 1) retryNames.push(row.getCell(1).value);
			});
			expect(retryNames).toEqual(people.slice(confirmed).map((person) => `${person.lastName}, Renata`));
		}
	);

	it('creates a missing status type from the rail only for someone who can configure them', async () => {
		const created = status('ntc', 'TDY - NTC');
		const createStatusType = vi.fn(async () => created);
		const csv = `${HEADER}\n"Diaz, Renata",TDY - NTC,2026-11-14,2026-12-10,`;
		const key = questionKey({ reference: 'status', key: 'tdy - ntc' });

		const viewer = await reviewed(csv);
		expect(viewer.review.questions[0].accepts).toMatchObject({ canCreate: false });

		const manager = await reviewed(csv, source({ createStatusType }));
		expect(manager.review.questions[0].accepts).toMatchObject({ canCreate: true });
		expect(await manager.createOption(key, ' TDY - NTC ')).toBeNull();
		expect(createStatusType).toHaveBeenCalledWith('TDY - NTC');
		expect(changes(manager)).toEqual([{ outcome: 'new', change: expect.objectContaining({ statusTypeId: 'ntc' }) }]);
	});

	it('reuses a status type with the same name instead of creating a second one', async () => {
		const createStatusType = vi.fn(async () => status('dup', 'Leave'));
		const session = await reviewed(
			`${HEADER}\n"Diaz, Renata",Lve,2026-11-14,2026-11-15,`,
			source({ createStatusType })
		);
		await session.createOption(session.review.questions[0].key, 'leave');
		expect(createStatusType).not.toHaveBeenCalled();
		expect(changes(session)[0]).toMatchObject({ change: { statusTypeId: 'leave' } });
	});

	it('maps server row errors back to their rows and counts a replace as an update', async () => {
		const fetch = vi.fn(async () =>
			Response.json({ added: 1, removed: 1, errors: [{ index: 1, message: 'The calendar changed for this person.' }] })
		);
		vi.stubGlobal('fetch', fetch);
		const lane = createStatusImportLane(source());
		const base = { personnelId: 'diaz', statusTypeId: 'leave', note: null };
		const reply = await lane.commitChunk([
			{
				...base,
				startDate: '2026-11-03',
				endDate: '2026-11-09',
				overlap: 'replace',
				replaces: [
					{ id: 'diaz-leave', statusTypeId: 'leave', startDate: '2026-11-05', endDate: '2026-11-12', note: null }
				]
			},
			{ ...base, startDate: '2026-12-01', endDate: '2026-12-02', overlap: 'none' }
		]);
		expect(fetch).toHaveBeenCalledWith(
			'/org/org-1/api/availability/import',
			expect.objectContaining({ method: 'POST' })
		);
		expect(reply).toEqual({
			kind: 'saved',
			results: [{ kind: 'updated' }, { kind: 'failed', reason: 'The calendar changed for this person.' }]
		});
	});

	it('reads back every date it sent after the import, including refused rows', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				Response.json({
					added: 0,
					removed: 0,
					errors: [{ index: 0, message: 'The calendar changed for this person.' }]
				})
			)
		);
		const reread = vi.fn(async (): Promise<RereadResult> => 'read');
		const lane = createStatusImportLane(source({ reread }));
		const base = { personnelId: 'diaz', statusTypeId: 'leave', note: null, overlap: 'none' as const };
		await lane.commitChunk([{ ...base, startDate: '2026-11-03', endDate: '2026-11-09' }]);
		await lane.commitChunk([{ ...base, startDate: '2027-02-01', endDate: '2027-02-03' }]);
		await lane.commitChunk([{ ...base, startDate: '2029-05-01', endDate: '2029-05-01' }]);
		await lane.afterCommit?.();
		expect(reread.mock.calls).toEqual([
			[{ availability: { rangeStart: '2026-11-03', rangeEnd: '2027-02-03' } }],
			[{ availability: { rangeStart: '2029-05-01', rangeEnd: '2029-05-01' } }]
		]);
	});
});
