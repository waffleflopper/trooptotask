import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';

const run = promisify(execFile);
export const PASS = 0;
export const FAIL = 1;
export const BLOCKED = 2;

export function liveArguments() {
	const { values } = parseArgs({
		options: { checkout: { type: 'string' }, worker: { type: 'string' }, evidence: { type: 'string' } }
	});
	if (!values.checkout || !['1', '2'].includes(values.worker ?? '') || !values.evidence) {
		throw new Error('Usage: --checkout DIR --worker 1|2 --evidence DIR');
	}
	return values;
}

export function ownedWorker({ checkout, worker, evidence }) {
	const command = async (file, args) => {
		const { stdout } = await run(file, args, { cwd: checkout, maxBuffer: 64 * 1024 * 1024, timeout: 600_000 });
		return stdout;
	};
	const verify = (...args) => command('npm', ['run', '--silent', 'verify:app', '--', ...args, '--worker', worker]);
	const helper = (...args) =>
		command('node', ['.agents/skills/verify-trooptotask/helpers/control.mjs', '--worker', worker, ...args]);
	const json = async (promise) => JSON.parse(await promise);

	return {
		verify,
		helper,
		launch: () => json(verify('launch')),
		doctor: () => json(verify('doctor')),
		actor: (role, destination) => json(helper('actor', role, destination)),
		navigate: (pageId, url) => verify('tool', 'navigate_page', JSON.stringify({ pageId, type: 'url', url })),
		snapshot: (pageId) => verify('tool', 'take_snapshot', JSON.stringify({ pageId }), '--text'),
		async save(name, text) {
			await mkdir(evidence, { recursive: true });
			await writeFile(join(evidence, name), text);
		},
		async cleanup() {
			const stop = () => verify('cleanup');
			const steps = { cleanSeeds: () => helper('clean-seeds'), stop: () => stop().catch(stop) };
			const failures = [];
			for (const [name, step] of Object.entries(steps)) {
				await step().catch((error) => failures.push(`${name}: ${failureText(error)}`));
			}
			return failures;
		}
	};
}

export function failureText(error) {
	const output = `${error.stdout ?? ''}\n${error.stderr ?? ''}`.trim();
	return (output || error.message).slice(-500);
}

export async function until(read, accept, { attempts = 15, delayMs = 2000 } = {}) {
	let last;
	for (let attempt = 0; attempt < attempts; attempt++) {
		last = await read();
		if (accept(last)) return last;
		await new Promise((resolve) => setTimeout(resolve, delayMs));
	}
	return last;
}

export async function report(result) {
	if (result.outcome === 'pass' && result.cleanupFailures?.length) {
		result.outcome = 'blocked';
		result.reason = 'The check passed but cleanup failed. Run cleanup for this worker in the scoring checkout.';
	}
	process.stdout.write(`${JSON.stringify(result, null, '\t')}\n`);
	process.exitCode = result.outcome === 'pass' ? PASS : result.outcome === 'fail' ? FAIL : BLOCKED;
}
