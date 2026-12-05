import { describe, expect, it, vi } from 'vitest';
import { syncTemplatePackets } from './templateSync';
import type { PersonnelOnboarding } from './onboarding.types';

function packet(id: string): PersonnelOnboarding {
	return {
		id,
		personnelId: `person-${id}`,
		startedAt: '2026-10-01',
		completedAt: null,
		cancelledAt: null,
		status: 'in_progress',
		steps: [],
		templateId: 'template-1'
	};
}

const packets = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(packet);

describe('syncing the active packets on a template', () => {
	it('skips packets the member may not manage and says how many', async () => {
		const resync = vi.fn(async () => ({ success: true }));
		const mayManage = (p: PersonnelOnboarding) => !['f', 'g'].includes(p.id);

		const result = await syncTemplatePackets({ packets, counted: 7, mayManage, resync });

		expect(resync).not.toHaveBeenCalledWith('f');
		expect(resync).not.toHaveBeenCalledWith('g');
		expect(result).toEqual({ total: 7, synced: 5, outsideAccess: 2, failed: 0 });
	});
});
