import fs from 'node:fs/promises';
import path from 'node:path';
import { execute, repository } from './core.mjs';

export const featureDirectory = path.join(repository, '.agents/skills/verify-trooptotask/features');
const notUserFacing = new RegExp(
	[
		String.raw`(^|/)[^/]*\.(test|spec)\.[^/]+$`,
		String.raw`\.test-support(\.server)?\.ts$`,
		String.raw`/test-support/`,
		String.raw`^src/(tests|lib/test[^/]*)/`,
		String.raw`(testHelper|TestContexts)\.ts$`,
		String.raw`[a-z]Test(Double|View|Harness)?\.svelte$`,
		String.raw`(^|/)inMemory[^/]*\.ts$`,
		String.raw`\.d\.ts$`,
		String.raw`^src/lib/server/database\.types\.ts$`,
		String.raw`^(docs|scripts|\.agents|\.github|\.depot|supabase/tests)/`,
		String.raw`^(eslint\.config\.js|vitest\.config\.ts|\.prettier(rc|ignore)|\.gitignore|\.mcp\.json)$`,
		String.raw`\.md$`
	].join('|')
);
const sourceExtension = /\.(ts|js|svelte)$/;

export function globPattern(glob) {
	const literal = (text) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
	const segment = (part) => part.split('*').map(literal).join('[^/]*');
	const body = glob
		.split('**/')
		.map((part) => part.split('**').map(segment).join('.*'))
		.join('(?:.*/)?');
	return new RegExp(`^${body}$`);
}

export function parseFeature(name, text) {
	const header = /^---\n([\s\S]*?)\n---\n/.exec(text);
	const title = /^# (.+)$/m.exec(text)?.[1] ?? name;
	const lists = { covers: [], fallback: [] };
	let area = null;
	let list = null;
	for (const line of header?.[1].split('\n') ?? []) {
		const item = /^\s+-\s+(\S+)\s*$/.exec(line);
		const key = /^(\w+):\s*(\S*)\s*$/.exec(line);
		if (item) list?.push({ glob: item[1], pattern: globPattern(item[1]) });
		else if (key) {
			if (key[1] === 'area') area = key[2] || null;
			list = lists[key[1]] ?? null;
		}
	}
	return { name, title, area, ...lists };
}

export async function readFeatures(directory = featureDirectory) {
	const names = (await fs.readdir(directory)).filter((name) => name.endsWith('.md') && name !== 'README.md').sort();
	return Promise.all(
		names.map(async (name) => parseFeature(name, await fs.readFile(path.join(directory, name), 'utf8')))
	);
}

export function claimants(features, file) {
	const matching = (key) => features.filter((feature) => feature[key].some(({ pattern }) => pattern.test(file)));
	const covering = matching('covers');
	return covering.length ? covering : matching('fallback');
}

const importSpecifier =
	/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
export function resolveImport(from, specifier, known) {
	let base;
	if (specifier === '$lib' || specifier.startsWith('$lib/')) base = 'src/lib' + specifier.slice(4);
	else if (specifier.startsWith('$features/')) base = 'src/features' + specifier.slice(9);
	else if (specifier.startsWith('.')) base = path.posix.join(path.posix.dirname(from), specifier);
	else return null;
	for (const candidate of [base, `${base}.ts`, `${base}.js`, `${base}.svelte`, `${base}/index.ts`, `${base}/index.js`])
		if (known.has(candidate)) return candidate;
	return known.has(base.replace(/\.js$/, '.ts')) ? base.replace(/\.js$/, '.ts') : null;
}
export async function importers(files, read = (file) => fs.readFile(path.join(repository, file), 'utf8')) {
	const known = new Set(files);
	const graph = new Map();
	for (const file of files) {
		for (const match of (await read(file)).matchAll(importSpecifier)) {
			const target = resolveImport(file, match[1] ?? match[2] ?? match[3], known);
			if (target) (graph.get(target) ?? graph.set(target, new Set()).get(target)).add(file);
		}
	}
	return graph;
}

