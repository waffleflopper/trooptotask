import { describe, expect, it, vi } from 'vitest';
import type { ToolbarItem, ToolbarMenuToggle } from '$lib/components/patterns/workspace-toolbar';
import { buildCalendarToolbar, type CalendarToolbarInput } from './calendarToolbarItems';

const statusKey: ToolbarMenuToggle = {
	kind: 'toggle',
	id: 'show-status-key',
	label: 'Show Status Key',
	pressed: false,
	onPressedChange: vi.fn()
};

function input(overrides: Partial<CalendarToolbarInput>): CalendarToolbarInput {
	return {
		orgUrlSegment: 'org-1',
		canManageAvailability: false,
		canManageAssignments: false,
		canManageConfig: false,
		showEvents: false,
		da6Href: null,
		taskingsNeedingAction: 0,
		groupOptions: [],
		groupFilter: '',
		showStatusText: false,
		showPersonnelRoles: false,
		showDaysLane: true,
		showEventLanes: true,
		showAssignmentLanes: true,
		showOnboardingToggle: false,
		showSubGroups: null,
		highlightOnboarding: false,
		onGroupFilterChange: vi.fn(),
		onToggleStatusText: vi.fn(),
		onTogglePersonnelRoles: vi.fn(),
		onToggleDaysLane: vi.fn(),
		onToggleEventLanes: vi.fn(),
		onToggleAssignmentLanes: vi.fn(),
		onToggleHighlightOnboarding: vi.fn(),
		onExportExcel: vi.fn(),
		onExportPDF: vi.fn(),
		...overrides
	};
}

function displayLabels(items: ToolbarItem[]): string[] {
	const display = items.find((item) => item.id === 'calendar-display');
	if (!display || display.kind !== 'action' || !display.menuItems) return [];
	return display.menuItems.map((entry) => entry.label);
}

describe('Calendar Display menu', () => {
	it.each([
		['a viewer', {}],
		['a manager', { canManageAvailability: true, canManageAssignments: true, canManageConfig: true, showEvents: true }]
	])('lists Show Status Key first for %s when the key is hidden', (_, permissions) => {
		const { items } = buildCalendarToolbar(input({ ...permissions, statusKey }));
		expect(displayLabels(items)[0]).toBe('Show Status Key');
	});

	it('leaves Show Status Key out when the key is never hidden', () => {
		const { items } = buildCalendarToolbar(input({}));
		expect(displayLabels(items)).not.toContain('Show Status Key');
	});
});
