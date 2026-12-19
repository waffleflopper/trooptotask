import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import { runModuleGovernance } from './module-governance.ts';

const repoRoot = process.cwd();

const errors = [];
const FEATURE_PERMISSION_FAMILIES = [
	{
		feature: 'critical-tasks',
		foreignPermissionLanes: ['calendar', 'personnel', 'training', 'onboarding', 'ratingScheme']
	},
	{
		feature: 'rating-scheme',
		foreignPermissionLanes: ['calendar', 'personnel', 'training', 'onboarding', 'criticalTasks']
	}
];
const DELETED_ROUTE_AUTHORIZATION_SYMBOLS = [
	'LegacyRoutePermission',
	'enforceLegacyRoutePermission',
	'shouldRunLegacyReadOnlyGuard',
	'deferPolicyToUseCase',
	'requireView',
	'requirePrivileged',
	'requireOwner',
	'requireManageMembers'
];

function normalizePath(filePath) {
	return filePath.split(path.sep).join('/');
}

function readRelativeFile(relativePath) {
	return readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function walkRelative(dir) {
	const start = path.join(repoRoot, dir);
	if (!existsSync(start)) return [];
	if (lstatSync(start).isSymbolicLink()) throw new Error(`Unsupported source symlink: ${normalizePath(dir)}`);

	const files = [];

	for (const entry of readdirSync(start)) {
		const absolutePath = path.join(start, entry);
		const stat = lstatSync(absolutePath);
		if (stat.isSymbolicLink()) {
			throw new Error(`Unsupported source symlink: ${normalizePath(path.relative(repoRoot, absolutePath))}`);
		}
		if (stat.isDirectory()) {
			files.push(...walkRelative(path.join(dir, entry)));
			continue;
		}
		files.push(normalizePath(path.relative(repoRoot, absolutePath)));
	}

	return files;
}

function hasFeatureFamilyMatch(filePath, feature) {
	if (feature === 'critical-tasks') {
		const baseName = path.basename(filePath);
		return (
			filePath.includes('/critical-tasks/') ||
			/Ict/.test(filePath) ||
			baseName.startsWith('ict') ||
			/(^|[/-])ict([/.-]|$)/i.test(filePath)
		);
	}

	if (feature === 'rating-scheme') {
		return filePath.includes('/rating-scheme/') || /ratingScheme/.test(path.basename(filePath));
	}

	return false;
}

function collectPermissionPatterns(content) {
	const matches = new Set();
	const policyActionPattern =
		/\bPOLICY_ACTION_CATALOG\s*\.\s*(calendar|personnel|training|onboarding|criticalTasks|ratingScheme)\s*\.\s*([A-Za-z_$][\w$]*)/g;
	const legacyPattern = /permission:\s*'([^']+)'|require(Edit|View)\('([^']+)'\)/g;
	const legacyFeatureLanes = new Set(['calendar', 'personnel', 'training', 'onboarding']);

	for (const match of content.matchAll(policyActionPattern)) {
		matches.add(`POLICY_ACTION_CATALOG.${match[1]}.${match[2]}`);
	}

	for (const match of content.matchAll(legacyPattern)) {
		if (match[1]) {
			if (!legacyFeatureLanes.has(match[1])) continue;
			matches.add(`permission: '${match[1]}'`);
			continue;
		}

		if (match[2] && match[3]) {
			if (!legacyFeatureLanes.has(match[3])) continue;
			matches.add(`require${match[2]}('${match[3]}')`);
		}
	}

	return [...matches].sort();
}

function getPermissionPatternLane(patternText) {
	const policyActionMatch = patternText.match(/^POLICY_ACTION_CATALOG\.([A-Za-z_$][\w$]*)\./);
	if (policyActionMatch) return policyActionMatch[1];

	const permissionMatch = patternText.match(/^permission: '([^']+)'$/);
	if (permissionMatch) return permissionMatch[1];

	const requireMatch = patternText.match(/^require(?:Edit|View)\('([^']+)'\)$/);
	if (requireMatch) return requireMatch[1];

	return undefined;
}

function collectFeaturePermissionCouplingIssues(sourceFiles) {
	const issues = [];

	for (const family of FEATURE_PERMISSION_FAMILIES) {
		const featureFiles = sourceFiles.filter(({ path: filePath }) => hasFeatureFamilyMatch(filePath, family.feature));
		const foreignPermissionLanes = new Set(family.foreignPermissionLanes);

		for (const { path: filePath, content } of featureFiles) {
			for (const patternText of collectPermissionPatterns(content)) {
				if (!foreignPermissionLanes.has(getPermissionPatternLane(patternText))) continue;
				issues.push(
					`${family.feature} permission coupling: ${filePath} -> ${patternText}. Use the owning feature permission lane.`
				);
			}
		}
	}

	return issues;
}