export function reachedClaims(file, graph, claimed) {
	const found = new Map();
	const seen = new Set([file]);
	const queue = [file];
	while (queue.length) {
		for (const importer of graph.get(queue.shift()) ?? []) {
			if (seen.has(importer)) continue;
			seen.add(importer);
			const owners = claimed(importer);
			if (owners.length) for (const owner of owners) found.set(owner, found.get(owner) ?? importer);
			else queue.push(importer);
		}
	}
	return found;
}

const names = (feature, term) =>
	feature.area === term || feature.name.slice(0, -3) === term || feature.name.startsWith(`${term}-`);
export function selectAreas(features, terms) {
	const wanted = terms.map((term) => term.toLowerCase().replace(/\.md$/, ''));
	return {
		chosen: features.filter((feature) => wanted.some((term) => names(feature, term))),
		unknown: terms.filter((_, index) => !features.some((feature) => names(feature, wanted[index])))
	};
}

export function planChanges(features, changed, graph) {
	const reasons = new Map();
	const add = (feature, reason) => (reasons.get(feature) ?? reasons.set(feature, []).get(feature)).push(reason);
	const notUser = [];
	const unclaimed = [];
	const claimed = (file) => claimants(features, file);
	for (const file of changed) {
		const owners = notUserFacing.test(file) ? null : claimed(file);
		if (!owners) notUser.push(file);
		else if (owners.length) for (const owner of owners) add(owner, file);
		else if (file.startsWith('src/') && sourceExtension.test(file) && graph) {
			const reached = reachedClaims(file, graph, claimed);
			if (reached.size) for (const [owner, via] of reached) add(owner, `${file} via ${via}`);
			else unclaimed.push(file);
		} else unclaimed.push(file);
	}
	return { reasons, notUserFacing: notUser, unclaimed };
}

async function gitLines(args) {
	const { stdout } = await execute('git', args, { cwd: repository, maxBuffer: 64 * 1024 * 1024 });
	return stdout.split('\n').filter(Boolean);
}
export async function changedFiles(base) {
	const [mergeBase] = await gitLines(['merge-base', base, 'HEAD']);
	return [
		...new Set([
			...(await gitLines(['diff', '--name-only', mergeBase])),
			...(await gitLines(['ls-files', '--others', '--exclude-standard']))
		])
	].sort();
}

const recipe = (feature, because) => ({
	recipe: `.agents/skills/verify-trooptotask/features/${feature.name}`,
	title: feature.title,
	area: feature.area,
	...(because ? { because } : {})
});

/**
 * `plan [--base REF] [AREA | RECIPE | PATH ...]`: the recipes a change needs. A term naming an area, a recipe or a
 * recipe prefix selects those recipes; any other term with a `/` or `.` is a changed path. With no paths, the change
 * is the checkout's diff from its merge base with REF (default main), untracked files included.
 */
export async function plan(args) {
	const options = [...args];
	const baseIndex = options.indexOf('--base');
	const base = baseIndex < 0 ? 'main' : options.splice(baseIndex, 2)[1];
	const features = await readFeatures();
	const { chosen, unknown } = selectAreas(features, options);
	const paths = unknown.filter((term) => /[/.]/.test(term));
	const unnamed = unknown.filter((term) => !paths.includes(term));
	if (unnamed.length)
		return {
			status: 'BLOCKED',
			code: 'UNKNOWN_AREA',
			message: `No recipe or area named ${unnamed.join(', ')}.`,
			areas: [...new Set(features.map((feature) => feature.area))].sort()
		};
	if (chosen.length && !paths.length) return { status: 'PASS', recipes: chosen.map((feature) => recipe(feature)) };
	const changed = paths.length ? paths : await changedFiles(base);
	const sources = (await gitLines(['ls-files', '--cached', '--others', '--exclude-standard', 'src'])).filter(
		(file) => sourceExtension.test(file) && !notUserFacing.test(file)
	);
	const { reasons, notUserFacing: skipped, unclaimed } = planChanges(features, changed, await importers(sources));
	for (const feature of chosen) reasons.set(feature, [...(reasons.get(feature) ?? []), 'named']);
	return {
		status: 'PASS',
		...(paths.length ? {} : { base }),
		changed: changed.length,
		recipes: [...reasons].map(([feature, because]) => recipe(feature, because)),
		notUserFacing: skipped,
		unclaimed
	};
}
