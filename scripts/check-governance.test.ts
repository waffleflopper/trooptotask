import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const governance = require('./check-governance.mjs') as {
	collectCodexConfigIssues(toml: string): string[];
	collectCronAuthorizationIssues(cronPaths: string[], readRoute: (file: string) => string | undefined): string[];
	collectFeaturePermissionCouplingIssues(sourceFiles: Array<{ path: string; content: string }>): string[];
	collectGroupScopeMigrationIssues(
		sourceFiles: Array<{ path: string; content: string }>,
		reviewed?: Map<string, string>
	): string[];
	collectPermissionPatterns(content: string): string[];
	collectSupabaseConfigSecretIssues(toml: string, isTrackedFile: (file: string) => boolean): string[];
	collectTestBudgetIssues(
		testFiles: Array<{ path: string; content: string }>,
		budget: Record<string, number>
	): string[];
	hasRouteAdminProviderUsage(content: string): boolean;
	hasRouteSupabaseUsage(content: string): boolean;
};

describe('governance route Supabase usage detection', () => {
	it('detects Supabase calls through locals destructuring', () => {
		expect(
			governance.hasRouteSupabaseUsage(`
				export async function GET({ locals }) {
					const { supabase } = locals;
					await supabase.from('profiles').select('*');
				}
			`)
		).toBe(true);
	});

	it('accepts route orchestration without provider access', () => {
		expect(
			governance.hasRouteSupabaseUsage(`
				export const POST = async ({ request }) => {
					return handleUseCaseRequest(useCase, await request.json());
				};
			`)
		).toBe(false);
	});
});

describe('governance route admin-provider usage detection', () => {
	it('detects direct getAdminClient calls', () => {
		expect(
			governance.hasRouteAdminProviderUsage(`
				export async function GET() {
					const admin = getAdminClient();
					await admin.from('organizations').select('*');
				}
			`)
		).toBe(true);
	});

	it('does not flag route orchestration without admin-provider wiring', () => {
		expect(
			governance.hasRouteAdminProviderUsage(`
				export const POST = async ({ request }) => {
					const input = await request.json();
					return handleUseCaseRequest(useCase, input);
				};
			`)
		).toBe(false);
	});
});

describe('governance feature permission coupling detection', () => {
	it('flags foreign permission lanes for configured feature families', () => {
		expect(
			governance.collectFeaturePermissionCouplingIssues([
				{
					path: 'src/features/critical-tasks/example.ts',
					content: `
							const ownAction = POLICY_ACTION_CATALOG.criticalTasks.viewReadiness;
							const borrowedAction = POLICY_ACTION_CATALOG.training.viewRecords;
						`
				}
			])
		).toEqual([
			'critical-tasks permission coupling: src/features/critical-tasks/example.ts -> POLICY_ACTION_CATALOG.training.viewRecords. Use the owning feature permission lane.'
		]);
	});

	it('does not flag same-family policy references', () => {
		expect(
			governance.collectFeaturePermissionCouplingIssues([
				{
					path: 'src/features/critical-tasks/example.ts',
					content: 'const action = POLICY_ACTION_CATALOG.criticalTasks.configureLibrary;'
				},
				{
					path: 'src/features/rating-scheme/example.ts',
					content: 'const action = POLICY_ACTION_CATALOG.ratingScheme.viewEntries;'
				}
			])
		).toEqual([]);
	});
});

