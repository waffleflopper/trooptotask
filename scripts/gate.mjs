import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { availableParallelism, freemem } from 'node:os';
import manifest from '../package.json' with { type: 'json' };

const { scripts } = manifest;
const failures = [];

async function run(command) {
	const start = performance.now();
	const passed = await new Promise((resolve) => {
		const child = spawn(command, { shell: true, stdio: 'inherit' });
		child.on('error', (error) => {
			console.error(error);
			resolve(false);
		});
		child.on('close', (code) => resolve(code === 0));
	});
	console.log(`[gate] ${passed ? 'PASS' : 'FAIL'} ${command} (${((performance.now() - start) / 1000).toFixed(1)}s)`);
	if (!passed) failures.push(command);
	return passed;
}

function formatCommand() {
	if (process.env.CI) return scripts['format:check'];
	const key = createHash('sha256').update(readFileSync('package-lock.json')).digest('hex');
	return `${scripts['format:check']} --cache --cache-strategy content --cache-location node_modules/.cache/prettier/${key}`;
}

const sync = 'svelte-kit sync';
const checks = [scripts.check, scripts.lint, scripts.knip]
	.flatMap((script) => script.split(' && '))
	.filter((step) => step !== sync);
if (!(await run(sync))) {
	console.error('[gate] Blocked by failed sync:', checks.join(', '));
	checks.length = 0;
}
checks.push(formatCommand(), scripts['governance:check']);
const memory = process.availableMemory() || freemem();
const workers = Math.max(
	1,
	Math.min(checks.length, Math.floor(availableParallelism() / 2), Math.floor(memory / (4 * 1024 ** 3)))
);
console.log(`[gate] Running up to ${workers} static checks at once`);
async function worker() {
	while (checks.length) await run(checks.shift());
}
await Promise.all(Array.from({ length: workers }, worker));
await run(scripts.test);
if (failures.length) {
	console.error(`[gate] Failed: ${failures.join(', ')}`);
	process.exitCode = 1;
}
