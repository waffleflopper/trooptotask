import { failureText, liveArguments, ownedWorker, report, until } from '../../live-worker.mjs';

const EXPECTED = '40%';
const VIEWERS = ['dashboardView', 'trainingView'];

function figureAfter(snapshot, heading) {
	const lines = snapshot.split('\n');
	const index = lines.findIndex((line) => line.includes(heading));
	if (index < 0) return null;
	return lines[index + 1]?.match(/StaticText "([^"]*)"/)?.[1] ?? null;
}

const worker = ownedWorker(liveArguments());
const observations = [];
let outcome = 'pass';
let appReady = false;
let reason = null;
try {
	await worker.launch();
	if ((await worker.doctor()).status !== 'PASS') throw new Error('Worker doctor did not pass.');
	await worker.helper('seed', 'dashboard');
	appReady = true;
	for (const role of VIEWERS) {
		const page = await worker.actor(role, 'home');
		const dashboard = await until(
			() => worker.snapshot(page.pageId),
			(text) => /^[\d—]/.test(figureAfter(text, 'heading "TRAINING"') ?? '')
		);
		await worker.navigate(page.pageId, `${page.origin}/org/${page.orgId}/training/reports`);
		const reports = await until(
			() => worker.snapshot(page.pageId),
			(text) => /%$/.test(figureAfter(text, 'heading "Bottom line"') ?? '')
		);
		await worker.save(`${role}-dashboard.txt`, dashboard);
		await worker.save(`${role}-reports.txt`, reports);
		const observed = {
			role,
			dashboard: figureAfter(dashboard, 'heading "TRAINING"'),
			reports: figureAfter(reports, 'heading "Bottom line"')
		};
		observations.push(observed);
		if (observed.dashboard !== EXPECTED || observed.reports !== EXPECTED) outcome = 'fail';
	}
} catch (error) {
	outcome = appReady ? 'fail' : 'blocked';
	reason = failureText(error);
} finally {
	const cleanupFailures = await worker.cleanup();
	await report({
		check: 'dashboard-matches-training-reports',
		expected: `Dashboard Training and Training reports both read ${EXPECTED} for ${VIEWERS.join(' and ')}`,
		outcome,
		reason,
		observations,
		cleanupFailures
	});
}
