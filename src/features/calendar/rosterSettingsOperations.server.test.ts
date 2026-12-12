import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWriteWithNotificationsPortsContext } from './calendarPersistence.test-support.server';
import { saveRosterSettings } from './rosterSettingsOperations.server';
import { updateAssignmentType } from './assignmentTypeOperations.server';

const TYPE = '00000000-0000-4000-a000-000000000001';
const PIKE = '00000000-0000-4000-a000-000000000011';
const KIM = '00000000-0000-4000-a000-000000000012';
const GONE = '00000000-0000-4000-a000-000000000013';
const LEAVE = '00000000-0000-4000-a000-000000000021';
const TODAY = '2026-10-17';

type Context = ReturnType<typeof createWriteWithNotificationsPortsContext>;

function seedRoster(ctx: Context, form: { startsOn: string; numbers: [string, number][] }) {
	const org = ctx.auth.orgId;
	const person = (id: string, rank: string, lastName: string) => ({
		id,
		organization_id: org,
		rank,
		last_name: lastName,
		first_name: 'A',
		mos: '68W',
		clinic_role: '',
		group_id: null,
		archived_at: null,
		created_at: '2026-09-01T00:00:00.000Z'
	});
	ctx.store.seed('personnel', [person(PIKE, 'SGT', 'Pike'), person(KIM, 'SPC', 'Kim')]);
	ctx.store.seed('assignment_types', [
		{
			id: TYPE,
			organization_id: org,
			name: 'Staff Duty',
			short_name: 'SD',
			assign_to: 'personnel',
			color: '#dc2626',
			sort_order: 0,
			show_on_calendar: true,
			roster_pool_rules: null,
			roster_weekend_mode: 'same',
			archived_at: null
		}
	]);
	ctx.store.seed('roster_forms', [
		{
			id: 'form-open',
			organization_id: org,
			assignment_type_id: TYPE,
			starts_on: form.startsOn,
			ends_on: null,
			rules: { pool: null, weekendMode: 'same' },
			record: null
		}
	]);
	ctx.store.seed(
		'roster_starting_numbers',
		form.numbers.map(([personnelId, count]) => ({
			organization_id: org,
			form_id: 'form-open',
			personnel_id: personnelId,
			track: 'all',
			count,
			origin: 'typed'
		}))
	);
}

const settings = (overrides: Record<string, unknown> = {}) => ({
	id: TYPE,
	poolRules: null,
	weekendMode: 'same',
	excusals: [],
	today: TODAY,
	...overrides
});

const carried = (rows: ReadonlyArray<[string, string, number]>, origin = 'carried') =>
	expect.arrayContaining(rows.map(([personId, track, count]) => ({ personId, track, count, origin })));

