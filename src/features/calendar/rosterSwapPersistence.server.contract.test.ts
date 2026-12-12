import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { addDays } from '$lib/utils/dayNumber';
import { DEVICE_DATE_MESSAGE } from './calendarCatalogPersistence.server';
import {
	SWAP_ALREADY,
	SWAP_EMPTY,
	SWAP_PAST,
	SWAP_PERSON_DUTY,
	SWAP_ROSTER_CHANGED,
	SWAP_SAME_DAY,
	SWAP_SAME_PERSON,
	SWAP_UNDO_PAST,
	createSupabaseRosterSwapPersistence
} from './rosterSwapPersistence.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const NO_SWAP_ACCESS = 'Duty swaps need Unit-wide Calendar operation access.';
// Fixed once per file so a run that crosses UTC midnight keeps one date throughout; the database accepts a device date one day off.
const TODAY = new Date().toISOString().slice(0, 10);
const today = () => TODAY;
const day = (offset: number) => addDays(today(), offset);

async function calendarOrganization() {
	const orgId = await db.createOrganization();

	async function addPerson(groupId: string | null = null) {
		const { id } = await must(
			db.service
				.from('personnel')
				.insert({
					organization_id: orgId,
					rank: 'SGT',
					first_name: 'Contract',
					last_name: 'Person',
					slug: `contract-${randomUUID()}`,
					group_id: groupId
				})
				.select('id')
				.single()
		);
		return id;
	}

	async function addAssignmentType(assignTo: 'personnel' | 'group' = 'personnel') {
		const { id } = await must(
			db.service
				.from('assignment_types')
				.insert({ organization_id: orgId, name: `Duty ${randomUUID()}`, short_name: 'DT', assign_to: assignTo })
				.select('id')
				.single()
		);
		return id;
	}

	async function writeRoster(
		assignmentTypeId: string,
		date: string,
		assigneeId: string,
		source: 'manual' | 'roster',
		was: string | null = null
	) {
		const writer = await db.signInMember(orgId, { lane: 'calendar', level: 'operate' });
		await must(
			db.service.rpc('write_roster_assignment_slots', {
				p_actor: (await writer.auth.getSession()).data.session!.user.id,
				p_organization_id: orgId,
				p_slots: [{ date, assignment_type_id: assignmentTypeId, assignee_id: assigneeId, was, source }]
			})
		);
	}

	return {
		orgId,
		addPerson,
		addAssignmentType,
		writeRoster,
		async persistence(level: CapabilityLevel = 'operate', groupIds?: string[]) {
			return createSupabaseRosterSwapPersistence(
				await db.signInMember(orgId, { lane: 'calendar', level, groupIds }),
				orgId
			);
		},
		async stored(assignmentTypeId: string) {
			return must(
				db.service
					.from('daily_assignments')
					.select('date, assignee_id, source')
					.eq('organization_id', orgId)
					.eq('assignment_type_id', assignmentTypeId)
					.order('date')
			);
		},
		async swaps() {
			return must(db.service.from('roster_swaps').select('*').eq('organization_id', orgId));
		}
	};
}

type Org = Awaited<ReturnType<typeof calendarOrganization>>;

async function expectRefused(attempt: Promise<unknown>, status: number, message: string) {
	await expect(attempt).rejects.toMatchObject({ status, message });
}

/** A personnel duty with `first` held on day 2 and `second` held on day 5, the first one rostered. */
async function twoHeldDays(org: Org) {
	const type = await org.addAssignmentType();
	const [first, second] = [await org.addPerson(), await org.addPerson()];
	await org.writeRoster(type, day(2), first, 'roster');
	await org.writeRoster(type, day(5), second, 'manual');
	return { type, first, second };
}

const swapDays = (type: string, first: [string, string], second: [string, string], at = today()) => ({
	assignmentTypeId: type,
	today: at,
	days: [
		{ date: first[0], was: first[1] },
		{ date: second[0], was: second[1] }
	] as const
});

