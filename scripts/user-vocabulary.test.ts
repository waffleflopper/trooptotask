import { expect, it } from 'vitest';
import { scanUserVocabulary } from './user-vocabulary';

const ROOT = new URL('..', import.meta.url).pathname;

// Copy that still says the old words because another change owns these files. Delete an entry when its file is
// updated; the second test fails on an entry that no longer matches, so this list cannot go stale.
const PENDING: { file: string; text: string }[] = [
	{ file: 'src/features/calendar/components/da6/Da6SetupPage.svelte', text: 'Organization' },
	{
		file: 'src/features/critical-tasks/components/CriticalTasksDefaults.svelte',
		text: "Shared Organization defaults for the task library. A task's own expiration override takes precedence."
	},
	{
		file: 'src/features/critical-tasks/components/IctTaskLibraryPage.svelte',
		text: 'Enter a whole number of months, 1 or more, or leave blank for the Organization default'
	},
	{ file: 'src/features/critical-tasks/contracts.ts', text: 'Task code already exists in this Organization' },
	{
		file: 'src/features/platform-admin/components/inbox/AccessRequestDetail.svelte',
		text: 'The setup link is good for 14 days. Approving does not create an Organization. They do that after setting up their account.'
	},
	{
		file: 'src/features/platform-admin/components/inbox/AccessRequestDetail.svelte',
		text: 'No Organization with a similar name'
	},
	{ file: 'src/features/platform-admin/components/inbox/FeedbackIssueDialog.svelte', text: 'and Organization' },
	{
		file: 'src/features/platform-admin/components/inbox/FeedbackIssueDialog.svelte',
		text: 'Include the Organization name'
	},
	{
		file: 'src/routes/org/[orgId]/critical-tasks/(workspace)/+page.svelte',
		text: 'Contact your organization admin for critical tasks access.'
	}
];

const findings = scanUserVocabulary(ROOT).map(({ file, text }) => ({ file, text }));
const isPending = (finding: { file: string; text: string }) =>
	PENDING.some((entry) => entry.file === finding.file && entry.text === finding.text);

it('says Unit, Evaluations and two-factor wherever a user reads the words', () => {
	expect(findings.filter((finding) => !isPending(finding))).toEqual([]);
});

it('keeps no entry in the pending list once its copy is fixed', () => {
	const stale = PENDING.filter(
		(entry) => !findings.some((finding) => finding.file === entry.file && finding.text === entry.text)
	);
	expect(stale).toEqual([]);
});
