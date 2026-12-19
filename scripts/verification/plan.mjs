import fs from 'node:fs/promises';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { databaseCheck, filesReachedByDatabaseContracts } from '../ci/changes.mjs';
import { execute, repository } from './core.mjs';

const recipeDirectory = '.agents/skills/verify-trooptotask/features';
export const featureDirectory = path.join(repository, recipeDirectory);
const notUserFacing = new RegExp(
	[
		String.raw`(^|/)[^/]*\.(test|spec)\.[^/]+$`,
		String.raw`\.test-support\.[^/]+$`,
		String.raw`/test-support/`,
		String.raw`^src/tests/`,
		String.raw`\.d\.ts$`,
		String.raw`^src/lib/server/database\.types\.ts$`,
		String.raw`^(docs|scripts|\.agents|\.github|\.depot|supabase/tests)/`,
		String.raw`^(eslint\.config\.js|vitest\.config\.ts|\.prettier(rc|ignore)|\.git(ignore|attributes)|\.mcp\.json)$`,
		String.raw`\.md$`
	].join('|')
);
const sourceExtension = /\.(ts|js|svelte)$/;
const sourceFile = (file) => file.startsWith('src/') && sourceExtension.test(file);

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
	text = text.replace(/\r\n/g, '\n');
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
	const lines = text.split('\n');
	const scenarios = Object.create(null);
	const roles = Object.create(null);
	let section;
	for (const [index, line] of lines.entries()) {
		if (line.startsWith('## ')) section = line.slice(3);
		if (section === 'Sub-features') {
			const id = /^- `([^`]+)`/.exec(line)?.[1];
			if (id) scenarios[id] = index + 1;
		}
		for (const [, role] of line.matchAll(/\$V actor (?:--[\w-]+ )*([a-z]\w*)\b/g)) roles[role] ??= index + 1;
	}
	return { name, title, area, ...lists, scenarios, roles };
}

export async function readFeatures(directory = featureDirectory) {
	const names = (await fs.readdir(directory)).filter((name) => name.endsWith('.md') && name !== 'README.md').sort();
	return Promise.all(
		names.map(async (name) => parseFeature(name, await fs.readFile(path.join(directory, name), 'utf8')))
	);
}

const matching = (features, key, file) =>
	features.filter((feature) => feature[key].some(({ pattern }) => pattern.test(file)));
export const covering = (features, file) => matching(features, 'covers', file);
export const fallbackOwners = (features, file) => matching(features, 'fallback', file);

const importSpecifier =
	/(?:import\s(?:(?!\bexport\b)[^;'"])*?|export\s+(?:type\s+)?(?:\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?)\s*)from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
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
export function importers(files, read, barrels = undefined) {
	const known = new Set(files);
	const graph = new Map();
	for (const file of files) {
		const text = read(file);
		for (const match of text.matchAll(importSpecifier)) {
			const target = resolveImport(file, match[1] ?? match[2] ?? match[3], known);
			if (!target) continue;
			(graph.get(target) ?? graph.set(target, new Set()).get(target)).add(file);
			if (barrels && match[0].startsWith('export'))
				(barrels.get(target) ?? barrels.set(target, new Set()).get(target)).add(file);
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
			if (seen.has(importer) || notUserFacing.test(importer)) continue;
			seen.add(importer);
			const owners = claimed(importer);
			if (owners.length) for (const owner of owners) found.set(owner, found.get(owner) ?? importer);
			else queue.push(importer);
		}
	}
	return found;
}

export function reachable(file, graph) {
	const seen = new Set([file]);
	for (const current of seen) for (const importer of graph.get(current) ?? []) seen.add(importer);
	return seen;
}

function reachingFiles(file, graph, pattern) {
	return [...reachable(file, graph)].filter((reached) => pattern.test(reached)).sort();
}

const invariantTest = /\.invariants\.test\.ts$/;
const contractTest = /\.contract\.test\.ts$/;
const invariantSqlTest = /^supabase\/tests\/invariants_[^/]*\.sql$/;
const journeyGuidance =
	'Choose affected scenarios and roles from the recipe. Check its steps for unnamed cases and evidence requirements.';
const mandatoryChecks = () =>
	['npm run gate', 'npm run build'].map((command) => ({ command, because: ['required for every change'] }));

export function planChecks({ changed, graph, contracts, unclaimed, files, isFile }) {
	const checks = mandatoryChecks();
	const manual = [];
	const present = new Set(changed.filter(isFile));
	const missing = changed.filter((file) => !present.has(file));
	if (missing.length)
		manual.push(
			`Not a file in this checkout (deleted, moved, mistyped or a directory): ${missing.join(', ')}. ` +
				'Invariant and contract links from these paths may be missing; check their former importers by hand.'
		);

	const invariants = new Set();
	const invariantReasons = [];
	const unlinked = [];
	for (const file of changed) {
		const tests = reachingFiles(file, graph, invariantTest).filter(isFile);
		for (const test of tests) invariants.add(test);
		if (tests.length)
			invariantReasons.push(
				...tests.map((test) =>
					test === file ? `${file} changed` : `${test} imports ${file}, directly or through other modules`
				)
			);
		else if (present.has(file) && sourceFile(file) && !notUserFacing.test(file)) unlinked.push(file);
	}
	if (invariants.size) {
		const tests = [...invariants].sort();
		const paths = tests.map((test) => `'${test.replaceAll("'", "'\\''")}'`);
		checks.push({ command: `npx vitest run ${paths.join(' ')}`, because: invariantReasons, tests });
	}
	if (unlinked.length)
		manual.push(`No invariant import found for ${unlinked.join(', ')}. Check the invariant catalog for missed links.`);
	if (unclaimed.length)
		manual.push(`No recipe claims or reaches ${unclaimed.join(', ')}. Decide whether a user journey changed.`);

	const reached = contracts instanceof Set ? contracts : new Set();
	const selected = changed.map((file) => [file, databaseCheck(file, reached)]).filter(([, kind]) => kind);
	const because = selected.map(([file, kind]) =>
		kind === 'full'
			? `${file} is a database job input in scripts/ci/changes.mjs`
			: `${file} is a database contract or is imported by one`
	);
	if (selected.some(([, kind]) => kind === 'full')) {
		const sql = changed.some((file) => file.startsWith('supabase/'))
			? files.filter(
					(file) =>
						(invariantSqlTest.test(file) || (changed.includes(file) && /^supabase\/tests\/.+\.sql$/.test(file))) &&
						isFile(file)
				)
			: [];
		checks.push({
			command: 'python3 scripts/ci/database.py',
			because: [...because, 'full run: migration replay and upgrade, SQL tests, adapter contracts and provider probes'],
			...(sql.length ? { tests: sql.sort() } : {})
		});
	} else if (selected.length) {
		const tests = [...new Set(selected.flatMap(([file]) => reachingFiles(file, graph, contractTest)))]
			.filter(isFile)
			.sort();
		checks.push({
			command: 'npm run test:db',
			because: [...because, 'contract suite only: it skips SQL tests; PR CI runs the full scripts/ci/database.py'],
			...(tests.length ? { tests } : {})
		});
	}
	if (!(contracts instanceof Set))
		manual.push(
			`Could not trace what the database contracts import, so database selection is unknown: ${contracts.message}`
		);

	return {
		database: contracts instanceof Set ? selected.length > 0 : null,
		checks,
		manual
	};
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
	const covered = (file) => covering(features, file);
	const owned = (file) => (covered(file).length ? covered(file) : fallbackOwners(features, file));
	for (const file of changed) {
		const edited = features.find((feature) => file === `${recipeDirectory}/${feature.name}`);
		if (edited) {
			add(edited, 'recipe edited');
			continue;
		}
		if (notUserFacing.test(file)) {
			notUser.push(file);
			continue;
		}
		const owners = covered(file);
		if (owners.length) {
			for (const owner of owners) add(owner, file);
			continue;
		}
		const traced = sourceFile(file) && graph;
		const reached = traced ? reachedClaims(file, graph, owned) : new Map();
		for (const [owner, via] of reached) add(owner, `${file} via ${via}`);
		const fallback = fallbackOwners(features, file);
		for (const owner of fallback) add(owner, file);
		if (!reached.size && !fallback.length) unclaimed.push(file);
	}
	return { reasons, notUserFacing: notUser, unclaimed };
}

const git = async (args) => (await execute('git', args, { cwd: repository, maxBuffer: 64 * 1024 * 1024 })).stdout;
const gitPaths = async (args) => (await git([...args, '-z'])).split('\0').filter(Boolean);
export async function changedFiles(base) {
	const mergeBase = (await git(['merge-base', base, 'HEAD'])).trim();
	return [
		...new Set([
			...(await gitPaths(['diff', '--name-only', '--no-renames', mergeBase])),
			...(await gitPaths(['ls-files', '--others', '--exclude-standard']))
		])
	].sort();
}

const recipe = (feature, because) => ({
	recipe: `${recipeDirectory}/${feature.name}`,
	title: feature.title,
	area: feature.area,
	scenarios: feature.scenarios,
	roles: feature.roles,
	evidence: '.agents/skills/verify-trooptotask/SKILL.md#evidence',
	steps: `${recipeDirectory}/${feature.name}#driving-it-with-verifyapp`,
	...(because ? { because } : {})
});