describe('nested Group migration governance', () => {
	const path = 'supabase/migrations/20261028110000_future_scope.sql';
	it.each(['person.group_id = ANY(m.access_scope_group_ids)'])(
		'rejects exact grant membership in a future migration %s',
		(comparison) => {
			expect(governance.collectGroupScopeMigrationIssues([{ path, content: `SELECT ${comparison};` }])).toEqual([
				expect.stringContaining('Use groups.path && access_scope_group_ids')
			]);
		}
	);
	it.each(['person.group_id = tasking.responsible_group_id'])(
		'rejects exact Tasking candidacy in a future migration %s',
		(comparison) => {
			expect(governance.collectGroupScopeMigrationIssues([{ path, content: `SELECT ${comparison};` }])).toEqual([
				expect.stringContaining('Use organization_private.group_within')
			]);
		}
	);
	it.each([
		"UPDATE public.personnel p SET status = 'x' WHERE p.group_id = ANY((SELECT m.access_scope_group_ids FROM public.organization_memberships m));"
	])('rejects any other grant use outside a reviewed migration %s', (content) => {
		expect(governance.collectGroupScopeMigrationIssues([{ path, content }])).toEqual([
			expect.stringContaining('Use groups.path && access_scope_group_ids')
		]);
	});
	it.each([
		'SELECT 1 FROM public.groups WHERE id = ANY(NEW.access_scope_group_ids) AND organization_id <> NEW.organization_id;'
	])('accepts storage validation, change detection and subtree rules %s', (content) => {
		expect(governance.collectGroupScopeMigrationIssues([{ path, content }])).toEqual([]);
	});
	it('accepts grant storage in a reviewed migration', () => {
		expect(
			governance.collectGroupScopeMigrationIssues(
				[{ path, content: 'UPDATE public.organization_memberships SET access_scope_group_ids = p_groups;' }],
				new Map([[path, 'stores submitted roots']])
			)
		).toEqual([]);
	});
});

describe('cron endpoint authorization governance', () => {
	const route = (body: string) => `
		import { assertCronEndpointAuthorized } from '$features/scheduled-maintenance/index.server';
		export const GET: RequestHandler = async ({ request }) => {
			${body}
		};
	`;
	const issues = (content: string | undefined) =>
		governance.collectCronAuthorizationIssues(['/api/cleanup'], () => content);

	it('accepts a cron handler that rejects the caller before any work', () => {
		expect(
			issues(
				route('assertCronEndpointAuthorized(request.headers.get("authorization"), [secret]);\n\t\t\treturn run();')
			)
		).toEqual([]);
	});

	it('rejects a cron handler that works before it authorizes, or never does', () => {
		expect(issues(route('await purge();\n\t\t\tassertCronEndpointAuthorized(header, [secret]);'))).toHaveLength(1);
		expect(issues(route('return run();'))).toHaveLength(1);
	});

	it('rejects any other handler a cron route exports, in any export form', () => {
		const guarded = route('assertCronEndpointAuthorized(header, [secret]);\n\t\t\treturn run();');
		for (const extra of [
			'export async function POST() { return purge(); }',
			'export const DELETE = purge;',
			'export { purge as PUT };',
			'export const fallback = async () => purge();'
		]) {
			expect(issues(`${guarded}\n${extra}`)).toHaveLength(1);
		}
		expect(issues(guarded.replace(/};\s*$/, '}, POST = async () => purge();'))).toHaveLength(1);
	});

	it('rejects a GET that is re-exported or has an expression body', () => {
		expect(issues('export { purge as GET };')).toHaveLength(1);
		expect(
			issues(`
				export const GET = async () => purge();
				const later = async () => {
					assertCronEndpointAuthorized(header, [secret]);
				};
			`)
		).toHaveLength(1);
	});

	it('rejects a scheduled path with no handler', () => {
		expect(issues(undefined)).toEqual(['Cron path /api/cleanup has no handler at src/routes/api/cleanup/+server.ts']);
	});
});

