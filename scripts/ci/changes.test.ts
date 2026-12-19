import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { changedFiles, classifyChanges, filesReachedByDatabaseContracts, selectScope } from './changes.mjs';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function repository() {
	const root = mkdtempSync(path.join(os.tmpdir(), 't2t-ci-scope-'));
	roots.push(root);
	const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
	git('init', '--quiet');
	git('config', 'user.email', 'ci-test@example.test');
	git('config', 'user.name', 'CI fixture');
	mkdirSync(path.join(root, 'supabase'));
	writeFileSync(path.join(root, 'supabase/contract.sql'), 'SELECT 1;\n');
	writeFileSync(path.join(root, 'README.md'), '# Fixture\n');
	git('add', '.');
	git('commit', '--quiet', '-m', 'fixture');
	const base = git('rev-parse', 'HEAD');
	git('update-ref', 'refs/remotes/origin/main', base);
	return { root, git, base };
}

describe('CI job selection', () => {
	it('uses inexpensive validation for prose but keeps executable documentation covered', () => {
		expect(classifyChanges(['README.md', 'docs/architecture/DEFINITION_OF_DONE.md'])).toMatchObject({
			application: false,
			database: false
		});
		expect(classifyChanges(['docs/architecture/GOVERNANCE_BASELINE.json']).application).toBe(true);
		expect(classifyChanges(['new-tool.config'])).toMatchObject({ application: true, database: false });
	});

	it('runs SQL for its actual inputs and keeps application coverage for Supabase configuration', () => {
		for (const file of [
			'supabase/config.toml',
			'supabase/tests/scope.sql',
			'src/lib/server/database.types.ts',
			'scripts/ci/database.py',
			'scripts/demo-clinic/seed.sql',
			'.depot/workflows/ci.yml',
			'.github/workflows/ci.yml',
			'.github/actions/install/action.yml',
			'package.json',
			'package-lock.json',
			'.nvmrc',
			'vite.config.ts',
			'vitest.db.config.ts'
		]) {
			expect(classifyChanges([file]), file).toMatchObject({ application: true, database: true });
		}
		expect(classifyChanges(['src/routes/+page.svelte'])).toMatchObject({ application: true, database: false });
	});

	it('runs all jobs when a manual full validation is requested, even for prose', () => {
		expect(classifyChanges(['README.md'], true)).toMatchObject({ application: true, database: true });
	});

	it('includes deleted SQL, renamed paths and uncommitted additions in the real Git diff', () => {
		const { root, git, base } = repository();
		git('mv', 'supabase/contract.sql', 'README-sql.md');
		writeFileSync(path.join(root, 'new.config'), 'new input');
		const files = changedFiles(root, base);
		expect(files).toEqual(expect.arrayContaining(['supabase/contract.sql', 'README-sql.md', 'new.config']));
		expect(classifyChanges(files).database).toBe(true);
	});

	it('checks the whole PR, not just its latest prose-only commit', () => {
		const { root, git, base } = repository();
		writeFileSync(path.join(root, 'app.js'), 'export const value = 1;');
		git('add', '.');
		git('commit', '--quiet', '-m', 'application change');
		writeFileSync(path.join(root, 'README.md'), '# Updated fixture\n');
		git('add', '.');
		git('commit', '--quiet', '-m', 'prose change');
		expect(selectScope(root, 'pull_request', { pull_request: { base: { sha: base } } })).toMatchObject({
			application: true,
			database: false
		});
		expect(selectScope(root, 'workflow_dispatch', {})).toMatchObject({ application: true, database: true });
	});

	it('fails on missing PR metadata or history instead of reporting a docs-only success', () => {
		const { root } = repository();
		expect(() => selectScope(root, 'pull_request', {})).toThrow('base SHA');
	});

	it('limits local documentation checks to the chosen integration branch', () => {
		const { root, git } = repository();
		writeFileSync(path.join(root, 'app.js'), 'export const value = 1;');
		git('add', '.');
		git('commit', '--quiet', '-m', 'integration change');
		git('branch', 'feat/integration');
		writeFileSync(path.join(root, 'README.md'), '# Updated fixture\n');
		expect(selectScope(root, undefined, {}, 'feat/integration').files).toEqual(['README.md']);
	});

	it('keeps the PR event base authoritative when a local base is supplied', () => {
		const { root, git, base } = repository();
		writeFileSync(path.join(root, 'app.js'), 'export const value = 1;');
		git('add', '.');
		git('commit', '--quiet', '-m', 'application change');
		git('branch', 'feat/integration');
		expect(
			selectScope(root, 'pull_request', { pull_request: { base: { sha: base } } }, 'feat/integration').files
		).toEqual(['app.js']);
	});

	it('runs the database job when a file a database contract imports changes', () => {
		const { root, git } = repository();
		const write = (file: string, text: string) => {
			mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
			writeFileSync(path.join(root, file), text);
		};
		write(
			'src/features/evals/server/evals.contract.test.ts',
			"import { describe } from 'vitest';\nimport {\n\tcreateEvals\n} from './evalsPersistence.server';\nimport type { Evals } from '$features/evals/contracts';\n"
		);
		write(
			'src/features/evals/server/evalsPersistence.server.ts',
			"export * from '../mapping';\nimport '$lib/server/pages.js';\nimport query from './list.sql?raw';\n// import { old } from './removed';\n/**\n * import { older } from './gone';\n */\n"
		);
		write('src/features/evals/mapping/index.ts', 'export const map = 1;\n');
		write('src/features/evals/contracts.ts', 'export type Evals = 1;\n');
		write('src/lib/server/pages.ts', 'export {};\n');
		write('src/features/evals/server/list.sql', 'SELECT 1;\n');
		write(
			'src/features/evals/server/evalsRoute.server.ts',
			"import { createEvals } from './evalsPersistence.server';\n"
		);
		git('add', '.');
		git('commit', '--quiet', '-m', 'contract inputs');
		const contractsCommitted = git('rev-parse', 'HEAD');

		expect([...filesReachedByDatabaseContracts(root)].sort()).toEqual([
			'src/features/evals/contracts.ts',
			'src/features/evals/mapping/index.ts',
			'src/features/evals/server/evals.contract.test.ts',
			'src/features/evals/server/evalsPersistence.server.ts',
			'src/features/evals/server/list.sql',
			'src/lib/server/pages.ts'
		]);
		expect(
			classifyChanges(['src/features/evals/server/evalsRoute.server.ts'], false, filesReachedByDatabaseContracts(root))
				.database
		).toBe(false);
		writeFileSync(path.join(root, 'src/lib/server/pages.ts'), 'export const page = 1000;\n');
		expect(selectScope(root, 'pull_request', { pull_request: { base: { sha: contractsCommitted } } })).toMatchObject({
			application: true,
			database: true
		});
	});

	it('runs the database job when a database contract is deleted', () => {
		expect(classifyChanges(['src/features/evals/server/evals.contract.test.ts'], false, new Set()).database).toBe(true);
	});

	it('refuses to guess when a database contract import cannot be resolved', () => {
		const { root } = repository();
		mkdirSync(path.join(root, 'src/features/evals'), { recursive: true });
		writeFileSync(path.join(root, 'src/features/evals/evals.contract.test.ts'), "import { gone } from './gone';\n");
		expect(() => filesReachedByDatabaseContracts(root)).toThrow(
			'Cannot resolve ./gone from src/features/evals/evals.contract.test.ts'
		);
	});
});