describe('Roster swaps in Postgres', () => {
	it('exchanges the two holders, records the swap by date order and returns both days', async () => {
		const org = await calendarOrganization();
		const persistence = await org.persistence();
		const { type, first, second } = await twoHeldDays(org);

		// Named later day first: the record and the returned days still run in date order.
		const result = await persistence.swap(swapDays(type, [day(5), second], [day(2), first]));

		expect(result.assignmentTypeId).toBe(type);
		expect(result.saved).toMatchObject([
			{ date: day(2), assigneeId: second },
			{ date: day(5), assigneeId: first }
		]);
		expect(result.swap).toMatchObject({
			days: [
				{ date: day(2), heldBy: first },
				{ date: day(5), heldBy: second }
			]
		});
		expect(await org.swaps()).toMatchObject([
			{
				id: result.swap.id,
				first_date: day(2),
				first_held_by: first,
				first_source: 'roster',
				second_date: day(5),
				second_held_by: second,
				second_source: 'manual'
			}
		]);
		expect(await org.stored(type)).toMatchObject([
			{ date: day(2), assignee_id: second, source: 'manual' },
			{ date: day(5), assignee_id: first, source: 'manual' }
		]);
	});

	it('undoes a swap, restoring each day to its holder and source, and consumes the swap', async () => {
		const org = await calendarOrganization();
		const persistence = await org.persistence();
		const { type, first, second } = await twoHeldDays(org);
		const { swap } = await persistence.swap(swapDays(type, [day(2), first], [day(5), second]));

		const undone = await persistence.undo({ today: today(), swapId: swap.id });

		expect(undone.swap.id).toBe(swap.id);
		expect(undone.saved).toMatchObject([
			{ date: day(2), assigneeId: first },
			{ date: day(5), assigneeId: second }
		]);
		expect(await org.stored(type)).toMatchObject([
			{ date: day(2), assignee_id: first, source: 'roster' },
			{ date: day(5), assignee_id: second, source: 'manual' }
		]);
		expect(await org.swaps()).toEqual([]);
		await expectRefused(persistence.undo({ today: today(), swapId: swap.id }), 409, SWAP_ROSTER_CHANGED);
	});

	it('refuses two days that are the same day or that fall before today', async () => {
		const org = await calendarOrganization();
		const persistence = await org.persistence();
		const { type, first, second } = await twoHeldDays(org);

		await expectRefused(persistence.swap(swapDays(type, [day(2), first], [day(2), first])), 400, SWAP_SAME_DAY);
		await expectRefused(persistence.swap(swapDays(type, [today(), first], [day(5), second], day(1))), 400, SWAP_PAST);
		expect(await org.swaps()).toEqual([]);
	});

	it('refuses a day nobody holds, and a day that changed since the preview', async () => {
		const org = await calendarOrganization();
		const persistence = await org.persistence();
		const { type, first, second } = await twoHeldDays(org);

		await expectRefused(persistence.swap(swapDays(type, [day(2), first], [day(8), second])), 400, SWAP_EMPTY);
		await expectRefused(persistence.swap(swapDays(type, [day(2), second], [day(5), second])), 409, SWAP_ROSTER_CHANGED);
		await expectRefused(persistence.swap(swapDays(type, [day(2), first], [day(5), first])), 409, SWAP_ROSTER_CHANGED);
		expect(await org.stored(type)).toMatchObject([{ assignee_id: first }, { assignee_id: second }]);
	});

	it('refuses two days held by the same person', async () => {
		const org = await calendarOrganization();
		const persistence = await org.persistence();
		const type = await org.addAssignmentType();
		const person = await org.addPerson();
		await org.writeRoster(type, day(2), person, 'manual');
		await org.writeRoster(type, day(5), person, 'manual');

		await expectRefused(persistence.swap(swapDays(type, [day(2), person], [day(5), person])), 400, SWAP_SAME_PERSON);
	});

	it('refuses a group assignment and an assignment type that does not exist', async () => {
		const org = await calendarOrganization();
		const persistence = await org.persistence();
		const detail = await org.addAssignmentType('group');

		await expectRefused(persistence.swap(swapDays(detail, [day(2), 'a'], [day(5), 'b'])), 400, SWAP_PERSON_DUTY);
		await expectRefused(persistence.swap(swapDays(randomUUID(), [day(2), 'a'], [day(5), 'b'])), 400, SWAP_PERSON_DUTY);
	});

	it('refuses a day that is already part of a swap until that swap is undone', async () => {
		const org = await calendarOrganization();
		const persistence = await org.persistence();
		const { type, first, second } = await twoHeldDays(org);
		const third = await org.addPerson();
		await org.writeRoster(type, day(7), third, 'manual');
		const { swap } = await persistence.swap(swapDays(type, [day(2), first], [day(5), second]));

		await expectRefused(persistence.swap(swapDays(type, [day(5), first], [day(7), third])), 400, SWAP_ALREADY);

		await persistence.undo({ today: today(), swapId: swap.id });
		await persistence.swap(swapDays(type, [day(5), second], [day(7), third]));
		expect(await org.swaps()).toHaveLength(1);
	});

	it('refuses to undo a swap whose first day has passed, and one that does not exist', async () => {
		const org = await calendarOrganization();
		const persistence = await org.persistence();
		const { type, first, second } = await twoHeldDays(org);
		const { id } = await must(
			db.service
				.from('roster_swaps')
				.insert({
					organization_id: org.orgId,
					assignment_type_id: type,
					first_date: day(-1),
					first_held_by: first,
					first_source: 'manual',
					second_date: day(5),
					second_held_by: second,
					second_source: 'manual'
				})
				.select('id')
				.single()
		);

		await expectRefused(persistence.undo({ today: today(), swapId: id }), 400, SWAP_UNDO_PAST);
		await expectRefused(persistence.undo({ today: today(), swapId: randomUUID() }), 409, SWAP_ROSTER_CHANGED);
		expect(await org.swaps()).toHaveLength(1);
	});

	it('refuses a device date more than a day off', async () => {
		const org = await calendarOrganization();
		const persistence = await org.persistence();
		const { type, first, second } = await twoHeldDays(org);
		const { swap } = await persistence.swap(swapDays(type, [day(2), first], [day(5), second]));

		await expectRefused(
			persistence.swap(swapDays(type, [day(2), second], [day(5), first], day(3))),
			400,
			DEVICE_DATE_MESSAGE
		);
		await expectRefused(persistence.undo({ today: day(3), swapId: swap.id }), 400, DEVICE_DATE_MESSAGE);
	});

	it('is open to Unit-wide Calendar operators only', async () => {
		const org = await calendarOrganization();
		const group = await must(
			db.service.from('groups').insert({ organization_id: org.orgId, name: 'Alpha' }).select('id').single()
		);
		const { type, first, second } = await twoHeldDays(org);
		const request = swapDays(type, [day(2), first], [day(5), second]);

		await expectRefused((await org.persistence('view')).swap(request), 403, NO_SWAP_ACCESS);
		await expectRefused((await org.persistence('operate', [group.id])).swap(request), 403, NO_SWAP_ACCESS);
		expect(await org.swaps()).toEqual([]);
	});
});
