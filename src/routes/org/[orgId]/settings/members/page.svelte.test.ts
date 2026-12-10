// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '$app/forms';
import { createCapabilityMap, type DurableFeatureLane } from '$lib/access/memberAccessShape';
import type {
	SettingsInvitationHistoryRow,
	SettingsMemberRow,
	SettingsPendingInvitationRow
} from '$features/organization/contracts';
import Page from './+page.svelte';

type HeldSubmission = (opts: { result: ActionResult; update: () => Promise<void> }) => Promise<void>;
const { heldSubmissions, submitted, toasts } = vi.hoisted(() => ({
	heldSubmissions: [] as HeldSubmission[],
	submitted: [] as FormData[],
	toasts: [] as string[]
}));

vi.mock('$lib/stores/toast.svelte', () => ({
	toastStore: { success: (message: string) => toasts.push(message) }
}));

vi.mock('$app/forms', () => ({
	enhance: (
		form: HTMLFormElement,
		submit?: (input: {
			formElement: HTMLFormElement;
			formData: FormData;
			submitter: HTMLElement | null;
			cancel: () => void;
		}) => unknown
	) => {
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			const submitter = (event as SubmitEvent).submitter ?? null;
			const formData = new FormData(form);
			let cancelled = false;
			const callback = submit?.({ formElement: form, formData, submitter, cancel: () => (cancelled = true) });
			if (!cancelled) {
				heldSubmissions.push(callback as HeldSubmission);
				submitted.push(formData);
			}
		});
	}
}));

function member(
	id: string,
	email: string,
	membershipRole: SettingsMemberRow['membershipRole'],
	row: Partial<SettingsMemberRow> = {}
): SettingsMemberRow {
	return {
		id,
		organizationId: 'org-1',
		userId: `user-${id}`,
		email,
		membershipRole,
		createdAt: '2026-04-01T00:00:00Z',
		access: {
			memberPreset: 'editor',
			capabilityMap: createCapabilityMap('configure'),
			scopeSet: { kind: 'organization' },
			organizationGovernanceActions: []
		},
		name: null,
		scopeDisplayLabel: 'Whole unit',
		overriddenCapabilityLabels: [],
		storedLevels: row.access?.capabilityMap ?? createCapabilityMap('configure'),
		...row
	};
}

const owner = member('owner', 'owner@example.com', 'owner');
const alpha = member('alpha', 'alpha@example.com', 'member');

const pendingInvite = {
	id: 'invite-1',
	email: 'pending@example.com',
	status: 'pending',
	membershipRole: 'member',
	createdAt: new Date().toISOString(),
	access: { ...alpha.access, memberPreset: 'operator' },
	funnelStatus: 'invitation_email_failed',
	funnelStatusLabel: 'Invitation email failed',
	funnelStatusDetail: 'The invitation email did not send. Resend it.'
} as SettingsPendingInvitationRow;

const closedInvite = {
	id: 'invite-2',
	email: 'closed@example.com',
	status: 'accepted',
	membershipRole: 'member',
	createdAt: '2026-04-01T00:00:00Z',
	access: alpha.access,
	lifecycleStatus: 'accepted',
	lifecycleStatusLabel: 'Accepted',
	lifecycleAt: '2026-04-02T00:00:00Z'
} as SettingsInvitationHistoryRow;

type PageOptions = {
	groups?: Array<{ id: string; name: string; parentId: string | null; memberCount: number }>;
	isOwner?: boolean;
	invitations?: SettingsPendingInvitationRow[];
	history?: Promise<SettingsInvitationHistoryRow[]>;
	rows?: SettingsMemberRow[];
	offLanes?: DurableFeatureLane[];
};

function pageData(options: PageOptions = {}) {
	return {
		orgId: 'org-1',
		orgName: 'Alpha Company',
		ranks: ['SGT', 'SFC', 'CIV'],
		viewer: { userId: 'user-owner', displayName: null },
		membersSettings: {
			currentMember: { role: 'owner', isOwner: options.isOwner ?? true, isAdmin: true, canManageMembers: true },
			sections: {
				members: {
					rows: options.rows ?? [owner, alpha],
					invitations: options.invitations ?? [],
					invitationHistory: options.history ?? Promise.resolve([]),
					groups: options.groups ?? [
						{ id: 'g-1', name: 'HQ PLT', parentId: null, memberCount: 3 },
						{ id: 'g-2', name: '1st PLT', parentId: null, memberCount: 2 }
					],
					offLanes: options.offLanes ?? [],
					canInvite: true,
					canManageMemberAccess: true
				}
			}
		}
	} as never;
}

