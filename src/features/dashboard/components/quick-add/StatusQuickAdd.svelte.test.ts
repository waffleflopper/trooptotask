// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import type { saveAvailabilityChange as SaveAvailabilityChange } from '$features/calendar';
import type { DashboardScreenModel } from '../../read-model/dashboardScreenModel.svelte';
import StatusEditorTestDouble from './StatusEditorTestDouble.svelte';
import StatusQuickAdd from './StatusQuickAdd.svelte';

const { saveAvailabilityChange } = vi.hoisted(() => ({ saveAvailabilityChange: vi.fn() }));
vi.mock('$features/calendar', async () => ({
	...(await vi.importActual<typeof import('$features/calendar')>('$features/calendar')),
	loadAvailabilityModal: async () => ({ default: StatusEditorTestDouble }),
	saveAvailabilityChange
}));
vi.mock('$app/state', () => ({ page: { url: { pathname: '/org/org-1' } } }));
vi.mock('$app/navigation', () => ({ invalidate: vi.fn() }));

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('StatusQuickAdd', () => {
	it('stops offering Undo once the dashboard shows another Organization', async () => {
		saveAvailabilityChange.mockResolvedValue('saved');
		const model = $state({
			data: { orgId: 'org-1' },
			today: '2026-10-20',
			inputs: {
				personnel: [{ id: 'person-1', rank: 'SPC', lastName: 'Able', firstName: 'Synthetic', groupId: 'alpha' }],
				statusTypes: [],
				availability: []
			}
		});
		render(StatusQuickAdd, {
			props: {
				model: model as unknown as DashboardScreenModel,
				access: { can: () => true, isPrivileged: false },
				onClose: vi.fn(),
				updates: {} as never
			}
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Person' }));
		await fireEvent.click(await screen.findByRole('option', { name: /Able/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Save status' }));
		const scope: Parameters<typeof SaveAvailabilityChange>[1] = saveAvailabilityChange.mock.calls[0][1];
		expect(scope.undo?.isCurrent()).toBe(true);

		model.data.orgId = 'org-2';

		expect(scope.undo?.isCurrent()).toBe(false);
	});
});
