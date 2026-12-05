// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ImportFlow from './import-flow.svelte';
import { personnelColumns, personnelLane, type PersonnelChange } from './importFlow.test-support';
import { defineImportLane, questionKey, type ChunkReply, type RowReview } from './types';
import { go, historyEntry, resetHistory } from './importFlowHistory.test-support.svelte';
import { beforeNavigate } from '$app/navigation';
import { toastStore } from '$lib/stores/toast.svelte';

vi.mock('$app/state', async () => ({ page: (await import('./importFlowHistory.test-support.svelte')).page }));
vi.mock('$app/navigation', async () => ({
	beforeNavigate: vi.fn(),
	goto: (await import('./importFlowHistory.test-support.svelte')).goto
}));
vi.mock('$lib/stores/toast.svelte', () => ({ toastStore: { info: vi.fn() } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

beforeEach(() => {
	resetHistory();
	vi.spyOn(window.history, 'go').mockImplementation((delta = 0) => go(delta));
	vi.spyOn(window.history, 'back').mockImplementation(() => go(-1));
	vi.spyOn(window.history, 'state', 'get').mockImplementation(historyEntry);
});
const Flow = ImportFlow<typeof personnelColumns, ReturnType<typeof personnelLane>['references'], PersonnelChange>;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function currentStep(): number {
	return [...document.querySelectorAll('ol[aria-label] > li')].findIndex((item) => item.hasAttribute('aria-current'));
}

async function upload(rows: string[], header = 'Last name,First name,Rank,ETS') {
	const zone = document.querySelector<HTMLElement>('[data-slot="dropzone"]')!;
	const file = new File([[header, ...rows].join('\n')], 'roster.csv');
	await fireEvent.drop(zone, { dataTransfer: { files: [file], types: ['Files'] } });
	await waitFor(() => expect(currentStep()).toBe(1));
}

async function toReview(rows: string[], header?: string) {
	await upload(rows, header);
	await fireEvent.click(screen.getByRole('button', { name: /^Review/ }));
	await waitFor(() => expect(currentStep()).toBe(2));
}

function importButton(): HTMLButtonElement {
	return screen.getByRole('button', { name: /^Import \d/ });
}

function wideLane(committed: string[] = []) {
	const options = [
		{ id: 'cpr', label: 'CPR', value: 'cpr' },
		{ id: 'drv', label: 'Driving', value: 'drv' }
	];
	return defineImportLane({
		id: 'wide-fixture',
		noun: { one: 'completion', other: 'completions' },
		columns: {
			name: { label: 'Name', kind: 'text', required: true, aliases: ['name'] },
			training: { label: 'Training', kind: 'text', required: true, aliases: [] },
			completed: { label: 'Completed', kind: 'text', required: true, aliases: [] }
		},
		pivot: { field: 'training', valueField: 'completed', label: 'Training' },
		references: {
			training: {
				label: 'training',
				reads: ['training'],
				required: true,
				whenMissing: 'ask',
				options,
				key: (raw) => (raw.training ? { key: raw.training.trim().toLowerCase(), display: raw.training } : null),
				find(key) {
					const option = options.find((item) => item.label.toLowerCase() === key);
					return option ? { kind: 'one', option } : { kind: 'none' };
				}
			}
		},
		review: ({ values, refs }): RowReview<string> => ({
			outcome: 'new',
			key: `${values.name}:${refs.training.value}`,
			change: refs.training.value
		}),
		commitChunk: async (changes: readonly string[]): Promise<ChunkReply> => {
			committed.push(...changes);
			return { kind: 'saved', results: changes.map(() => ({ kind: 'added' })) };
		},
		exit: { href: '/', label: 'Back' }
	});
}

type WideLane = ReturnType<typeof wideLane>;
const WideFlow = ImportFlow<WideLane['columns'], WideLane['references'], string>;

describe('ImportFlow', () => {
	it('keeps Import disabled while a row waits for a fix and enables it once the rail answers', async () => {
		render(Flow, { lane: personnelLane(), title: 'Import', eyebrow: 'Test' });
		await toReview(['Smith,Alex,Sgt.,', 'Jones,Pat,Sgt.,']);
		expect(importButton().disabled).toBe(true);

		await fireEvent.click(screen.getByRole('radio', { name: 'SGT' }));
		await fireEvent.click(screen.getByRole('button', { name: /^Apply/ }));

		await waitFor(() => expect(importButton().disabled).toBe(false));
	});

	it('offers one Skip-and-import action only to a lane that opts in, and saves the rest from Review', async () => {
		const optedIn = { ...personnelLane(), skipRowsNeedingFixes: true as const };
		const view = render(Flow, { lane: personnelLane(), title: 'Import', eyebrow: 'Test' });
		await toReview(['Smith,Alex,SGT,', 'Jones,Pat,Sgt.,']);
		expect(screen.queryByRole('button', { name: /and import the rest/ })).toBeNull();
		expect(importButton().disabled).toBe(true);
		view.unmount();

		render(Flow, { lane: optedIn, title: 'Import', eyebrow: 'Test' });
		await toReview(['Smith,Alex,SGT,', 'Jones,Pat,Sgt.,']);
		await fireEvent.click(screen.getByRole('button', { name: /^Skip 1 row needing a fix and import the rest/ }));

		const metric = async (label: string) =>
			(await screen.findByText(label)).closest('[data-slot="fact-metric"]')?.textContent;
		expect(await metric('Added')).toContain('1');
		expect(await metric('Skipped')).toContain('1');
	});

	it('reports every distinct outcome on Done, including rows the server did not confirm', async () => {
		const lane = {
			...personnelLane(),
			commitChunk: async (): Promise<ChunkReply> => ({ kind: 'unconfirmed' })
		};
		render(Flow, { lane, title: 'Import', eyebrow: 'Test' });
		await toReview(['Smith,Alex,SGT,', 'Jones,Pat,SGT,', 'Existing,Kim,SGT,', 'Lee,Sam,Sgt.,']);
		await fireEvent.click(screen.getByRole('button', { name: 'Skip 1 row' }));
		await fireEvent.click(importButton());

		const metric = async (label: string) =>
			(await screen.findByText(label)).closest('[data-slot="fact-metric"]')?.textContent;
		expect(await metric('Not confirmed')).toContain('2');
		expect(await metric('Unchanged')).toContain('1');
		expect(await metric('Skipped')).toContain('1');
		expect(screen.queryByText('Added')).toBeNull();
	});

	it('imports an unknown wide column as the training the user maps it to', async () => {
		const committed: string[] = [];
		render(WideFlow, { lane: wideLane(committed), title: 'Import', eyebrow: 'Test' });
		await upload(['Cole,2026-03-11,2026-04-01'], 'Name,CPR,DRIVERS TNG');
		expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Import CPR as' }).value).toBe('pivot:cpr');

		await fireEvent.change(screen.getByRole('combobox', { name: 'Import DRIVERS TNG as' }), {
			target: { value: 'pivot:drv' }
		});
		await fireEvent.click(screen.getByRole('button', { name: /^Review/ }));
		await waitFor(() => expect(importButton().disabled).toBe(false));
		await fireEvent.click(importButton());

		await waitFor(() => expect(committed.toSorted()).toEqual(['cpr', 'drv']));
	});

	it('leaves out the rows a question has nothing to pick for when the user takes the way out', async () => {
		const title = 'These rows need access you do not have';
		const skipLabel = 'Leave these rows out';
		const base = personnelLane();
		const committed: PersonnelChange[] = [];
		const lane = {
			...base,
			review: (input: Parameters<typeof base.review>[0]): RowReview<PersonnelChange> =>
				input.values.lastName === 'Smith'
					? {
							outcome: 'fix',
							problems: [{ field: '', message: 'You need access to save this.' }],
							questions: [
								{
									key: questionKey({ lane: 'access' }),
									title,
									subject: 'Exempt',
									skipLabel,
									accepts: { kind: 'pick', options: [] }
								}
							]
						}
					: base.review(input),
			commitChunk: async (changes: readonly PersonnelChange[]): Promise<ChunkReply> => {
				committed.push(...changes);
				return { kind: 'saved', results: changes.map(() => ({ kind: 'added' })) };
			}
		};
		render(Flow, { lane, title: 'Import', eyebrow: 'Test' });
		await toReview(['Smith,Alex,SGT,', 'Jones,Pat,SGT,']);
		expect(importButton().disabled).toBe(true);

		const card = screen.getByRole('region', { name: title });
		expect(within(card).queryByRole('radio')).toBeNull();
		await fireEvent.click(within(card).getByRole('button', { name: skipLabel }));
		await waitFor(() => expect(importButton().disabled).toBe(false));
		await fireEvent.click(importButton());

		await waitFor(() => expect(committed.map((change) => change.name)).toEqual(['Jones, Pat']));
	});

	it('lets Help open, change guide and close over a chosen file, and still asks before the user leaves', async () => {
		render(Flow, { lane: personnelLane(), title: 'Import', eyebrow: 'Test' });
		await upload(['Smith,Alex,SGT,']);

		const guard = vi.mocked(beforeNavigate).mock.calls.at(-1)![0];
		const page = new URL('http://localhost/org/a/personnel/import');
		const help = (search: string, type: string) => ({
			cancel: vi.fn(),
			type,
			shallow: true,
			willUnload: false,
			from: { url: page },
			to: { url: new URL(`${page.href}${search}`) }
		});
		const opening = help('?help=', 'goto');
		const guide = help('?help=import-personnel', 'goto');
		const back = { ...help('?help=', 'popstate'), delta: -1 };
		for (const navigation of [opening, guide, back]) guard(navigation as never);

		expect(opening.cancel).not.toHaveBeenCalled();
		expect(guide.cancel).not.toHaveBeenCalled();
		expect(back.cancel).not.toHaveBeenCalled();
		expect(screen.queryByText('Leave this import?')).toBeNull();

		const away = {
			cancel: vi.fn(),
			type: 'link',
			shallow: false,
			willUnload: false,
			from: { url: page },
			to: { url: new URL('http://localhost/org/a/calendar') }
		};
		guard(away as never);

		expect(away.cancel).toHaveBeenCalledTimes(1);
		expect(await screen.findByText('Leave this import?')).toBeTruthy();
		expect(currentStep()).toBe(1);
	});

	it('tells the user why leaving is blocked while a commit is saving, and keeps saving', async () => {
		const lane = { ...personnelLane(), commitChunk: () => new Promise<ChunkReply>(() => {}) };
		render(Flow, { lane, title: 'Import', eyebrow: 'Test' });
		await toReview(['Smith,Alex,SGT,']);
		await fireEvent.click(importButton());
		await screen.findByText(/^Saving/);

		const guard = vi.mocked(beforeNavigate).mock.calls.at(-1)![0];
		const cancel = vi.fn();
		guard({ cancel, willUnload: false, to: { url: new URL('http://localhost/org/other') }, type: 'link' } as never);

		expect(cancel).toHaveBeenCalled();
		expect(toastStore.info).toHaveBeenCalledOnce();
		expect(screen.getByText(/^Saving/)).toBeTruthy();
	});
});
