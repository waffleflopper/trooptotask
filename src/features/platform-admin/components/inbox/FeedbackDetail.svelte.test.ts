// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { FeedbackReply, FeedbackStaffCommand, FeedbackStaffDetail } from '$features/feedback/contracts';
import type { InboxDetailOf } from '../../inboxTypes';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => {} }), applyAction: vi.fn() }));

import FeedbackDetail from './FeedbackDetail.svelte';
import SuspendModal from '../SuspendModal.svelte';
import TransferOwnershipModal from '../TransferOwnershipModal.svelte';
import { pressEscape } from '$lib/test-support/dialogDismissal';

const ID = '11111111-1111-4111-8111-111111111111';
const ISSUE = { issueNumber: 42, issueUrl: 'https://github.com/waffleflopper/trooptotask/issues/42' };

const inboxDetail = (overrides: Partial<InboxDetailOf<'feedback'>> = {}): InboxDetailOf<'feedback'> => ({
	kind: 'feedback',
	id: ID,
	category: 'bug',
	message: 'Leave that crosses into November will not save',
	pageUrl: '/org/hhc/calendar',
	pageSection: 'Calendar',
	person: 'CPT Oduya',
	organizationName: 'HHC, 1-8 CAV',
	status: 'new',
	receivedAt: '2026-10-23T02:40:00Z',
	closedAt: null,
	...overrides
});

const reply = (id: string, body: string, sentAt: string): FeedbackReply => ({
	id,
	feedbackId: ID,
	body,
	author: 'operator',
	sentBy: 'operator',
	sentAt
});

const staffDetail = (overrides: Partial<FeedbackStaffDetail> = {}): FeedbackStaffDetail => ({
	id: ID,
	category: 'bug',
	message: 'Leave that crosses into November will not save',
	pageUrl: '/org/hhc/calendar',
	status: 'new',
	createdAt: '2026-10-23T02:40:00Z',
	replies: [],
	userId: 'reporter',
	userEmail: 'oduya@example.test',
	organizationId: 'org-1',
	organizationName: 'HHC, 1-8 CAV',
	pageSection: 'Calendar',
	staffNotes: [],
	issue: null,
	issuePrefill: {
		title: 'Leave that crosses into November will not save',
		description: 'Leave that crosses into November will not save\n\nCategory: bug\nSection: Calendar',
		labels: ['bug', 'user-feedback'],
		includeOrganization: false
	},
	...overrides
});

interface Call {
	method: string;
	command: FeedbackStaffCommand | null;
	respond: (response: Response) => void;
}

let stored: FeedbackStaffDetail;
let calls: Call[];
let commandResult: (command: FeedbackStaffCommand) => Response;
let holdCommands: boolean;

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
	stored = staffDetail();
	calls = [];
	holdCommands = false;
	commandResult = () => ok({ status: 'noteSaved' });
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init?: RequestInit) => {
			expect(url).toBe(`/admin/api/feedback/${ID}`);
			if (!init?.method || init.method === 'GET') {
				return ok({ status: 'ok', detail: stored });
			}
			const command = JSON.parse(String(init.body)) as FeedbackStaffCommand;
			if (!holdCommands) return commandResult(command);
			return new Promise<Response>((resolve) => {
				calls.push({ method: init.method!, command, respond: resolve });
			});
		})
	);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function mount(overrides: Partial<InboxDetailOf<'feedback'>> = {}, onChanged = vi.fn()) {
	const view = render(FeedbackDetail, { props: { detail: inboxDetail(overrides), onChanged } });
	return { view, onChanged };
}

const posted = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'POST');
const postedCommands = () => posted().map(([, init]) => JSON.parse(String(init!.body)) as FeedbackStaffCommand);

