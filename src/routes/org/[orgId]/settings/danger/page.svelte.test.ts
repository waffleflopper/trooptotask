// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import Page from './+page.svelte';

const { enhancements, stepUp } = vi.hoisted(() => ({
	enhancements: new Map<string, (input: { cancel: () => void }) => unknown>(),
	stepUp: vi.fn(() => false)
}));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit: (input: { cancel: () => void }) => unknown) => {
		enhancements.set(node.id, submit);
	}
}));
vi.mock('$features/identity', () => ({ redirectToSensitiveActionStepUp: stepUp }));

beforeEach(() => {
	enhancements.clear();
	stepUp.mockClear();
	vi.useFakeTimers();
});
afterEach(async () => {
	cleanup();
	await vi.runAllTimersAsync();
	vi.useRealTimers();
});

const COUNTS = { activePersonnel: 22, trainingRecords: 912, members: 24, archivedPersonnel: 1 };

function makeData(id = 'org-a', destructionCounts: Promise<typeof COUNTS> = Promise.resolve(COUNTS)) {
	return {
		orgId: id,
		orgName: 'Example Organization',
		dangerSettings: { transferOwnershipCandidates: [], destructionCounts }
	} as unknown as ComponentProps<typeof Page>['data'];
}

async function openDelete() {
	await fireEvent.click(screen.getByRole('button', { name: 'Delete unit…' }));
	return screen.getByRole('dialog', { name: 'Delete Example Organization?' });
}

it('enables Delete permanently only once the typed name matches exactly', async () => {
	render(Page, { data: makeData(), form: null, params: { orgId: 'org-a' } });
	const dialog = within(await openDelete());
	const input = dialog.getByRole('textbox', { name: 'Type Example Organization to confirm' });
	const remove = dialog.getByRole('button', { name: 'Delete permanently' }) as HTMLButtonElement;

	for (const partial of ['', 'Example Organ', 'example organization', 'Example Organization Two']) {
		await fireEvent.input(input, { target: { value: partial } });
		expect(remove.disabled).toBe(true);
		expect(input).toHaveAccessibleDescription('Keep typing. It has to match exactly.');
	}

	await fireEvent.input(input, { target: { value: '  Example   Organization ' } });
	expect(remove.disabled).toBe(false);
	expect(input).not.toHaveAccessibleDescription();
	expect(dialog.queryByText('Keep typing. It has to match exactly.')).toBeNull();
});

it('requires a fresh confirmation after an Organization switch, including identical names and A-B-A', async () => {
	const view = render(Page, { data: makeData(), form: null, params: { orgId: 'org-a' } });
	await openDelete();
	await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Example Organization' } });
	await view.rerender({ data: makeData('org-b'), form: null });
	expect(screen.queryByRole('dialog')).toBeNull();
	await openDelete();
	expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
	expect((screen.getByRole('button', { name: 'Delete permanently' }) as HTMLButtonElement).disabled).toBe(true);
	await view.rerender({ data: makeData(), form: null });
	expect(screen.queryByRole('dialog')).toBeNull();
});

async function chooseTransferTarget(name: string | null = null) {
	const data = makeData();
	data.dangerSettings.transferOwnershipCandidates = [
		{ id: 'm-1', userId: 'u-1', email: 'next@example.com', name, membershipRole: 'admin' }
	];
	const view = render(Page, { data, form: null, params: { orgId: 'org-a' } });
	const trigger = document.getElementById('transfer-owner-target')!;
	await fireEvent.pointerDown(trigger, { pointerType: 'mouse', button: 0 });
	await fireEvent.pointerUp(trigger, { pointerType: 'mouse', button: 0 });
	await vi.runAllTimersAsync();
	const label = name ? `${name} (next@example.com)` : 'next@example.com';
	const option = screen.getByRole('option', { name: label });
	await fireEvent.pointerUp(option, { pointerType: 'mouse', button: 0 });
	await fireEvent.click(screen.getByRole('button', { name: 'Transfer' }));
	await vi.runAllTimersAsync();
	const dialog = screen.getByRole('dialog', { name: `Make ${name ?? 'next@example.com'} the Owner?` });
	return { view, data, dialog };
}

it('names the email to type and enables Transfer ownership once it matches, ignoring case', async () => {
	const { dialog } = await chooseTransferTarget();
	const input = within(dialog).getByRole('textbox', { name: 'Type next@example.com to confirm' });
	const transfer = within(dialog).getByRole('button', { name: 'Transfer ownership' }) as HTMLButtonElement;

	for (const partial of ['', 'next@example', 'other@example.com']) {
		await fireEvent.input(input, { target: { value: partial } });
		expect(transfer.disabled).toBe(true);
		expect(input).toHaveAccessibleDescription('Keep typing. It has to match exactly.');
	}

	await fireEvent.input(input, { target: { value: ' Next@Example.com ' } });
	expect(transfer.disabled).toBe(false);
	expect(input).not.toHaveAccessibleDescription();
});
