import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel, DurableFeatureLane } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabaseOnboardingCalendarMarkersPort } from './calendarMarkers.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

async function markerOrganization() {
	const orgId = await db.createOrganization();

	async function addGroup() {
		const { id } = await must(
			db.service
				.from('groups')
				.insert({ organization_id: orgId, name: `Group ${randomUUID()}` })
				.select('id')
				.single()
		);
		return id;
	}

	async function onboard(groupId: string | null, row: { status?: string; completed_at?: string } = {}) {
		const { id: personnelId } = await must(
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
		await must(
			db.service.from('personnel_onboardings').insert({ ...row, organization_id: orgId, personnel_id: personnelId })
		);
		return personnelId;
	}

	return {
		orgId,
		addGroup,
		onboard,
		async markers(level: CapabilityLevel, lane: DurableFeatureLane = 'calendar', groupIds?: string[]) {
			return createSupabaseOnboardingCalendarMarkersPort(await db.signInMember(orgId, { lane, level, groupIds }));
		}
	};
}

describe('Onboarding Calendar markers in Postgres', () => {
	it('lists the People with an in-progress packet by id, none whose packet is finished, and none from another Organization', async () => {
		const org = await markerOrganization();
		const other = await markerOrganization();
		const active = [await org.onboard(null), await org.onboard(null)];
		await org.onboard(null, { status: 'completed', completed_at: '2026-02-01' });
		await org.onboard(null, { status: 'cancelled' });
		await other.onboard(null);

		expect(await (await org.markers('view')).listActivePersonnelIds(org.orgId)).toEqual(active.sort());
		expect(await (await other.markers('view')).listActivePersonnelIds(org.orgId)).toEqual([]);
	});

	it('shows a Group-scoped member only the People in their Groups, and a member without Calendar access nothing', async () => {
		const org = await markerOrganization();
		const alpha = await org.addGroup();
		const bravo = await org.addGroup();
		const inAlpha = await org.onboard(alpha);
		const inBravo = await org.onboard(bravo);
		const ungrouped = await org.onboard(null);

		expect(await (await org.markers('view', 'calendar', [alpha])).listActivePersonnelIds(org.orgId)).toEqual([inAlpha]);
		expect(await (await org.markers('view')).listActivePersonnelIds(org.orgId)).toEqual(
			[inAlpha, inBravo, ungrouped].sort()
		);
		expect(await (await org.markers('configure', 'onboarding')).listActivePersonnelIds(org.orgId)).toEqual([]);
		expect(await (await org.markers('none')).listActivePersonnelIds(org.orgId)).toEqual([]);
	});
});
