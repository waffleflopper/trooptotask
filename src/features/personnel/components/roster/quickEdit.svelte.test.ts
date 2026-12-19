import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endOrganizationLifetime } from '$lib/stores/core';
import { confirmDiscard } from '$lib/web/unsavedWork.svelte';
import { toastStore } from '$lib/stores/toast.svelte';
import type { Group } from '../../contracts';
import type { Personnel } from '../../personnel.types';
import { RosterQuickEdit, type QuickEditDeps } from './quickEdit.svelte';

const { hooks, goto } = vi.hoisted(() => ({ hooks: vi.fn(), goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ beforeNavigate: hooks, goto }));

const groups: Group[] = [
	{ id: 'g-1', name: '1st Platoon', sortOrder: 0, parentId: null, depth: 1 as const },
	{ id: 'g-2', name: '2nd Platoon', sortOrder: 1, parentId: null, depth: 1 as const }
];

const okafor: Personnel = {
	id: 'p-1',
	slug: 'okafor-daniel',
	rank: 'SGT',
	lastName: 'Okafor',
	firstName: 'Daniel',
	mos: '68W',
	clinicRole: 'Treatment NCO',
	ets: null,
	deros: null,
	groupId: 'g-2',
	groupName: '2nd Platoon'
};
const patel: Personnel = { ...okafor, id: 'p-2', slug: 'patel-nikhil', lastName: 'Patel', firstName: 'Nikhil' };

function setup(overrides: Partial<QuickEditDeps> = {}) {
	let roster = [okafor, patel];
	const deps = {
		person: (id: string) => roster.find((person) => person.id === id),
		groups: () => groups,
		save: vi.fn<QuickEditDeps['save']>(async (id, data) => {
			roster = roster.map((person) => (person.id === id ? { ...person, ...data, slug: 'okafor-dan' } : person));
			return true;
		}),
		refreshSignals: vi.fn<QuickEditDeps['refreshSignals']>(),
		peekChanged: vi.fn<QuickEditDeps['peekChanged']>(),
		dataSheetHref: (person: Personnel) => `/personnel/${person.slug}/data-sheet`,
		navigate: vi.fn<QuickEditDeps['navigate']>(),
		closed: vi.fn<QuickEditDeps['closed']>(),
		...overrides
	} satisfies QuickEditDeps;
	return {
		deps,
		edit: new RosterQuickEdit(deps),
		moveToGroup: (id: string, group: Group) =>
			(roster = roster.map((person) =>
				person.id === id ? { ...person, groupId: group.id, groupName: group.name } : person
			))
	};
}