function isProductionSourceFile(filePath) {
	if (!/\.(ts|js|svelte)$/.test(filePath)) return false;
	if (/\.test\.(ts|js)$/.test(filePath)) return false;
	if (/\.svelte\.test\.ts$/.test(filePath)) return false;
	if (filePath.includes('/test-support/')) return false;
	return true;
}

function legacyRouteAuthorizationScanFiles() {
	const routeFiles = walkRelative('src/routes').filter(isProductionSourceFile);
	const serverFiles = [
		...walkRelative('src/lib/server').filter(isProductionSourceFile),
		...walkRelative('src/lib/access').filter(isProductionSourceFile),
		...walkRelative('src/features').filter(isProductionSourceFile)
	];
	return [...new Set([...routeFiles, ...serverFiles])];
}

function collectSupabasePropertyBindings(properties) {
	const bindings = new Set();

	for (const property of properties.split(',')) {
		const trimmed = property.trim();
		if (!trimmed) continue;

		const aliasMatch = trimmed.match(/^supabase\s*:\s*([A-Za-z_$][\w$]*)\b/);
		if (aliasMatch) {
			bindings.add(aliasMatch[1]);
			continue;
		}

		if (/^supabase(?:\s*=|\s*$)/.test(trimmed)) {
			bindings.add('supabase');
		}
	}

	return bindings;
}

function collectDestructuredLocalSupabaseBindings(content) {
	const bindings = new Set();
	const destructuringPattern =
		/\b(?:const|let|var)\s*\{(?<properties>[^}]*\bsupabase\b[^}]*)\}\s*=\s*(?:[A-Za-z_$][\w$]*\.)?locals\b/g;
	const nestedLocalsPattern = /\blocals\s*:\s*\{(?<properties>[^}]*\bsupabase\b[^}]*)\}/g;

	for (const match of content.matchAll(destructuringPattern)) {
		for (const binding of collectSupabasePropertyBindings(match.groups.properties)) {
			bindings.add(binding);
		}
	}

	for (const match of content.matchAll(nestedLocalsPattern)) {
		for (const binding of collectSupabasePropertyBindings(match.groups.properties)) {
			bindings.add(binding);
		}
	}

	return bindings;
}