describe('Feedback detail', () => {
	it('sends a trimmed reply, clears the draft and asks the Inbox to refresh only after the server confirms', async () => {
		const { onChanged } = mount();
		const composer = (await screen.findByLabelText(/^Reply to/)) as HTMLTextAreaElement;
		holdCommands = true;
		await fireEvent.input(composer, { target: { value: '  We can reproduce this.  ' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

		await waitFor(() => expect(calls).toHaveLength(1));
		expect(calls[0].command).toEqual({ kind: 'reply', body: 'We can reproduce this.' });
		expect(composer.readOnly).toBe(true);
		expect(onChanged).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Reply and close' }));
		expect(calls).toHaveLength(1);

		stored = staffDetail({
			status: 'reviewed',
			replies: [reply('r1', 'We can reproduce this.', '2026-10-24T01:00:00Z')]
		});
		await act(() => calls[0].respond(ok({ status: 'replied', reply: stored.replies[0], feedbackStatus: 'reviewed' })));

		await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
		expect(composer.value).toBe('');
		expect(composer.readOnly).toBe(false);
		const thread = await screen.findByRole('list', { name: 'Replies' });
		expect(within(thread).getByText('We can reproduce this.')).toBeTruthy();
	});

	it('Reply and close sends its own command', async () => {
		commandResult = () =>
			ok({ status: 'replied', reply: reply('r1', 'Fixed.', '2026-10-24T01:00:00Z'), feedbackStatus: 'resolved' });
		const { onChanged } = mount();
		await fireEvent.input(await screen.findByLabelText(/^Reply to/), { target: { value: 'Fixed.' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Reply and close' }));

		await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
		expect(postedCommands()).toEqual([{ kind: 'replyAndClose', body: 'Fixed.' }]);
	});
});

describe('Make it a GitHub issue', () => {
	async function openDialog() {
		await fireEvent.click(await screen.findByRole('button', { name: 'Make it a GitHub issue' }));
		return screen.findByRole('dialog');
	}

	it('prefills the draft without identity and creates it with the Unit left out by default', async () => {
		commandResult = () => ok({ status: 'issueCreated', issue: ISSUE });
		mount();
		const dialog = await openDialog();

		expect((within(dialog).getByLabelText('Title') as HTMLInputElement).value).toBe(stored.issuePrefill.title);
		expect((within(dialog).getByLabelText('Description') as HTMLTextAreaElement).value).toBe(
			stored.issuePrefill.description
		);
		expect(within(dialog).getByText('bug')).toBeTruthy();
		expect(within(dialog).getByText('user-feedback')).toBeTruthy();
		expect(dialog.textContent).not.toContain('oduya@example.test');
		expect(
			(within(dialog).getByRole('checkbox', { name: 'Include the Unit name' }) as HTMLElement).getAttribute(
				'aria-checked'
			)
		).toBe('false');

		stored = staffDetail({ issue: ISSUE });
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Create issue' }));

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(postedCommands()).toEqual([
			{
				kind: 'makeGitHubIssue',
				title: stored.issuePrefill.title,
				description: stored.issuePrefill.description,
				includeOrganization: false
			}
		]);
		const link = await screen.findByRole('link', { name: 'GitHub issue #42' });
		expect(link.getAttribute('href')).toBe(ISSUE.issueUrl);
		expect(screen.queryByRole('button', { name: 'Make it a GitHub issue' })).toBeNull();
	});
});

// The account dialogs' cases live here because the browser-environment file budget is full.
describe('Suspend and Transfer ownership dialogs, leaving them', () => {
	const suspend = (onClose: () => void) =>
		render(SuspendModal, {
			props: {
				type: 'user',
				targetId: 'user-1',
				targetName: 'CPT Oduya',
				isSuspended: false,
				onClose,
				onComplete: vi.fn(),
				onReload: vi.fn()
			}
		});
	const transfer = (onClose: () => void) =>
		render(TransferOwnershipModal, {
			props: {
				orgId: 'org-1',
				orgName: 'HHC',
				members: [{ userId: 'user-2', email: 'next@example.test', role: 'admin' }],
				onClose,
				onComplete: vi.fn(),
				onReload: vi.fn()
			}
		});

	it.each([
		['Suspend', suspend, 'Reason (optional)'],
		['Transfer ownership', transfer, 'Type HHC to confirm']
	])('%s closes on Escape untouched and keeps what was typed', async (_name, open, field) => {
		const closedUntouched = vi.fn();
		open(closedUntouched);
		await pressEscape();
		expect(closedUntouched).toHaveBeenCalledOnce();
		cleanup();

		const onClose = vi.fn();
		open(onClose);
		await fireEvent.input(screen.getByLabelText(field), { target: { value: 'H' } });
		await pressEscape();

		expect(onClose).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).toHaveBeenCalledOnce();
	});
});