beforeEach(() => {
	goto.mockClear();
	vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('one editor at a time', () => {
	it('asks before dropping unsaved changes, and keeps the editor when the user declines', () => {
		const { edit } = setup();
		edit.open(okafor);
		edit.session!.draft.clinicRole = 'Senior Treatment NCO';
		edit.open(patel);

		expect(edit.prompt).toEqual({ kind: 'discard', next: patel });
		edit.decideDiscard(false);
		expect(edit.editingId).toBe('p-1');
		expect(edit.session!.draft.clinicRole).toBe('Senior Treatment NCO');

		edit.open(patel);
		edit.decideDiscard(true);
		expect(edit.editingId).toBe('p-2');
		expect(edit.session!.draft.clinicRole).toBe('Treatment NCO');
	});
});

describe('save', () => {
	it('sends nothing without changes or with a blank required field, and reports the blank field once tried', async () => {
		const { edit, deps } = setup();
		edit.open(okafor);

		expect(await edit.save()).toBe(false);
		edit.session!.draft.lastName = '  ';
		expect(await edit.save()).toBe(false);

		expect(deps.save).not.toHaveBeenCalled();
		expect(edit.session!.errors).toEqual({ lastName: 'Enter a last name.' });
		expect(edit.session!.attempted).toBe(true);
	});

	it('writes the draft, closes the editor and rereads signals when rank, MOS, duty role or Group changed', async () => {
		const { edit, deps } = setup();
		edit.open(okafor);
		edit.session!.draft.rank = 'SSG';
		edit.session!.draft.groupId = 'g-1';

		expect(await edit.save()).toBe(true);

		expect(deps.save).toHaveBeenCalledExactlyOnceWith('p-1', {
			rank: 'SSG',
			groupId: 'g-1',
			groupName: '1st Platoon'
		});
		expect(deps.refreshSignals).toHaveBeenCalledExactlyOnceWith(['p-1']);
		expect(deps.peekChanged).toHaveBeenCalledExactlyOnceWith(
			'p-1',
			okafor,
			expect.objectContaining({ groupId: 'g-1' })
		);
		expect(deps.closed).toHaveBeenCalledWith('p-1');
		expect(edit.editingId).toBeNull();
	});

	it('keeps a Group move made elsewhere while the editor was open', async () => {
		const { edit, deps, moveToGroup } = setup();
		edit.open(okafor);
		moveToGroup('p-1', groups[0]);
		edit.session!.draft.mos = '68C';

		expect(await edit.save()).toBe(true);

		expect(deps.save).toHaveBeenCalledExactlyOnceWith('p-1', { mos: '68C' });
		expect(deps.person('p-1')).toMatchObject({ mos: '68C', groupId: 'g-1', groupName: '1st Platoon' });
		expect(deps.peekChanged).toHaveBeenCalledExactlyOnceWith(
			'p-1',
			expect.objectContaining({ groupId: 'g-1', mos: '68W' }),
			expect.objectContaining({ groupId: 'g-1', mos: '68C' })
		);
	});

	it('keeps the editor open with its values and the error when the write fails, then saves on retry', async () => {
		const save = vi
			.fn<QuickEditDeps['save']>()
			.mockRejectedValueOnce(new Error('Group is no longer available'))
			.mockResolvedValueOnce(true);
		const { edit, deps } = setup({ save });
		edit.open(okafor);
		edit.session!.draft.clinicRole = 'Senior Treatment NCO';

		expect(await edit.save()).toBe(false);
		expect(edit.session).toMatchObject({ error: 'Group is no longer available', saving: false });
		expect(edit.session!.draft.clinicRole).toBe('Senior Treatment NCO');
		expect(deps.refreshSignals).not.toHaveBeenCalled();

		expect(await edit.save()).toBe(true);
		expect(edit.editingId).toBeNull();
	});

	it('does nothing after the write when the Organization lifetime ended meanwhile', async () => {
		let release!: () => void;
		const { edit, deps } = setup({
			save: vi.fn(() => new Promise<boolean>((resolve) => (release = () => resolve(true))))
		});
		edit.open(okafor);
		edit.session!.draft.rank = 'SSG';
		const saving = edit.save();
		endOrganizationLifetime();
		release();

		expect(await saving).toBe(false);
		expect(deps.refreshSignals).not.toHaveBeenCalled();
		expect(deps.closed).not.toHaveBeenCalled();
		expect(toastStore.success).not.toHaveBeenCalled();
	});

	it('ignores a second Save, another row and Cancel while the write is in flight', async () => {
		let release!: () => void;
		const { edit, deps } = setup({
			save: vi.fn(() => new Promise<boolean>((resolve) => (release = () => resolve(true))))
		});
		edit.open(okafor);
		edit.session!.draft.mos = '68C';
		const first = edit.save();
		await edit.save();
		edit.open(patel);
		edit.cancel();

		expect(deps.save).toHaveBeenCalledTimes(1);
		expect(edit.editingId).toBe('p-1');
		release();
		expect(await first).toBe(true);
	});
});

describe('Full data sheet', () => {
	it('saves then opens the sheet at the slug the save produced', async () => {
		const opened = vi.fn();
		const { edit, deps } = setup({
			navigate(href) {
				const cancel = vi.fn();
				hooks.mock.lastCall![0]({ type: 'goto', to: { url: new URL(href, 'http://localhost') }, cancel });
				if (!cancel.mock.calls.length) opened(href);
			}
		});
		edit.open(okafor);
		edit.session!.draft.firstName = 'Dan';
		edit.openDataSheet();
		await Promise.resolve();
		expect(edit.prompt?.kind).toBe('data-sheet');
		expect(opened).not.toHaveBeenCalled();
		await edit.decideLeave('save');

		expect(deps.save).toHaveBeenCalledTimes(1);
		expect(opened).toHaveBeenCalledExactlyOnceWith('/personnel/okafor-dan/data-sheet');
	});
});

describe('leaving the roster', () => {
	function leaving(href = 'http://localhost/personnel/patel-nikhil', willUnload = false) {
		return { type: 'goto', to: { url: new URL(href) }, willUnload, cancel: vi.fn() };
	}
	it('resumes Back after saving an edit when the previous entry is the same person’s data sheet', async () => {
		const go = vi.fn();
		vi.stubGlobal('history', { go });
		try {
			const { edit, deps } = setup();
			edit.open(okafor);
			edit.session!.draft.mos = '68C';
			hooks.mock.lastCall![0]({
				...leaving('http://localhost/personnel/okafor-daniel/data-sheet'),
				type: 'popstate',
				delta: -1
			});
			await Promise.resolve();
			await edit.decideLeave('save');
			expect(deps.save).toHaveBeenCalledOnce();
			expect(go).toHaveBeenCalledExactlyOnceWith(-1);
			expect(deps.navigate).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('cancels a navigation with unsaved changes and asks where it was going', async () => {
		const { edit } = setup();
		edit.open(okafor);
		edit.session!.draft.mos = '68C';
		const navigation = leaving();
		hooks.mock.lastCall![0](navigation);

		expect(navigation.cancel).toHaveBeenCalledTimes(1);
		await Promise.resolve();
		expect(edit.prompt?.kind).toBe('leave');
	});

	it('cancels a page unload for the browser to confirm, without a prompt of its own', () => {
		const { edit } = setup();
		edit.open(okafor);
		edit.session!.draft.mos = '68C';
		const navigation = leaving('http://example.com/', true);
		hooks.mock.lastCall![0](navigation);

		expect(navigation.cancel).toHaveBeenCalledTimes(1);
		expect(edit.prompt).toBeNull();
	});

	it.each(['patel-nikhil', 'okafor-daniel/data-sheet'])(
		'keeps quick edit if another editor cancels a departure to %s and rechecks changes',
		async (path) => {
			const { edit } = setup();
			edit.open(okafor);
			edit.session!.draft.mos = '68C';
			const quick = hooks.mock.lastCall![0];
			const composer = confirmDiscard(() => 'dirty');
			const other = hooks.mock.lastCall![0];
			async function requestLeave() {
				const navigation = leaving(`http://localhost/personnel/${path}`);
				quick(navigation);
				other(navigation);
				await Promise.resolve();
				await edit.decideLeave('discard');
				expect(composer.open).toBe(true);
			}
			await requestLeave();
			composer.cancel();
			expect(edit.session?.draft.mos).toBe('68C');
			await requestLeave();
			edit.session!.draft.mos = '68D';
			composer.confirm();
			expect(goto).not.toHaveBeenCalled();
			expect(edit.prompt?.kind).toBe(path.endsWith('data-sheet') ? 'data-sheet' : 'leave');
			await edit.decideLeave('discard');
			expect(edit.session).toBeNull();
			expect(goto).toHaveBeenCalledOnce();
		}
	);

	it('closes the editor without writing on Discard, then goes where it was going', async () => {
		const { edit, deps } = setup();
		edit.open(okafor);
		edit.session!.draft.mos = '68C';
		hooks.mock.lastCall![0](leaving());
		await Promise.resolve();
		await edit.decideLeave('discard');

		expect(deps.save).not.toHaveBeenCalled();
		expect(edit.session).toBeNull();
		expect(goto).toHaveBeenCalledExactlyOnceWith(new URL('http://localhost/personnel/patel-nikhil'), {
			replace: false
		});
	});
});