export async function plan(args) {
	const options = [...args];
	const baseIndex = options.indexOf('--base');
	const base = baseIndex < 0 ? 'main' : options.splice(baseIndex, 2)[1];
	if (!base) return { status: 'BLOCKED', code: 'COMMAND', message: '--base needs a git ref.' };
	const features = await readFeatures();
	const terms = options.map((term) => (/[/.]/.test(term) ? path.posix.normalize(term) : term));
	const { chosen, unknown } = selectAreas(features, terms);
	const misspelledRecipe = (term) => /^[^/]+\.md$/.test(term) && !existsSync(path.join(repository, term));
	const paths = unknown.filter((term) => /[/.]/.test(term) && !misspelledRecipe(term));
	const unnamed = unknown.filter((term) => !paths.includes(term));
	if (unnamed.length)
		return {
			status: 'BLOCKED',
			code: 'UNKNOWN_AREA',
			message: `No recipe or area named ${unnamed.join(', ')}.`,
			areas: [...new Set(features.map((feature) => feature.area))].sort()
		};
	if (chosen.length && !paths.length)
		return {
			status: 'PASS',
			recipes: chosen.map((feature) => recipe(feature)),
			database: null,
			checks: mandatoryChecks(),
			manual: [
				journeyGuidance,
				'Only areas or recipes were named. For invariant and database checks, pass file paths or run "npm run --silent verify:app -- plan --base main" without area or recipe names.'
			]
		};
	const changed = paths.length ? paths : await changedFiles(base);
	const files = await gitPaths(['ls-files', '--cached', '--others', '--exclude-standard', 'src', 'supabase/tests']);
	const texts = new Map();
	const read = (file) => {
		if (!texts.has(file)) {
			try {
				texts.set(file, readFileSync(path.join(repository, file), 'utf8'));
			} catch (error) {
				if (error.code !== 'ENOENT') throw error;
				texts.set(file, '');
			}
		}
		return texts.get(file);
	};
	const graph = changed.some(sourceFile) ? importers(files.filter(sourceFile), read) : new Map();
	let contracts;
	try {
		contracts = filesReachedByDatabaseContracts(repository, read);
	} catch (error) {
		contracts = error;
	}
	const { reasons, notUserFacing: skipped, unclaimed } = planChanges(features, changed, graph);
	const isFile = (file) => statSync(path.join(repository, file), { throwIfNoEntry: false })?.isFile() ?? false;
	const advice = planChecks({ changed, graph, contracts, unclaimed, files, isFile });
	if (reasons.size || chosen.length) advice.manual.push(journeyGuidance);
	for (const feature of chosen) reasons.set(feature, [...(reasons.get(feature) ?? []), 'named']);
	return {
		status: 'PASS',
		...(paths.length ? {} : { base }),
		changed: changed.length,
		recipes: [...reasons].map(([feature, because]) => recipe(feature, because)),
		notUserFacing: skipped,
		unclaimed,
		...advice
	};
}