function hasRouteSupabaseUsage(content) {
	if (content.includes('locals.supabase')) return true;

	const bindings = collectDestructuredLocalSupabaseBindings(content);
	if (bindings.size === 0) return false;

	for (const binding of bindings) {
		const usagePattern = new RegExp(`\\b${binding}\\s*(?:\\.\\s*(?:from|rpc|auth|storage)\\b)`);
		if (usagePattern.test(content)) return true;
	}

	return false;
}

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectAdminContextBindings(content) {
	const bindings = new Set();

	if (!/\b(?:loadWithAdminContext|adminAction|adminHandle)\s*\(/.test(content)) return bindings;

	const fnPatterns = [
		/\bfn\s*:\s*(?:async\s*)?\(\s*([A-Za-z_$][\w$]*)\b/g,
		/\bfn\s*:\s*(?:async\s*)?([A-Za-z_$][\w$]*)\s*=>/g
	];

	for (const pattern of fnPatterns) {
		for (const match of content.matchAll(pattern)) {
			bindings.add(match[1]);
		}
	}

	return bindings;
}

function hasAdminContextClientUsage(content) {
	for (const binding of collectAdminContextBindings(content)) {
		const escapedBinding = escapeRegExp(binding);
		if (new RegExp(`\\b${escapedBinding}\\s*\\.\\s*adminClient\\b`).test(content)) return true;
		if (new RegExp(`\\bconst\\s*\\{[^}]*\\badminClient\\b[^}]*\\}\\s*=\\s*${escapedBinding}\\b`).test(content)) {
			return true;
		}
	}

	return false;
}

function hasAdminContextAdapterFactoryUsage(content) {
	for (const binding of collectAdminContextBindings(content)) {
		const escapedBinding = escapeRegExp(binding);
		if (new RegExp(`\\bcreateSupabase[A-Za-z0-9_$]*\\s*\\(\\s*${escapedBinding}\\b`).test(content)) {
			return true;
		}
	}

	return false;
}

function hasRouteAdminProviderUsage(content) {
	return (
		/\bgetAdminClient\s*\(/.test(content) ||
		/\$lib\/server\/supabase['"]/.test(content) ||
		/\bctx\s*\.\s*adminClient\b/.test(content) ||
		/\bconst\s*\{[^}]*\badminClient\b[^}]*\}\s*=\s*ctx\b/.test(content) ||
		hasAdminContextClientUsage(content) ||
		hasAdminContextAdapterFactoryUsage(content)
	);
}

function routeServerFiles() {
	return walkRelative('src/routes').filter(
		(filePath) => filePath.endsWith('.server.ts') || filePath.endsWith('/+server.ts')
	);
}

function checkRouteProviderUsage() {
	for (const filePath of routeServerFiles()) {
		const content = readRelativeFile(filePath);
		if (hasRouteSupabaseUsage(content)) {
			errors.push(`Route-level Supabase usage: ${filePath}. Pass the request to an owned operation instead.`);
		}
		if (hasRouteAdminProviderUsage(content)) {
			errors.push(
				`Route-level admin-provider usage: ${filePath}. Bind service-role ports in a Delivery adapter after authorization.`
			);
		}
	}
}

function checkFeaturePermissionCouplings() {
	const sourceFiles = walkRelative('src')
		.filter(isProductionSourceFile)
		.map((filePath) => ({ path: filePath, content: readRelativeFile(filePath) }));
	errors.push(...collectFeaturePermissionCouplingIssues(sourceFiles));
}

function checkDeletedRouteAuthorizationFramework() {
	const deletedSymbolPattern = new RegExp(`\\b(${DELETED_ROUTE_AUTHORIZATION_SYMBOLS.join('|')})\\b`);
	const routePermissionPattern =
		/permission:\s*'(calendar|personnel|training|critical-tasks|onboarding|rating-scheme|privileged|owner|manageMembers|none)'/;

	for (const filePath of legacyRouteAuthorizationScanFiles()) {
		if (!existsSync(path.join(repoRoot, filePath))) continue;

		const content = readRelativeFile(filePath);
		const deletedSymbol = content.match(deletedSymbolPattern)?.[1];
		if (deletedSymbol) {
			errors.push(
				`Deleted route authorization symbol still present: ${filePath} -> ${deletedSymbol}. Use policyAction and Policy Decision authorization instead.`
			);
		}

		const routePermission = content.match(routePermissionPattern)?.[0];
		if (routePermission) {
			errors.push(
				`Deleted route/load permission config still present: ${filePath} -> ${routePermission}. Use policyAction and policyResource instead.`
			);
		}
	}
}

const GROUP_SCOPE_REVIEWED_MIGRATIONS = new Map();

function collectGroupScopeMigrationIssues(migrations, reviewed = GROUP_SCOPE_REVIEWED_MIGRATIONS) {
	const issues = [];
	const treeMigration = 'supabase/migrations/20261028100000_nested_groups_and_coverage.sql';
	const identifier = String.raw`(?:[a-z_][\w$]*\s*\.\s*)?`;
	const group = `\\b${identifier}(?:p_)?group_id\\b`;
	const responsible = `\\b${identifier}responsible_group_id\\b`;
	const comparison = String.raw`\s*(?:=|is\s+(?:not\s+)?distinct\s+from)\s*`;
	const exactResponsibility = new RegExp(`(?:${group}${comparison}${responsible}|${responsible}${comparison}${group})`);
	const subtreeScope = new RegExp(`\\b${identifier}path\\s*&&\\s*${identifier}access_scope_group_ids\\b`, 'g');
	const storedGroupReferenceValidation =
		/\b(?:[a-z_][\w$]*\s*\.\s*)?id\s*=\s*any\s*\(\s*new\s*\.\s*access_scope_group_ids\s*\)\s+and\s+(?:[a-z_][\w$]*\s*\.\s*)?organization_id\s*<>\s*new\s*\.\s*organization_id\b/g;
	for (const { path: file, content } of migrations.filter(
		({ path: file }) => file.endsWith('.sql') && file > treeMigration
	)) {
		const sql = content
			.replace(/\/\*[\s\S]*?\*\//g, ' ')
			.replace(/--[^\n]*/g, ' ')
			.replace(/"/g, '')
			.toLowerCase()
			.replace(storedGroupReferenceValidation, '')
			.replace(/(?<=^|;)\s*(?:grant|revoke)\b[^;]*;/g, ' ;');
		if (!reviewed.has(file) && /\baccess_scope_group_ids\b/.test(sql.replace(subtreeScope, ''))) {
			issues.push(
				`Exact Group grant comparison: ${file}. Use groups.path && access_scope_group_ids for subtree coverage, or list a reviewed storage-only migration in GROUP_SCOPE_REVIEWED_MIGRATIONS.`
			);
		}
		if (exactResponsibility.test(sql)) {
			issues.push(
				`Exact Tasking roster comparison: ${file}. Use organization_private.group_within for subtree candidacy.`
			);
		}
	}
	return issues;
}

function checkGroupScopeMigrations() {
	errors.push(
		...collectGroupScopeMigrationIssues(
			walkRelative('supabase/migrations').map((file) => ({
				path: file,
				content: readRelativeFile(file)
			}))
		)
	);
}

const ROUTE_HANDLER_NAMES = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'fallback']);
const GUARDED_GET =
	/export\s+const\s+GET\b[^=]*=\s*async\s*\([^)]*\)\s*=>\s*\{|export\s+async\s+function\s+GET\s*\([^)]*\)[^{]*\{/;

function exportedRouteHandlers(code) {
	const names = [];
	for (const match of code.matchAll(
		/\bexport\s+(?:async\s+)?function\s+(\w+)|\bexport\s+(?:const|let|var)\s+(\w+)|\bexport\s*\{([^}]*)\}/g
	)) {
		const exported = match[3]
			? match[3].split(',').map((specifier) =>
					specifier
						.trim()
						.split(/\s+as\s+/)
						.pop()
				)
			: [match[1] ?? match[2]];
		names.push(...exported.filter((name) => ROUTE_HANDLER_NAMES.has(name)));
	}
	for (const match of code.matchAll(/\b(POST|PUT|PATCH|DELETE|HEAD|OPTIONS|fallback)\s*(?::[^=,;]*)?=(?![=>])/g)) {
		names.push(match[1]);
	}
	return [...new Set(names)];
}

function collectCronAuthorizationIssues(cronPaths, readRoute) {
	const issues = [];
	for (const cronPath of cronPaths) {
		const file = `src/routes${cronPath}/+server.ts`;
		const content = readRoute(file);
		if (content === undefined) {
			issues.push(`Cron path ${cronPath} has no handler at ${file}`);
			continue;
		}
		const code = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
		for (const name of exportedRouteHandlers(code).filter((name) => name !== 'GET')) {
			issues.push(`${file}: a cron route exports only GET, not ${name}`);
		}
		const get = GUARDED_GET.exec(code);
		if (!get || !/^\s*assertCronEndpointAuthorized\(/.test(code.slice(get.index + get[0].length))) {
			issues.push(`${file}: GET must be an async function whose first statement calls assertCronEndpointAuthorized`);
		}
	}
	return issues;
}

function checkCronAuthorization() {
	const crons = JSON.parse(readRelativeFile('vercel.json')).crons ?? [];
	errors.push(
		...collectCronAuthorizationIssues(
			crons.map((cron) => cron.path),
			(file) => (existsSync(path.join(repoRoot, file)) ? readRelativeFile(file) : undefined)
		)
	);
}

const SUPABASE_SECRET_SETTINGS = /(^|_)(secret|secret_key|access_key|auth_token|pass|password|api_key)$/;
const SUPABASE_SECRET_FILE_SETTINGS = /^(signing_keys_path|key_path)$/;

function supabaseSettings(table, prefix = []) {
	return Object.entries(table).flatMap(([key, value]) =>
		value && typeof value === 'object' && !Array.isArray(value)
			? supabaseSettings(value, [...prefix, key])
			: [{ name: [...prefix, key].join('.'), key, value }]
	);
}

function collectSupabaseConfigSecretIssues(toml, isTrackedFile) {
	const issues = [];
	for (const { name, key, value } of supabaseSettings(parseToml(toml))) {
		if (typeof value !== 'string') continue;
		if (SUPABASE_SECRET_SETTINGS.test(key) && value !== '' && !/^env\([A-Z0-9_]+\)$/.test(value)) {
			issues.push(`supabase/config.toml ${name} must be empty or an env(...) substitution`);
		}
		const candidates = [path.posix.join('supabase', value), path.posix.normalize(value)];
		if (SUPABASE_SECRET_FILE_SETTINGS.test(key) && candidates.some(isTrackedFile)) {
			issues.push(`supabase/config.toml ${name} points at a committed file`);
		}
	}
	return issues;
}

function checkSupabaseConfigSecrets() {
	const tracked = new Set(execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' }).split('\n'));
	errors.push(
		...collectSupabaseConfigSecretIssues(readRelativeFile('supabase/config.toml'), (file) => tracked.has(file))
	);
}

// The keys Codex reads from [sandbox_workspace_write]. A model setting placed under the header is silently ignored.
const CODEX_SANDBOX_WORKSPACE_WRITE_KEYS = new Set([
	'writable_roots',
	'network_access',
	'exclude_tmpdir_env_var',
	'exclude_slash_tmp'
]);

function collectCodexConfigIssues(toml) {
	const table = parseToml(toml).sandbox_workspace_write ?? {};
	return Object.keys(table)
		.filter((key) => !CODEX_SANDBOX_WORKSPACE_WRITE_KEYS.has(key))
		.map(
			(key) =>
				`.codex/config.toml sandbox_workspace_write.${key} is not a sandbox setting, so Codex ignores it. Move it above the [sandbox_workspace_write] header or delete it.`
		);
}

function checkCodexConfig() {
	errors.push(...collectCodexConfigIssues(readRelativeFile('.codex/config.toml')));
}

const TEST_BUDGET_FILE = 'scripts/test-budget.json';
const TEST_BUDGET_MEASURES = {
	browserEnvironmentFiles: {
		unit: 'file',
		pattern: /@vitest-environment (?:happy-dom|jsdom)\b/,
		advice: 'Test the logic in a node-environment file, or add the case to an existing browser-environment file.'
	},
	fakeTimerAdvanceFiles: {
		unit: 'file',
		pattern: /\b(?:advanceTimers\w*|runAllTimers\w*|runOnlyPendingTimers\w*)\(/,
		advice: 'Do not test timers, debounce or delays.'
	},
	waitForCalls: {
		unit: 'call',
		pattern: /\bwaitFor\(/g,
		advice: 'Await the result you assert on instead of polling for it.'
	}
};

function collectTestBudgetIssues(testFiles, budget) {
	const issues = [];
	for (const [name, measure] of Object.entries(TEST_BUDGET_MEASURES)) {
		const count = testFiles.reduce((total, { content }) => {
			if (measure.unit === 'file') return total + (measure.pattern.test(content) ? 1 : 0);
			return total + (content.match(measure.pattern)?.length ?? 0);
		}, 0);
		const limit = budget[name];
		if (!Number.isInteger(limit) || limit < 0) {
			issues.push(`Test budget: ${name} needs a whole-number limit in ${TEST_BUDGET_FILE}.`);
		} else if (count > limit) {
			issues.push(
				`Test budget: ${name} is ${count}, over the ${limit} in ${TEST_BUDGET_FILE}. ${measure.advice} Raise the budget only when the PR body names the bug that only this test catches.`
			);
		} else if (count < limit) {
			issues.push(`Test budget: ${name} fell to ${count}. Lower it from ${limit} in ${TEST_BUDGET_FILE}.`);
		}
	}
	return issues;
}

function checkTestBudget() {
	const testFiles = [...walkRelative('src'), ...walkRelative('scripts')]
		.filter((filePath) => filePath.endsWith('.test.ts') && !filePath.endsWith('.contract.test.ts'))
		.map((filePath) => ({ path: filePath, content: readRelativeFile(filePath) }));
	errors.push(...collectTestBudgetIssues(testFiles, JSON.parse(readRelativeFile(TEST_BUDGET_FILE))));
}

function runGovernanceChecks() {
	checkCronAuthorization();
	checkSupabaseConfigSecrets();
	checkCodexConfig();
	checkRouteProviderUsage();
	checkFeaturePermissionCouplings();
	checkDeletedRouteAuthorizationFramework();
	checkGroupScopeMigrations();
	checkTestBudget();
	try {
		for (const issue of runModuleGovernance()) {
			errors.push(`Module ${issue.kind}: ${issue.file}: ${issue.message}`);
		}
	} catch (error) {
		errors.push(`Module boundary scan unavailable: ${error instanceof Error ? error.message : String(error)}`);
	}

	if (errors.length > 0) {
		console.error('Governance check failed:\n');
		for (const issue of errors) {
			console.error(`- ${issue}`);
		}
		process.exit(1);
	}

	console.log('Governance checks passed.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	runGovernanceChecks();
}

export {
	collectCodexConfigIssues,
	collectCronAuthorizationIssues,
	collectDestructuredLocalSupabaseBindings,
	collectFeaturePermissionCouplingIssues,
	collectGroupScopeMigrationIssues,
	collectPermissionPatterns,
	collectSupabaseConfigSecretIssues,
	collectTestBudgetIssues,
	hasRouteAdminProviderUsage,
	hasRouteSupabaseUsage,
	runGovernanceChecks
};