function renderPage(options: PageOptions = {}, form: Record<string, unknown> | null = null) {
	return render(Page, { props: { data: pageData(options), form, params: { orgId: 'org-1' } } as never });
}

const memberRow = (id: string) =>
	screen
		.getAllByRole('row')
		.find((row) => within(row).queryByRole('rowheader', { name: new RegExp(`${id}@example\\.com`) })) as HTMLElement;
const invitationRow = (email: string) =>
	within(screen.getByRole('region', { name: 'Waiting on them' }))
		.getAllByRole('listitem')
		.find((item) => within(item).queryByText(email)) as HTMLElement;

async function revokeInvitation(email: string) {
	await fireEvent.click(screen.getByRole('button', { name: `Revoke invitation for ${email}` }));
	const confirm = await screen.findByRole('alertdialog', { name: `Revoke the invitation for ${email}?` });
	await fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke invitation' }));
}

async function openSheet(id: string) {
	const manage = within(memberRow(id)).getByRole('button', { name: /^Manage/ });
	await fireEvent.click(manage);
	return { manage, sheet: await screen.findByRole('dialog') };
}

async function choose(sheet: HTMLElement, group: string, option: string) {
	await fireEvent.click(
		within(within(sheet).getByRole('radiogroup', { name: group })).getByRole('radio', { name: option })
	);
}

async function pickGroups(trigger: RegExp, names: string[]) {
	await fireEvent.click(screen.getByRole('button', { name: trigger }));
	for (const name of names)
		await fireEvent.click(await screen.findByRole('treeitem', { name: new RegExp(`^${name}`) }));
	await fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search Groups' }), { key: 'Escape' });
}

async function openRowMenu(id: string) {
	const trigger = within(memberRow(id)).getByRole('button', { name: /^More actions/ });
	await fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
	return { trigger, menu: await screen.findByRole('menu') };
}

const settle = (index: number) =>
	heldSubmissions[index]({ result: { type: 'success', status: 200, location: '/' }, update: async () => {} });

afterEach(() => {
	heldSubmissions.length = 0;
	submitted.length = 0;
	toasts.length = 0;
	cleanup();
});

