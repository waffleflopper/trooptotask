import { describe, expect, it } from 'vitest';
import { createTestContext } from './calendarPersistence.test-support.server';
import { listAvailabilityEntries } from './availabilityRead.server';

describe('Calendar availability reads', () => {
	it('returns only the selected Person’s current entries, earliest end first for readiness', async () => {
		const ctx = createTestContext();
		ctx.store.seed('availability_entries', [
			{
				id: 'long',
				organization_id: ctx.auth.orgId,
				personnel_id: 'person-1',
				status_type_id: 'status-1',
				start_date: '2026-09-25',
				end_date: '2026-09-30'
			},
			{
				id: 'soon',
				organization_id: ctx.auth.orgId,
				personnel_id: 'person-1',
				status_type_id: 'status-1',
				start_date: '2026-09-26',
				end_date: '2026-09-27'
			},
			{
				id: 'other-person',
				organization_id: ctx.auth.orgId,
				personnel_id: 'person-2',
				status_type_id: 'status-1',
				start_date: '2026-09-27',
				end_date: '2026-09-27'
			},
			{
				id: 'past',
				organization_id: ctx.auth.orgId,
				personnel_id: 'person-1',
				status_type_id: 'status-1',
				start_date: '2026-09-20',
				end_date: '2026-09-22'
			}
		]);

		const entries = await listAvailabilityEntries(ctx, {
			personnelId: 'person-1',
			rangeStart: '2026-09-27',
			rangeEnd: '2026-09-27',
			orderByEndDate: true
		});
		expect(entries.map((entry) => entry.id)).toEqual(['soon', 'long']);
	});
});
