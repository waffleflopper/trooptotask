#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const PURGE_SUBJECT = '^test: purge low-signal tests';
const EXEMPT = /\.(?:contract|invariants)\.test\.ts$/;
const BROWSER_ENVIRONMENT = /@vitest-environment (?:happy-dom|jsdom)\b/;
const ADDED_CASE = /^\+\s*(?:it|test)(?:\.\w+)*(?:<[^>]*>)?(?:\(.*\))?\(/;
const BATCH_SIZE = { browser: 10, node: 25 };

const git = (...args) =>
	execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })
		.split('\n')
		.filter(Boolean);

function lastPurge() {
	return git('log', '-1', '--format=%H', '-E', `--grep=${PURGE_SUBJECT}`, 'HEAD')[0];
}

function filesThatGainedCases(base) {
	const files = new Set();
	let current = null;
	for (const line of git('diff', '-U0', '--diff-filter=AM', base, 'HEAD', '--', 'src/*.test.ts', 'scripts/*.test.ts')) {
		if (line.startsWith('+++ ')) current = line.slice(6);
		else if (current && ADDED_CASE.test(line)) files.add(current);
	}
	return [...files];
}

function chunk(files, size) {
	const batches = [];
	for (let i = 0; i < files.length; i += size) batches.push(files.slice(i, i + size));
	return batches;
}

function scope(since) {
	const base = since === 'all' ? null : (since ?? lastPurge());
	if (since !== 'all' && !base) throw new Error('No purge commit found. Pass a ref or "all".');
	const candidates = base ? filesThatGainedCases(base) : git('ls-files', '--', 'src', 'scripts');
	const files = candidates.filter((file) => file.endsWith('.test.ts') && !EXEMPT.test(file) && existsSync(file));
	const browser = files.filter((file) => BROWSER_ENVIRONMENT.test(readFileSync(file, 'utf8')));
	const node = files.filter((file) => !browser.includes(file));
	return {
		base: base ?? 'all',
		files: files.length,
		browserFiles: browser.length,
		batches: [...chunk(browser, BATCH_SIZE.browser), ...chunk(node, BATCH_SIZE.node)]
	};
}

function staleReferences() {
	const tracked = git('ls-files').filter((file) => existsSync(file));
	const basenames = new Set(tracked.map((file) => path.basename(file)));
	const resolves = (ref) =>
		ref.includes('/')
			? tracked.some((file) => file === ref || file.endsWith(`/${ref.replace(/^\.\//, '')}`))
			: basenames.has(ref);
	const sources = tracked.filter(
		(file) => /\.(?:md|ya?ml|json|mjs|ts|svelte|py)$/.test(file) && !/\.test\.\w+$/.test(file)
	);
	const reference = /[\w./[\]()$-]+\.test(?:\.svelte)?\.(?:ts|mjs)\b/g;
	const stale = [];
	for (const file of sources) {
		readFileSync(file, 'utf8')
			.split('\n')
			.forEach((line, index) => {
				for (const [ref] of line.matchAll(reference)) {
					if (ref.includes('*') || path.basename(ref).startsWith('.') || resolves(ref)) continue;
					stale.push(`${file}:${index + 1} ${ref}`);
				}
			});
	}
	return stale;
}

const [command, argument] = process.argv.slice(2);
if (command === 'scope') {
	console.log(JSON.stringify(scope(argument)));
} else if (command === 'refs') {
	const stale = staleReferences();
	console.log(stale.join('\n') || 'No stale test references.');
	process.exitCode = stale.length ? 1 : 0;
} else {
	console.error('Usage: purge.mjs scope [all|<ref>] | purge.mjs refs');
	process.exitCode = 2;
}