describe('Codex config governance', () => {
	it('accepts model settings at the top level and sandbox settings under their table', () => {
		const toml = [
			'model_context_window = 180000',
			'model_auto_compact_token_limit = 120000',
			'',
			'[sandbox_workspace_write]',
			'network_access = true',
			'writable_roots = []'
		].join('\n');
		expect(governance.collectCodexConfigIssues(toml)).toEqual([]);
		expect(governance.collectCodexConfigIssues('sandbox_mode = "workspace-write"')).toEqual([]);
	});

	it('refuses a model setting placed under [sandbox_workspace_write]', () => {
		const toml = [
			'[sandbox_workspace_write]',
			'network_access = true',
			'',
			'model_context_window = 180000',
			'model_auto_compact_token_limit = 120000'
		].join('\n');
		expect(governance.collectCodexConfigIssues(toml)).toEqual([
			'.codex/config.toml sandbox_workspace_write.model_context_window is not a sandbox setting, so Codex ignores it. Move it above the [sandbox_workspace_write] header or delete it.',
			'.codex/config.toml sandbox_workspace_write.model_auto_compact_token_limit is not a sandbox setting, so Codex ignores it. Move it above the [sandbox_workspace_write] header or delete it.'
		]);
	});
});

describe('Supabase config secret governance', () => {
	const untracked = () => false;

	it('accepts empty secrets and env substitutions', () => {
		const toml = [
			'[auth.sms.twilio]',
			'auth_token = "env(SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN)"',
			'[auth.external.apple]',
			'secret = ""',
			'[auth]',
			'minimum_password_length = 12',
			'password_requirements = "lower_upper_letters_digits"'
		].join('\n');
		expect(governance.collectSupabaseConfigSecretIssues(toml, untracked)).toEqual([]);
	});

	it('refuses a literal secret however the TOML spells it', () => {
		const toml = [
			'[auth.external.apple]',
			"secret = 'sk_live_123'",
			'[auth.sms.twilio]',
			'"auth_token" = "abc"',
			'[experimental]',
			's3_secret_key = "dummy"'
		].join('\n');
		expect(governance.collectSupabaseConfigSecretIssues(toml, untracked)).toEqual([
			'supabase/config.toml auth.external.apple.secret must be empty or an env(...) substitution',
			'supabase/config.toml auth.sms.twilio.auth_token must be empty or an env(...) substitution',
			'supabase/config.toml experimental.s3_secret_key must be empty or an env(...) substitution'
		]);
	});

	it('ignores commented settings and refuses a signing key file that is committed anywhere in the repository', () => {
		const tracked = new Set(['supabase/signing_keys.json', 'keys/jwt.json']);
		const issues = (toml: string) => governance.collectSupabaseConfigSecretIssues(toml, (file) => tracked.has(file));
		expect(issues('# secret = "sk_live_123"')).toEqual([]);
		expect(issues('[auth]\nsigning_keys_path = "./signing_keys.json"')).toEqual([
			'supabase/config.toml auth.signing_keys_path points at a committed file'
		]);
		expect(issues('[auth]\nsigning_keys_path = "../keys/jwt.json"')).toEqual([
			'supabase/config.toml auth.signing_keys_path points at a committed file'
		]);
		expect(issues('[auth]\nsigning_keys_path = "./untracked.json"')).toEqual([]);
	});
});

describe('test budget governance', () => {
	const call = (name: string) => `await ${name}(() => x);`;
	const files = [
		{
			path: 'a.test.ts',
			content: [`// @vitest-environment ${'happy-dom'}`, call('waitFor'), call('vi.waitFor')].join('\n')
		},
		{ path: 'b.test.ts', content: call('vi.advanceTimersByTime') }
	];

	it('accepts a suite that matches its budget', () => {
		const budget = { browserEnvironmentFiles: 1, fakeTimerAdvanceFiles: 1, waitForCalls: 2 };
		expect(governance.collectTestBudgetIssues(files, budget)).toEqual([]);
	});

	it('refuses growth and asks to lower a budget the suite has dropped below', () => {
		const budget = { browserEnvironmentFiles: 0, fakeTimerAdvanceFiles: 2 };
		const issues = governance.collectTestBudgetIssues(files, budget);
		expect(issues).toHaveLength(3);
		expect(issues[0]).toMatch(/browserEnvironmentFiles is 1, over the 0/);
		expect(issues[1]).toMatch(/fakeTimerAdvanceFiles fell to 1. Lower it from 2/);
		expect(issues[2]).toMatch(/waitForCalls needs a whole-number limit/);
	});
});