describe('invite strip', () => {
	it('sends the chosen groups, or every group when none is picked', async () => {
		renderPage();
		await fireEvent.input(screen.getByLabelText('Invite'), { target: { value: 'new@example.com' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
		expect(submitted[0].get('scopeSetKind')).toBe('organization');
		await settle(0);

		await pickGroups(/^Groups: Whole unit/, ['1st PLT']);
		await waitFor(() => expect(screen.getByRole('button', { name: 'Groups: 1st PLT' })).toBeTruthy());
		await fireEvent.input(screen.getByLabelText('Invite'), { target: { value: 'next@example.com' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));

		expect(submitted[1].get('scopeSetKind')).toBe('groups');
		expect(submitted[1].getAll('scopeSetGroupIds')).toEqual(['g-2']);
	});
});

describe('revoking an invitation', () => {
	it('sends nothing until the confirmation is accepted, and cancelling keeps the invitation', async () => {
		renderPage({ invitations: [pendingInvite] });

		await fireEvent.click(screen.getByRole('button', { name: 'Revoke invitation for pending@example.com' }));
		const confirm = await screen.findByRole('alertdialog', { name: 'Revoke the invitation for pending@example.com?' });
		expect(heldSubmissions).toHaveLength(0);

		await fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
		expect(heldSubmissions).toHaveLength(0);
		expect(invitationRow('pending@example.com')).toBeTruthy();

		await revokeInvitation('pending@example.com');
		await waitFor(() => expect(heldSubmissions).toHaveLength(1));
		expect(submitted[0].get('inviteId')).toBe('invite-1');
	});
});

describe('inviting again after an invitation expired', () => {
	const expiredInvite = {
		id: 'invite-3',
		email: 'lapsed@example.com',
		status: 'pending',
		membershipRole: 'member',
		createdAt: '2026-03-01T00:00:00Z',
		access: {
			memberPreset: 'operator',
			capabilityMap: { ...createCapabilityMap('operate'), calendar: 'view' },
			scopeSet: { kind: 'groups', groupIds: ['11111111-1111-4111-8111-111111111111'] },
			organizationGovernanceActions: []
		},
		lifecycleStatus: 'expired',
		lifecycleStatusLabel: 'Expired',
		lifecycleAt: '2026-03-08T00:00:00Z'
	} as SettingsInvitationHistoryRow;

	async function openHistory(history: SettingsInvitationHistoryRow[], options: PageOptions = {}) {
		const view = renderPage({ ...options, history: Promise.resolve(history) });
		await fireEvent.click(await screen.findByRole('button', { name: /Invitation history/ }));
		return view;
	}

	it('posts a new invitation with the same email and access, never a resend', async () => {
		await openHistory([expiredInvite, closedInvite]);

		expect(screen.queryByRole('button', { name: /Invite again to closed@example.com/ })).toBeNull();
		await fireEvent.click(await screen.findByRole('button', { name: 'Invite again to lapsed@example.com' }));

		expect(heldSubmissions).toHaveLength(1);
		const sent = submitted[0];
		expect(sent.get('emails')).toBe('lapsed@example.com');
		expect(sent.get('membershipRole')).toBe('member');
		expect(sent.get('memberPreset')).toBe('operator');
		expect(sent.get('scopeSetKind')).toBe('groups');
		expect(sent.getAll('scopeSetGroupIds')).toEqual(['11111111-1111-4111-8111-111111111111']);
		expect(sent.get('capabilityOverride:calendar')).toBe('view');
		expect(sent.get('capabilityOverride:personnel')).toBe('operate');
	});
});

describe('removing a member', () => {
	it('confirms Remove from the row menu and keeps it from being sent twice', async () => {
		renderPage();
		const { trigger, menu } = await openRowMenu('alpha');

		await fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove' }));
		const confirm = await screen.findByRole('dialog', { name: 'Remove alpha@example.com from Alpha Company?' });
		await fireEvent.click(within(confirm).getByRole('button', { name: 'Remove member' }));

		await waitFor(() => expect(heldSubmissions).toHaveLength(1));
		expect(submitted[0].get('membershipId')).toBe('alpha');
		await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
		await fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
		expect(screen.queryByRole('menu')).toBeNull();
		expect(heldSubmissions).toHaveLength(1);

		await settle(0);
		await waitFor(() => expect((trigger as HTMLButtonElement).disabled).toBe(false));
	});
});

describe('manage access sheet', () => {
	it('submits the drafted access', async () => {
		renderPage();
		const { sheet } = await openSheet('alpha');
		await choose(sheet, 'Personnel access', 'View');
		await choose(sheet, 'Groups', 'Selected');
		await pickGroups(/^Groups they work in:/, ['HQ PLT']);
		await fireEvent.click(within(sheet).getByRole('button', { name: /^Save/ }));

		const sent = submitted[0];
		expect(sent.get('membershipId')).toBe('alpha');
		expect(sent.get('membershipRole')).toBe('member');
		expect(sent.get('memberPreset')).toBe('editor');
		expect(sent.get('capabilityOverride:personnel')).toBe('view');
		expect(sent.get('capabilityOverride:calendar')).toBe('configure');
		expect(sent.get('scopeSetKind')).toBe('groups');
		expect(sent.getAll('scopeSetGroupIds')).toEqual(['g-1']);
	});

	it('submits existing canonical roots from stored scope without editing the picker', async () => {
		const scoped = member('scoped', 'scoped@example.com', 'member', {
			access: {
				...alpha.access,
				scopeSet: { kind: 'groups', groupIds: ['deleted', 'team', 'squad'] }
			}
		});
		renderPage({
			rows: [owner, scoped],
			groups: [
				{ id: 'squad', name: '1st Squad', parentId: null, memberCount: 0 },
				{ id: 'team', name: 'Alpha Team', parentId: 'squad', memberCount: 2 }
			]
		});
		const { sheet } = await openSheet('scoped');
		await choose(sheet, 'Preset', 'Viewer');
		await fireEvent.click(within(sheet).getByRole('button', { name: /^Save/ }));

		expect(submitted[0].get('memberPreset')).toBe('viewer');
		expect(submitted[0].get('scopeSetKind')).toBe('groups');
		expect(submitted[0].getAll('scopeSetGroupIds')).toEqual(['squad']);
	});

	it('keeps a group scope empty when its last Group disappears while the sheet is open', async () => {
		const scoped = member('scoped', 'scoped@example.com', 'member', {
			access: { ...alpha.access, scopeSet: { kind: 'groups', groupIds: ['g-1'] } }
		});
		const rows = [owner, scoped];
		const { rerender } = renderPage({ rows });
		const { sheet } = await openSheet('scoped');
		await choose(sheet, 'Preset', 'Viewer');
		await rerender({ data: pageData({ rows, groups: [] }), form: null, params: { orgId: 'org-1' } } as never);
		await fireEvent.click(within(sheet).getByRole('button', { name: /^Save/ }));

		expect(submitted[0].get('scopeSetKind')).toBe('groups');
		expect(submitted[0].getAll('scopeSetGroupIds')).toEqual([]);
	});
});

describe('closing the manage access sheet', () => {
	const dismiss = {
		Escape: () => fireEvent.keyDown(document.body, { key: 'Escape' }),
		'an outside click': async () => {
			await fireEvent.pointerDown(document.body, { button: 0, clientX: -1, clientY: -1 });
			await fireEvent.click(document.body, { clientX: -1, clientY: -1 });
		}
	};
	const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

	it.each(Object.entries(dismiss))('closes at once on %s when nothing was changed', async (_name, act) => {
		renderPage();
		await openSheet('alpha');
		await act();
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it.each(Object.entries(dismiss))('keeps a changed draft open on %s until Cancel', async (_name, act) => {
		renderPage();
		const { sheet } = await openSheet('alpha');
		await choose(sheet, 'Preset', 'Viewer');
		await act();
		await pause();

		expect(screen.getByRole('dialog')).toBe(sheet);
		expect(within(sheet).queryByRole('button', { name: 'Close' })).toBeNull();
		expect(within(sheet).getByRole('radio', { name: 'Viewer', checked: true })).toBeTruthy();

		await fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(submitted).toEqual([]);
	});

	it.each(Object.entries(dismiss))('keeps a typed name open on %s until its Cancel', async (_name, act) => {
		renderPage();
		const { sheet } = await openSheet('alpha');
		await fireEvent.click(within(sheet).getByRole('button', { name: /^(Edit|Add) name and rank/ }));
		await fireEvent.input(within(sheet).getByLabelText('First name'), { target: { value: 'Jordan' } });
		await act();
		await pause();

		expect(screen.getByRole('dialog')).toBe(sheet);
		expect((within(sheet).getByLabelText('First name') as HTMLInputElement).value).toBe('Jordan');
	});

	it('closes again once the draft is changed back to what is saved', async () => {
		renderPage();
		const { sheet } = await openSheet('alpha');
		await choose(sheet, 'Preset', 'Viewer');
		await choose(sheet, 'Preset', 'Editor');
		await dismiss.Escape();
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});
});

describe('member names', () => {
	async function fill(sheet: HTMLElement, values: { rank: string; first: string; last: string }) {
		await fireEvent.change(within(sheet).getByLabelText('Rank'), { target: { value: values.rank } });
		await fireEvent.input(within(sheet).getByLabelText('First name'), { target: { value: values.first } });
		await fireEvent.input(within(sheet).getByLabelText('Last name'), { target: { value: values.last } });
	}

	describe('naming a row whose access is locked', () => {
		const unnamedOwner = member('owner', 'owner@example.com', 'owner');
		const unnamedAdmin = member('admin', 'admin@example.com', 'admin');

		async function openNameOnly(id: string, button: RegExp) {
			const opener = within(memberRow(id)).getByRole('button', { name: button });
			await fireEvent.click(opener);
			return { opener, sheet: await screen.findByRole('dialog') };
		}

		it.each(['owner', 'admin'])('lets an admin name the %s row without opening any access control', async (id) => {
			renderPage({ isOwner: false, rows: [unnamedOwner, unnamedAdmin, alpha] });
			const row = within(memberRow(id));
			expect(row.queryByRole('button', { name: /^Manage/ })).toBeNull();
			expect(row.queryByRole('button', { name: /^More actions/ })).toBeNull();

			const { sheet } = await openNameOnly(id, new RegExp(`^Add name for ${id}@example\\.com`));
			await waitFor(() => expect(document.activeElement).toBe(within(sheet).getByLabelText('Rank')));
			await fill(sheet, { rank: 'SGT', first: 'Jordan', last: 'Reyes' });
			await fireEvent.click(within(sheet).getByRole('button', { name: 'Save name' }));

			const form = within(sheet).getByLabelText('First name').closest('form');
			expect(form?.getAttribute('action')).toBe('?/setMemberName');
			expect(submitted).toHaveLength(1);
			expect(Object.fromEntries(submitted[0])).toEqual({
				membershipId: id,
				rank: 'SGT',
				firstName: 'Jordan',
				lastName: 'Reyes'
			});
			expect(within(sheet).queryAllByRole('radiogroup')).toEqual([]);
			expect(sheet.querySelector('form[action="?/updateMemberAccess"]')).toBeNull();
			expect(within(sheet).queryByRole('button', { name: /^Save \d+ change|No changes/ })).toBeNull();
			expect(within(sheet).queryByRole('button', { name: /^Remove/ })).toBeNull();
		});
	});
});
