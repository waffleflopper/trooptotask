// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { buildSettingsShell } from './settingsShell';
import SettingsShell from './SettingsShell.svelte';

type Navigating = { to: { url: URL } | null };
const navigation = vi.hoisted(() => ({ current: { to: null } as Navigating }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
vi.mock('$app/state', () => ({
	get navigating() {
		return navigation.current;
	}
}));
const navigating = $state<Navigating>({ to: null });
navigation.current = navigating;
afterEach(() => {
	cleanup();
	navigating.to = null;
});

const organization = { id: 'org-a', name: 'Synthetic Alpha', urlSlug: 'alpha', urlSegment: 'alpha' };
const children = createRawSnippet(() => ({ render: () => '<p>Settings content</p>' }));

function sideNav(): HTMLElement {
	return screen.getAllByRole('navigation', { name: 'Unit settings' })[0];
}

function groupHrefs(name: string): (string | null)[] {
	return within(within(sideNav()).getByRole('group', { name }))
		.getAllByRole('link')
		.map((link) => link.getAttribute('href'));
}

describe('Organization settings navigation', () => {
	it('shows Logs but hides Danger zone from an admin and links with the canonical segment', async () => {
		render(SettingsShell, {
			settingsShell: buildSettingsShell('admin', { ...organization, urlSlug: null, urlSegment: 'org-b' }),
			navCounts: {
				pendingInvitations: Promise.resolve(0),
				pendingApprovals: Promise.resolve(1),
				invitationsToFollowUp: Promise.resolve({ deliveryFailed: 0, expiringSoon: 0 })
			},
			activePath: '/org/org-b/settings',
			orgUrlSegment: 'wrong-segment',
			children
		});

		expect(groupHrefs('Records')).toEqual([
			'/org/org-b/settings/archives',
			'/org/org-b/settings/exports',
			'/org/org-b/settings/logs'
		]);
		const nav = within(sideNav());
		expect(nav.queryByRole('link', { name: /Danger zone/ })).not.toBeInTheDocument();
		expect(nav.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page');
		expect(await nav.findByRole('link', { name: 'Approvals 1 pending request' })).toBeInTheDocument();
		expect(nav.getByRole('link', { name: 'Members' })).toBeInTheDocument();
	});
});
