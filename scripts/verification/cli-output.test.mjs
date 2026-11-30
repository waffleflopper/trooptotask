import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { commandArguments, toolArguments, toolOutput, runTool } from './cli-output.mjs';
import { SnapshotFormatter } from '../../node_modules/chrome-devtools-mcp/build/src/formatters/SnapshotFormatter.js';
import { interactByRole } from './browser.mjs';
import { assertWorkerSession, candidateChanges, candidateSnapshot, processIdentity, repository } from './core.mjs';

test('worker flags override the environment and invalid workers fail before a command runs', () => {
	assert.deepEqual(commandArguments(['doctor'], { VERIFY_WORKER: '2' }), { worker: '2', args: ['doctor'] });
	assert.deepEqual(commandArguments(['doctor', '--worker', '1'], { VERIFY_WORKER: '2' }), {
		worker: '1',
		args: ['doctor']
	});
	assert.deepEqual(commandArguments(['doctor'], {}), { worker: '1', args: ['doctor'] });
	for (const input of [
		['doctor', '--worker'],
		['doctor', '--worker', '3']
	])
		assert.throws(() => commandArguments(input, {}), { code: 'WORKER' });
});

test('tool output unwraps all text blocks and saves exactly the printed evidence', async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'verify-output-'));
	try {
		const file = path.join(root, 'evidence/run/snapshot.txt');
		const options = toolArguments(['take_snapshot', '{"pageId":7}', '--text', '--save', file]);
		assert.equal(options.name, 'take_snapshot');
		assert.deepEqual(options.args, { pageId: 7 });
		const result = {
			content: [
				{ type: 'text', text: 'button "Save"' },
				{ type: 'image', data: 'ignored' },
				{ type: 'text', text: 'textbox "Name"' }
			]
		};
		assert.equal(await toolOutput(result, options, path.join(root, 'evidence')), 'button "Save"\ntextbox "Name"');
		assert.equal(await fs.readFile(file, 'utf8'), 'button "Save"\ntextbox "Name"\n');
		await assert.rejects(
			toolOutput({ content: [{ type: 'text', text: 'later' }] }, options, path.join(root, 'evidence')),
			{
				code: 'EVIDENCE_EXISTS'
			}
		);
		assert.equal(await fs.readFile(file, 'utf8'), 'button "Save"\ntextbox "Name"\n');
		assert.equal(
			await toolOutput({ status: 'BLOCKED', code: 'STALE_CANDIDATE' }, { text: true }, root),
			'{\n  "status": "BLOCKED",\n  "code": "STALE_CANDIDATE"\n}'
		);
		await assert.rejects(toolOutput(result, { save: path.join(root, 'outside.txt') }, path.join(root, 'evidence')), {
			code: 'EVIDENCE_PATH'
		});
		assert.throws(() => toolArguments(['take_snapshot', '--save']), { code: 'ARGUMENTS' });
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});

test('role actions use fresh native structured names, including quotes, and refuse ambiguity', async () => {
	let children = [
		{ id: '1_1', role: 'button', name: 'Save" extra words', children: [] },
		{ id: '1_2', role: 'button', name: 'Save', children: [] },
		{ id: '1_3', role: 'button', name: 'Complete Review "ABC"', children: [] }
	];
	const effects = [];
	const call = async (action, args) => {
		if (action === 'take_snapshot') {
			const formatter = new SnapshotFormatter({ root: { id: 'root', role: 'RootWebArea', children } });
			return {
				content: [{ type: 'text', text: formatter.toString() }],
				structuredContent: { snapshot: formatter.toJSON() }
			};
		}
		effects.push({ action, ...args });
	};
	await interactByRole(call, 'click', { pageId: 7, role: 'button', name: 'Save' });
	await interactByRole(call, 'click', { pageId: 7, role: 'button', name: 'Complete Review "ABC"' });
	children = [{ id: '2_1', role: 'textbox', name: 'Name', children: [] }];
	await interactByRole(call, 'fill', { pageId: 7, role: 'textbox', name: 'Name', value: 'Synthetic' });
	assert.deepEqual(effects, [
		{ action: 'click', pageId: 7, uid: '1_2' },
		{ action: 'click', pageId: 7, uid: '1_3' },
		{ action: 'fill', pageId: 7, uid: '2_1', value: 'Synthetic' }
	]);
	for (const names of [[], ['Save', 'Save'], ['Save" extra words']]) {
		children = names.map((name, index) => ({ id: `3_${index}`, role: 'button', name, children: [] }));
		await assert.rejects(interactByRole(call, 'click', { pageId: 7, role: 'button', name: 'Save' }), {
			code: 'LOCATOR'
		});
	}
	assert.equal(effects.length, 3);
});

