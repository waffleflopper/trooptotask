import { failureText, liveArguments, ownedWorker, report, until } from '../../live-worker.mjs';

const ROW = /Verification Staff Duty days? unfilled/;
const NEXT_ROW = /StaticText "(UNFILLED|STALLED|DUE SOON|LEAVING|ON DUTY)"/;
const FILL = /button "Fill \d+ days?"/;
const CANCEL = /button "Cancel"/;
const SUBMIT = /button "Assign all (\d+)"(.*)/;
const DAY = /button "[^"]*, swap"(.*)/;
const RETRY = /button "(Try again|Retry[^"]*)"(.*)/;
const SETTLE_MS = 8000;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const enabled = (attributes) => !/\bdisabled\b/.test(attributes);

function staffRow(snapshot) {
	const lines = snapshot.split('\n');
	const start = lines.findIndex((line) => ROW.test(line));
	if (start < 0) return [];
	const rest = lines.slice(start);
	const end = rest.findIndex((line) => NEXT_ROW.test(line));
	return end < 0 ? rest : rest.slice(0, end);
}

function fillState(snapshot) {
	const row = staffRow(snapshot);
	const submit = row.map((line) => line.match(SUBMIT)).find(Boolean);
	const days = row.map((line) => line.match(DAY)).filter(Boolean);
	return {
		open: Boolean(submit),
		submitDays: submit ? Number(submit[1]) : null,
		submitEnabled: submit ? enabled(submit[2]) : false,
		editableDays: days.filter((day) => enabled(day[1])).length,
		retryOffered: row.some((line) => enabled(line.match(RETRY)?.[2] ?? 'disabled'))
	};
}

const previewReady = (text) => fillState(text).submitEnabled && fillState(text).submitDays > 0;
const answered = (text) => previewReady(text) || fillState(text).retryOffered;

function must(condition, message) {
	if (!condition) throw new Error(message);
}

const worker = ownedWorker(liveArguments());
const tool = (name, args) => worker.verify('tool', name, JSON.stringify(args));
const observations = {};
const violations = [];
let armedPage = null;
let outcome = 'pass';
let appReady = false;
let reason = null;

function expect(condition, requirement) {
	if (!condition) violations.push(requirement);
}

async function look(pageId, accept) {
	await tool('select_page', { pageId });
	return until(() => worker.snapshot(pageId), accept, { delayMs: 1000 });
}

async function press(pageId, pattern, { inRow = true } = {}) {
	const snapshot = await worker.snapshot(pageId);
	const lines = inRow ? staffRow(snapshot) : snapshot.split('\n');
	const uid = lines.find((line) => pattern.test(line))?.match(/uid=(\S+)/)?.[1];
	must(uid, `No control matching ${pattern} on page ${pageId}.`);
	await tool('click', { pageId, uid });
}

async function openFill(pageId, accept) {
	const closed = await look(pageId, (text) => staffRow(text).some((line) => FILL.test(line)));
	must(
		staffRow(closed).some((line) => FILL.test(line)),
		'The Staff Duty row offered no Fill action.'
	);
	await press(pageId, FILL);
	return look(pageId, accept);
}