// The form's lifecycle (closing, reopening, the effective start) is Postgres's call, pinned in
// calendarCatalogPersistence.server.contract.test.ts. These cover what the use case works out and sends.
function stubCatalog(ctx: Context) {
	return {
		closeRosterForm: vi.spyOn(ctx.calendarCatalogs, 'closeRosterForm').mockResolvedValue('form-next'),
		endRosterForm: vi.spyOn(ctx.calendarCatalogs, 'endRosterForm').mockResolvedValue(undefined),
		setRosterExcusals: vi.spyOn(ctx.calendarCatalogs, 'setRosterExcusals').mockResolvedValue(undefined)
	};
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-10-17T15:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('saveRosterSettings', () => {
	it('closes the open form on today with its record and carries every count to the next one', async () => {
		const ctx = createWriteWithNotificationsPortsContext();
		const { closeRosterForm } = stubCatalog(ctx);
		seedRoster(ctx, {
			startsOn: '2026-10-15',
			numbers: [
				[PIKE, 3],
				[KIM, 5]
			]
		});
		ctx.store.seed('status_types', [
			{ id: LEAVE, organization_id: ctx.auth.orgId, name: 'Leave', color: '#ff0', text_color: '#000', sort_order: 0 }
		]);
		ctx.store.seed('daily_assignments', [
			{ id: 'sd-15', organization_id: ctx.auth.orgId, date: '2026-10-15', assignment_type_id: TYPE, assignee_id: PIKE },
			{ id: 'sd-16', organization_id: ctx.auth.orgId, date: '2026-10-16', assignment_type_id: TYPE, assignee_id: PIKE }
		]);
		ctx.store.seed('availability_entries', [
			{
				id: 'leave-16',
				organization_id: ctx.auth.orgId,
				personnel_id: KIM,
				status_type_id: LEAVE,
				start_date: '2026-10-16',
				end_date: '2026-10-16'
			}
		]);

		await saveRosterSettings(ctx, settings({ weekendMode: 'separate' }));

		expect(closeRosterForm).toHaveBeenCalledOnce();
		expect(closeRosterForm.mock.calls[0][0]).toEqual({
			assignmentTypeId: TYPE,
			formId: 'form-open',
			today: TODAY,
			poolRules: null,
			weekendMode: 'separate',
			record: { segments: expect.arrayContaining([expect.anything()]) },
			carry: carried([
				[PIKE, 'weekday', 0],
				[PIKE, 'weekend', 0],
				[KIM, 'weekday', 6],
				[KIM, 'weekend', 6]
			])
		});
	});

	it('counts a duty day whose assignee was deleted, which the assignment read leaves out', async () => {
		const base = createWriteWithNotificationsPortsContext();
		const ctx = {
			...base,
			calendarAssignments: {
				...base.calendarAssignments,
				listRange: async (range: Parameters<Context['calendarAssignments']['listRange']>[0]) =>
					(await base.calendarAssignments.listRange(range)).filter(({ assigneeId }) => assigneeId !== GONE)
			}
		};
		seedRoster(ctx, {
			startsOn: '2026-10-15',
			numbers: [
				[PIKE, 2],
				[KIM, 2]
			]
		});
		ctx.store.seed('daily_assignments', [
			{ id: 'sd-15', organization_id: ctx.auth.orgId, date: '2026-10-15', assignment_type_id: TYPE, assignee_id: GONE },
			{ id: 'sd-16', organization_id: ctx.auth.orgId, date: '2026-10-16', assignment_type_id: TYPE, assignee_id: PIKE }
		]);

		const { closeRosterForm } = stubCatalog(ctx);

		await saveRosterSettings(ctx, settings({ weekendMode: 'none' }));

		expect(closeRosterForm.mock.calls[0][0].carry).toEqual(
			carried([
				[PIKE, 'weekday', 0],
				[KIM, 'weekday', 4]
			])
		);
	});

	it.each([
		['an excusal change', settings({ excusals: [{ personId: KIM, reason: 'Profile' }] })],
		['a rule change', settings({ weekendMode: 'none' })]
	])('fails %s whose audit write fails', async (_, input) => {
		const ctx = createWriteWithNotificationsPortsContext();
		seedRoster(ctx, { startsOn: '2026-10-01', numbers: [] });
		stubCatalog(ctx);
		ctx.audit.log = () => Promise.reject(new Error('audit unavailable'));

		await expect(saveRosterSettings(ctx, input)).rejects.toThrow('audit unavailable');
	});

	it('sends no record and the typed numbers carried over for a form that has not started yet', async () => {
		const ctx = createWriteWithNotificationsPortsContext();
		const { closeRosterForm } = stubCatalog(ctx);
		seedRoster(ctx, { startsOn: '2026-10-18', numbers: [[PIKE, 4]] });

		await saveRosterSettings(ctx, settings({ weekendMode: 'separate' }));

		expect(closeRosterForm.mock.calls[0][0]).toMatchObject({
			formId: 'form-open',
			record: null,
			weekendMode: 'separate',
			carry: carried(
				[
					[PIKE, 'weekday', 4],
					[PIKE, 'weekend', 4]
				],
				'typed'
			)
		});
	});

	it('returns the settings read back after the save, not the ones it read before', async () => {
		const ctx = createWriteWithNotificationsPortsContext();
		stubCatalog(ctx);
		seedRoster(ctx, { startsOn: '2026-10-01', numbers: [] });
		const before = await ctx.calendarCatalogs.listAssignmentTypes();
		const after = before.map((type) =>
			type.id === TYPE
				? {
						...type,
						weekendMode: 'separate' as const,
						excusals: [{ personId: KIM, reason: 'First sergeant', startsOn: TODAY }]
					}
				: type
		);
		vi.spyOn(ctx.calendarCatalogs, 'listAssignmentTypes').mockResolvedValueOnce(before).mockResolvedValue(after);

		const saved = await saveRosterSettings(
			ctx,
			settings({ weekendMode: 'separate', excusals: [{ personId: KIM, reason: 'First sergeant' }] })
		);

		expect(saved).toEqual(after.find((type) => type.id === TYPE));
	});

	it('sends excusals to the catalog without closing the form', async () => {
		const ctx = createWriteWithNotificationsPortsContext();
		const { closeRosterForm, setRosterExcusals } = stubCatalog(ctx);
		seedRoster(ctx, { startsOn: '2026-10-01', numbers: [] });

		await saveRosterSettings(ctx, settings({ excusals: [{ personId: KIM, reason: ' First sergeant ' }] }));

		expect(setRosterExcusals).toHaveBeenCalledWith(TYPE, TODAY, [{ personId: KIM, reason: 'First sergeant' }]);
		expect(closeRosterForm).not.toHaveBeenCalled();
		expect(ctx.audit.events).toMatchObject([
			{ action: 'assignment_type.roster_excusals_set', details: { excused: 1 } }
		]);
	});

	it.each([
		['a blank excusal reason', settings({ excusals: [{ personId: KIM, reason: '  ' }] })],
		['a device date two days off', settings({ weekendMode: 'none', today: '2026-10-15' })]
	])('refuses %s and changes nothing', async (_, input) => {
		const ctx = createWriteWithNotificationsPortsContext();
		seedRoster(ctx, { startsOn: '2026-10-01', numbers: [] });

		const catalog = stubCatalog(ctx);

		await expect(saveRosterSettings(ctx, input)).rejects.toMatchObject({ status: 400 });

		expect(catalog.setRosterExcusals).not.toHaveBeenCalled();
		expect(catalog.closeRosterForm).not.toHaveBeenCalled();
	});

	it('ends the form with its record when the type becomes a Group assignment', async () => {
		const ctx = createWriteWithNotificationsPortsContext();
		const { endRosterForm } = stubCatalog(ctx);
		seedRoster(ctx, { startsOn: '2026-10-15', numbers: [[PIKE, 3]] });
		ctx.store.seed('daily_assignments', [
			{ id: 'sd-16', organization_id: ctx.auth.orgId, date: '2026-10-16', assignment_type_id: TYPE, assignee_id: PIKE }
		]);

		await updateAssignmentType(ctx, { id: TYPE, assignTo: 'group', today: TODAY });

		expect(endRosterForm).toHaveBeenCalledWith({
			assignmentTypeId: TYPE,
			formId: 'form-open',
			today: TODAY,
			record: { segments: expect.arrayContaining([expect.anything()]) }
		});
		expect(ctx.audit.events).toMatchObject([
			{ action: 'assignment_type.roster_form_closed', details: { ended: true } }
		]);
	});

	it('refuses a switch to Group without the device date and keeps the form open', async () => {
		const ctx = createWriteWithNotificationsPortsContext();
		const { endRosterForm } = stubCatalog(ctx);
		seedRoster(ctx, { startsOn: '2026-10-15', numbers: [] });

		await expect(updateAssignmentType(ctx, { id: TYPE, assignTo: 'group' })).rejects.toMatchObject({ status: 400 });

		expect(endRosterForm).not.toHaveBeenCalled();
	});

	it('refuses a member who cannot configure assignment types', async () => {
		const ctx = createWriteWithNotificationsPortsContext({
			auth: {
				capabilityMap: {
					calendar: 'operate',
					personnel: 'configure',
					training: 'configure',
					criticalTasks: 'configure',
					onboarding: 'configure',
					ratingScheme: 'configure'
				}
			}
		});
		seedRoster(ctx, { startsOn: '2026-10-01', numbers: [] });

		const { closeRosterForm } = stubCatalog(ctx);

		await expect(saveRosterSettings(ctx, settings({ weekendMode: 'none' }))).rejects.toMatchObject({ status: 403 });

		expect(closeRosterForm).not.toHaveBeenCalled();
	});
});