test('a rejected save path dispatches no tool action', async () => {
	let clicked = false;
	await assert.rejects(
		runTool(
			['click', '{"uid":"1_2","pageId":7}', '--save', '/tmp/not-evidence.txt'],
			async () => {
				clicked = true;
				return { content: [] };
			},
			'/owned/evidence'
		),
		{ code: 'EVIDENCE_PATH' }
	);
	assert.equal(clicked, false);
});

test('candidate changes name edited, deleted and new files and skip ones proven unchanged', async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'verify-paths-'));
	const write = (file, text) => fs.writeFile(path.join(root, file), text);
	try {
		await write('package.json', '{}');
		await write('kept.js', 'export default 1;');
		const launched = (await candidateSnapshot(root, ['package.json', 'kept.js'])).files;
		const verified = new Map();
		const changes = (listed) => candidateChanges(launched, verified, root, listed);
		assert.deepEqual(await changes(['package.json', 'kept.js']), []);
		await write('kept.js', 'export default 1;');
		assert.deepEqual(await changes(['package.json', 'kept.js']), [], 'rewriting identical content stays current');
		await write('kept.js', 'export default 2;');
		await write('added.js', 'export default 3;');
		await fs.unlink(path.join(root, 'package.json'));
		assert.deepEqual(await changes(['package.json', 'kept.js', 'added.js']), ['added.js', 'kept.js', 'package.json']);
		assert.deepEqual(await changes(['kept.js']), ['kept.js', 'package.json'], 'a file dropped from the index');
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});

test('a live launch is distinct from foreign ownership or an ended session', async () => {
	const state = { repository, worker: '2', phase: 'starting', supervisor: await processIdentity(process.pid) };
	await assert.rejects(async () => assertWorkerSession(state, '2'), { code: 'LAUNCH_PENDING' });
	await assert.rejects(async () => assertWorkerSession({ ...state, repository: '/other' }, '2'), { code: 'OWNERSHIP' });
	await assert.rejects(async () => assertWorkerSession({ ...state, phase: 'cleaned' }, '2'), { code: 'OWNERSHIP' });
	await assert.doesNotReject(async () => assertWorkerSession({ ...state, phase: 'running', controlPort: 43000 }, '2'));
});

test('launcher identity reports pending before the supervisor registers', async () => {
	const session = await fs.mkdtemp(path.join(os.tmpdir(), 'verify-launch-'));
	try {
		await fs.writeFile(
			path.join(session, 'launcher.json'),
			JSON.stringify({ identity: await processIdentity(process.pid) })
		);
		await assert.rejects(
			async () => assertWorkerSession({ repository, worker: '2', phase: 'starting' }, '2', session),
			{
				code: 'LAUNCH_PENDING'
			}
		);
	} finally {
		await fs.rm(session, { recursive: true, force: true });
	}
});

test('an interrupted launch directs cleanup instead of waiting for a dead or replaced process', async () => {
	const session = await fs.mkdtemp(path.join(os.tmpdir(), 'verify-launch-'));
	const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
	try {
		await once(child, 'spawn');
		const identity = await processIdentity(child.pid);
		const exited = once(child, 'exit');
		child.kill('SIGKILL');
		await exited;
		const current = await processIdentity(process.pid);
		for (const supervisor of [identity, { ...current, start: 'replaced' }, { ...current, command: 'replaced' }]) {
			await fs.writeFile(path.join(session, 'launcher.json'), JSON.stringify({ identity: supervisor }));
			for (const state of [
				{ repository, worker: '2', phase: 'starting', supervisor },
				{ repository, worker: '2', phase: 'starting' }
			])
				await assert.rejects(
					async () => assertWorkerSession(state, '2', session),
					(error) => {
						assert.equal(error.code, 'LAUNCH_EXITED');
						assert.match(error.message, /cleanup --worker 2/);
						return true;
					}
				);
		}
		await fs.unlink(path.join(session, 'launcher.json'));
		await assert.rejects(
			async () => assertWorkerSession({ repository, worker: '2', phase: 'starting' }, '2', session),
			{
				code: 'LAUNCH_EXITED'
			}
		);
	} finally {
		if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
		await fs.rm(session, { recursive: true, force: true });
	}
});