async function dismissOwnerSetup(pageId) {
	const arrived = await look(pageId, (text) => /dialog "Finish setting up/.test(text) || ROW.test(text));
	if (!/dialog "Finish setting up/.test(arrived)) return;
	await press(pageId, /button "Not now"/, { inRow: false });
	await look(pageId, (text) => /button "Remind me tomorrow"/.test(text));
	await press(pageId, /button "Remind me tomorrow"/, { inRow: false });
	await look(pageId, (text) => !/dialog "Finish setting up/.test(text));
}

async function armFailingRead(pageId) {
	armedPage = pageId;
	await worker.helper('network', 'arm-fail', String(pageId), 'calendar-range');
}

async function reads(pageId) {
	const { calls } = JSON.parse(await worker.helper('network', 'state', String(pageId)));
	return calls.map((call) => call.status);
}

async function restoreReads() {
	if (armedPage === null) return;
	await worker.helper('network', 'restore', String(armedPage));
	armedPage = null;
}

async function assignments(typeId) {
	const { rows } = JSON.parse(await worker.helper('rows', 'daily_assignments', 'orgA', 'assignment_type_id', typeId));
	return rows.map((row) => `${row.date} ${row.assignee_id} ${row.source}`).sort();
}

const added = (before, after) => after.filter((row) => !before.includes(row));

try {
	await worker.launch();
	must((await worker.doctor()).status === 'PASS', 'Worker doctor did not pass.');
	await worker.helper('seed', 'dashboard');
	appReady = true;
	const typeId = JSON.parse(await worker.helper('fixture')).ids.typePersonnel;

	const member = (await worker.actor('calendarOperate', 'home')).pageId;
	await tool('resize_page', { pageId: member, width: 1280, height: 900 });
	const preview = await openFill(member, previewReady);
	await worker.save('member-preview.txt', preview);
	must(previewReady(preview), 'The member never got a fillable roster preview.');

	const colleague = (await worker.actor('orgOwner', 'home')).pageId;
	await tool('resize_page', { pageId: colleague, width: 1280, height: 900 });
	await dismissOwnerSetup(colleague);
	const colleaguePreview = await openFill(colleague, previewReady);
	must(previewReady(colleaguePreview), 'The second actor never got a fillable roster preview.');
	const seeded = await assignments(typeId);
	const lastDay = staffRow(colleaguePreview).findLast((line) => DAY.test(line));
	await tool('click', { pageId: colleague, uid: lastDay.match(/uid=(\S+)/)[1] });
	await look(colleague, (text) => /combobox "Find person"/.test(text));
	await worker.helper('fill', String(colleague), 'combobox', 'Find person', 'Able');
	await tool('press_key', { pageId: colleague, key: 'Enter' });
	const baseline = await until(
		() => assignments(typeId),
		(rows) => added(seeded, rows).length > 0,
		{ delayMs: 1000 }
	);
	must(added(seeded, baseline).length === 1, 'The second actor did not change exactly one day of the roster.');
	observations.secondActorSaved = added(seeded, baseline);
	const writes = (rows) => ({ savedRows: added(baseline, rows), removedRows: added(rows, baseline) });
	const untouched = (state) => state.savedRows.length === 0 && state.removedRows.length === 0;

	await look(member, previewReady);
	await armFailingRead(member);
	await press(member, SUBMIT);
	await look(member, (text) => !previewReady(text) || !fillState(text).open);
	await pause(SETTLE_MS);
	const refused = await worker.snapshot(member);
	await worker.save('member-refused.txt', refused);
	observations.afterRefusal = {
		...fillState(refused),
		readStatuses: await reads(member),
		...writes(await assignments(typeId))
	};
	const { afterRefusal } = observations;
	expect(untouched(afterRefusal), 'A fill refused for a changed roster changes no assignment.');
	expect(afterRefusal.readStatuses.includes(503), 'The refused fill tries to read the latest assignments.');
	expect(!afterRefusal.submitEnabled, 'Submission is blocked while the latest assignments cannot be read.');
	expect(afterRefusal.editableDays === 0, 'Day edits are blocked while the latest assignments cannot be read.');
	expect(afterRefusal.retryOffered, 'A retry is offered after the read fails.');

	await restoreReads();
	await press(member, CANCEL);
	const closed = await look(member, (text) => !fillState(text).open);
	must(!fillState(closed).open, 'Cancel did not close the fill.');
	await armFailingRead(member);
	await openFill(member, answered);
	await pause(SETTLE_MS);
	const reopened = await worker.snapshot(member);
	await worker.save('member-reopened.txt', reopened);
	observations.afterReopen = {
		...fillState(reopened),
		readStatuses: await reads(member),
		...writes(await assignments(typeId))
	};
	const { afterReopen } = observations;
	expect(afterReopen.open, 'The fill can be reopened.');
	expect(
		afterReopen.readStatuses.length === 1 && afterReopen.readStatuses[0] === 503,
		'Reopening the fill makes exactly one automatic assignments read, which fails, and does not poll.'
	);
	expect(!afterReopen.submitEnabled, 'Submission stays blocked after closing and reopening while the read fails.');
	expect(afterReopen.editableDays === 0, 'Day edits stay blocked after closing and reopening while the read fails.');
	expect(afterReopen.retryOffered, 'A manual retry is offered after the automatic attempt fails.');
	expect(untouched(afterReopen), 'Reopening the fill changes no assignment.');

	if (afterReopen.submitEnabled) {
		await press(member, SUBMIT);
		const saved = await until(
			() => assignments(typeId),
			(rows) => added(baseline, rows).length > 0,
			{ attempts: 10, delayMs: 1000 }
		);
		observations.submittedWithoutFreshRead = {
			readStatuses: await reads(member),
			...writes(saved)
		};
		expect(
			untouched(observations.submittedWithoutFreshRead),
			'No picks can be saved before the latest assignments have been read.'
		);
	}

	await restoreReads();
	if (!afterReopen.submitEnabled && afterReopen.retryOffered) {
		await press(member, RETRY);
		await look(member, previewReady);
		await pause(SETTLE_MS / 2);
		const recovered = await worker.snapshot(member);
		await worker.save('member-recovered.txt', recovered);
		observations.afterRetry = {
			...fillState(recovered),
			...writes(await assignments(typeId))
		};
		expect(previewReady(recovered), 'A successful retry shows a revised preview that can be confirmed.');
		expect(untouched(observations.afterRetry), 'A successful retry changes no assignment by itself.');
		if (previewReady(recovered)) {
			await press(member, SUBMIT);
			const previewed = observations.afterRetry.submitDays;
			const confirmed = await until(
				() => assignments(typeId),
				(rows) => added(baseline, rows).length >= previewed,
				{ delayMs: 1000 }
			);
			observations.afterConfirmation = { previewed, ...writes(confirmed) };
			expect(
				previewed > 0 && observations.afterConfirmation.savedRows.length === previewed,
				'Confirming the revised preview saves every previewed day.'
			);
			expect(
				observations.afterConfirmation.removedRows.length === 0,
				'Confirming the revised preview keeps every assignment saved before it.'
			);
		}
	}
	if (violations.length > 0) outcome = 'fail';
} catch (error) {
	outcome = violations.length > 0 || appReady ? 'fail' : 'blocked';
	reason = failureText(error);
} finally {
	const restoreFailures = await restoreReads().then(
		() => [],
		(error) => [`restoreReads: ${failureText(error)}`]
	);
	const cleanupFailures = [...restoreFailures, ...(await worker.cleanup())];
	await report({
		check: 'duty-roster-conflict-recovery',
		expected:
			'After a refused Dashboard fill and a failing assignments read, the fill stays blocked with a retry, including after close and reopen (one automatic read). Nothing saves until a read succeeds and the member confirms again.',
		outcome,
		reason,
		violations,
		observations,
		cleanupFailures
	});
}
