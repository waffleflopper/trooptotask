// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick, type ComponentProps } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarCounts, LastRenamed } from '$features/organization/contracts';
import Page from './+page.svelte';

type Callback = (input: unknown) => Promise<void>;
interface Submission {
	action: string;
	name: string | null;
	callback?: Callback;
}

const { submissions, toasts } = vi.hoisted(() => ({
	submissions: [] as Submission[],
	toasts: [] as Array<{ message: string; action?: { label: string; onClick: () => void } }>
}));
vi.mock('$lib/stores/toast.svelte', () => ({
	toastStore: {
		success: (message: string, _duration?: number, action?: { label: string; onClick: () => void }) =>
			toasts.push({ message, action }),
		dismiss: () => undefined
	}
}));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit: (input: { cancel: () => void; formData: FormData }) => unknown) => {
		const listener = (event: Event) => {
			event.preventDefault();
			const formData = new FormData(node);
			const callback = submit({ cancel: () => {}, formData });
			submissions.push({
				action: node.getAttribute('action')!,
				name: formData.get('name') as string | null,
				callback: typeof callback === 'function' ? (callback as Callback) : undefined
			});
		};
		node.addEventListener('submit', listener);
		return { destroy: () => node.removeEventListener('submit', listener) };
	}
}));

const COUNTS: CalendarCounts = { statusTypes: 6, assignmentTypes: 4, specialDays: 11 };

function data(
	orgId: string,
	{
		name = 'Example Organization',
		urlSlug = 'example-unit' as string | null,
		lastRenamed = null as Promise<LastRenamed | null> | null,
		calendarCounts = Promise.resolve(COUNTS)
	} = {}
) {
	return {
		orgId,
		orgName: name,
		generalSettings: {
			organization: { id: orgId, name, urlSlug, urlSegment: urlSlug ?? orgId },
			lastRenamed,
			calendarCounts
		}
	} as unknown as ComponentProps<typeof Page>['data'];
}

const sent = () => submissions.filter((submission) => submission.callback);
function lastCallback(): Callback {
	const callback = sent().at(-1)?.callback;
	if (!callback) throw new Error('No request was sent');
	return callback;
}

beforeEach(() => {
	submissions.length = 0;
	toasts.length = 0;
	vi.useFakeTimers();
});
afterEach(async () => {
	cleanup();
	await vi.runAllTimersAsync();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

async function typeAndSaveName(name: string) {
	await fireEvent.click(screen.getByRole('button', { name: 'Edit unit name' }));
	await fireEvent.input(screen.getByLabelText('Unit name'), { target: { value: name } });
	await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
}

async function saveName(name: string) {
	await typeAndSaveName(name);
	return lastCallback();
}

const success = {
	result: { type: 'success', status: 200, location: '/', data: { nameSuccess: true } },
	update: async () => {}
};

describe('General settings unit name', () => {
	it('saves a new name without asking first, and Undo writes the previous name back through the same save', async () => {
		const view = render(Page, { data: data('a'), form: null, params: { orgId: 'a' } });

		const save = await saveName('C Co, 526th BSB');

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(sent().map(({ action, name }) => [action, name])).toEqual([['?/updateName', 'C Co, 526th BSB']]);
		await save(success);
		await view.rerender({ data: data('a', { name: 'C Co, 526th BSB' }), form: { nameSuccess: true } });
		expect(toasts).toHaveLength(1);
		expect(toasts[0].action?.label).toBe('Undo');

		toasts[0].action!.onClick();
		await tick();
		await tick();

		expect(sent().map(({ action, name }) => [action, name])).toEqual([
			['?/updateName', 'C Co, 526th BSB'],
			['?/updateName', 'Example Organization']
		]);
		await lastCallback()(success);
		expect(toasts).toHaveLength(2);
		expect(toasts[1].action).toBeUndefined();
	});

	it('sends no undo once the unit changes', async () => {
		const view = render(Page, { data: data('a'), form: null, params: { orgId: 'a' } });
		await (
			await saveName('C Co, 526th BSB')
		)(success);
		await view.rerender({ data: data('b'), form: null });

		toasts[0].action!.onClick();
		await tick();
		await tick();

		expect(sent()).toHaveLength(1);
	});
});
