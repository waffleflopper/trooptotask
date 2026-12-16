import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const help = `Report copy-paste duplication in src/ that is new since the merge base of a git ref.

Usage: npm run --silent duplication -- <base-ref> [--json]
       npm run --silent duplication -- origin/main

A finding is a review lead: read the other location before keeping a second copy. It is not
by itself a reason to extract a shared abstraction. Exits 0 when the comparison completed,
with or without findings, and 1 when it could not run.

How it compares
  jscpd scans src/ in the working tree and in the merge base of <base-ref> and HEAD, with the
  same options. A clone is new when one of its two files did not already hold that text in a
  base clone, so shifted line numbers and removing one of several copies stay quiet. Staged, unstaged and untracked files count.
  Untracked files that .gitignore excludes do not. Nothing is uploaded.

Scope and precision
  TypeScript files and Svelte <script lang="ts"> blocks, including a .ts helper copied into a
  component. Skips Svelte markup and styles, import statements, tests, test support,
  database.types.ts and src/lib/components/ui.
  Exact matches of 60 tokens and 5 lines or more. On the 40 PRs to main before this was added,
  that gave 21 findings and left 31 PRs silent; 50 tokens doubled the findings and 75 missed
  copied helpers.
  Takes under a second.

Limits
  Misses copies with renamed identifiers (--ignore-identifiers was too noisy here), copies
  under 60 tokens, another copy inside a file that already held one, and the same rule written
  a different way. An existing clone is reported
  again if you edit inside it or move one of its files.`;

const require = createRequire(import.meta.url);

const jscpdArgs = [
	'src',
	'--format=typescript,svelte',
	'--min-tokens=60',
	"--ignore-pattern=import[^;]*?from\\s+'[^']+';",
	'--ignore=**/*.test.ts,**/*.test-support.*,**/test-support/**,**/database.types.ts,**/components/ui/**',
	'--reporters=json',
	'--silent',
	'--no-tips',
	'--fail-on-empty'
];

function run(command, args, options) {
	return execFileSync(command, args, { maxBuffer: Infinity, stdio: 'pipe', ...options });
}

function clones(tree, output) {
	const jscpd = require.resolve('jscpd/run-jscpd.js');
	run(process.execPath, [jscpd, ...jscpdArgs, `--output=${output}`], { cwd: tree });
	const report = JSON.parse(readFileSync(join(output, 'jscpd-report.json'), 'utf8'));
	// Svelte markup is reported as html. Script blocks are reported as typescript.
	return report.duplicates.filter((clone) => clone.format === 'typescript');
}

function occurrences(clone) {
	const text = clone.fragment.replace(/\s+/g, '');
	return [clone.firstFile, clone.secondFile].map((file) => JSON.stringify([file.name, text]));
}

function newClones(candidate, base) {
	const known = new Set(base.flatMap(occurrences));
	return candidate.filter((clone) => occurrences(clone).some((occurrence) => !known.has(occurrence)));
}

function location(file) {
	return `src/${file.name}:${file.start}-${file.end}`;
}

function main(ref, json) {
	const root = run('git', ['rev-parse', '--show-toplevel']).toString().trim();
	let base;
	try {
		base = run('git', ['merge-base', ref, 'HEAD'], { cwd: root }).toString().trim();
	} catch (error) {
		throw new Error(`no merge base between '${ref}' and HEAD. Check the ref exists and is fetched.`, {
			cause: error
		});
	}

	const temp = mkdtempSync(join(tmpdir(), 'new-duplication-'));
	let findings;
	try {
		const baseTree = join(temp, 'base');
		mkdirSync(baseTree);
		run('tar', ['-x', '-C', baseTree], { input: run('git', ['archive', base, 'src'], { cwd: root }) });
		findings = newClones(clones(root, join(temp, 'candidate-report')), clones(baseTree, join(temp, 'base-report'))).map(
			(clone) => ({
				locations: [location(clone.firstFile), location(clone.secondFile)],
				lines: clone.lines,
				tokens: clone.tokens
			})
		);
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}

	if (json) return console.log(JSON.stringify({ base, findings }));
	const since = `since ${base.slice(0, 9)} (merge base of ${ref})`;
	if (findings.length === 0) return console.log(`No new duplication in src/ ${since}.`);
	console.log(`${findings.length} new duplicated ${findings.length === 1 ? 'block' : 'blocks'} in src/ ${since}:`);
	for (const { locations, lines, tokens } of findings) {
		console.log(`\n  ${locations[0]}\n  ${locations[1]}\n    ${lines} lines, ${tokens} tokens`);
	}
}

try {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } }
	});
	if (values.help) console.log(help);
	else if (positionals.length !== 1) throw new Error('pass exactly one base ref, e.g. origin/main. See --help.');
	else main(positionals[0], values.json);
} catch (error) {
	console.error(`Duplication comparison failed, so nothing is known about new duplication: ${error.message}`);
	process.exitCode = 1;
}
