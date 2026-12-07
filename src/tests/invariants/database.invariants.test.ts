import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rosterEffectSchema, weekendModeSchema } from '$features/calendar/contracts';
import { DELETION_REQUEST_STATUSES } from '$features/deletion-requests/contracts';
import { ERROR_KINDS } from '$features/error-reporting/contracts';
import { WORKFLOW_STEPS } from '$features/rating-scheme/contracts';
import { ratingSchemeEntryCreateSchema } from '$features/rating-scheme/index.server';

// Database half of these invariants: supabase/tests/invariants_database.sql.
const SCHEMA = readFileSync('supabase/current-schema.sql', 'utf8');
const quoted = (text: string) => [...text.matchAll(/'([^']*)'/g)].map((match) => match[1]);
const sorted = (values: readonly string[]) => [...new Set(values)].sort();

function checkValues(constraint: string): string[] {
	const line = SCHEMA.split('\n').find((row) => row.includes(`CONSTRAINT ${constraint} CHECK`));
	if (!line) throw new Error(`no CHECK constraint ${constraint} in current-schema.sql`);
	return quoted(line.slice(line.indexOf('ARRAY[')));
}

function enumValues(type: string): string[] {
	const body = new RegExp(`CREATE TYPE public\\.${type} AS ENUM \\(([^)]*)\\)`).exec(SCHEMA)?.[1];
	if (!body) throw new Error(`no enum ${type} in current-schema.sql`);
	return quoted(body);
}

function sourceValues(file: string, pattern: RegExp): string[] {
	const matches = [...readFileSync(file, 'utf8').matchAll(new RegExp(pattern.source, 'g'))];
	if (matches.length !== 1) throw new Error(`${file}: expected one match for ${pattern}, found ${matches.length}`);
	return quoted(matches[0][1]);
}

// [database values, TypeScript values, where the TypeScript relies on them]
const ENUM_PAIRS: Array<[string, () => string[], () => readonly string[]]> = [
	[
		'calendar_taskings.status',
		() => checkValues('calendar_taskings_status_check'),
		() => sourceValues('src/features/calendar/taskings/taskingReadModel.ts', /status: z\.enum\(\[([^\]]*)\]\)/)
	],
	[
		'rating_scheme_entries.eval_type',
		() => checkValues('rating_scheme_entries_eval_type_check'),
		() =>
			sourceValues(
				'src/features/rating-scheme/server/ratingSchemeEntryMapping.server.ts',
				/evalType: z\.enum\(\[([^\]]*)\]\)/
			)
	],
	[
		'rating_scheme_entries.workflow_status',
		() => checkValues('rating_scheme_entries_workflow_status_check'),
		() => WORKFLOW_STEPS.map((step) => step.value)
	],
	[
		'special_days.type',
		() => checkValues('special_days_type_check'),
		() => sourceValues('src/features/calendar/contracts.ts', /type: z\.enum\(\[([^\]]*)\]\)/)
	],
	[
		'onboarding_template_steps.step_type',
		() => checkValues('onboarding_template_steps_step_type_check'),
		() => sourceValues('src/features/onboarding/onboarding.types.ts', /type OnboardingStepType = ([^;]*);/)
	],
	[
		'onboarding_step_progress.step_type',
		() => checkValues('onboarding_step_progress_step_type_check'),
		() => sourceValues('src/features/onboarding/onboarding.types.ts', /type OnboardingStepType = ([^;]*);/)
	],
	[
		'personnel_onboardings.status',
		() => checkValues('personnel_onboardings_status_check'),
		() => sourceValues('src/features/onboarding/onboarding.types.ts', /type OnboardingStatus = ([^;]*);/)
	],
	[
		'personnel_follow_ups.status',
		() => checkValues('personnel_follow_ups_status_check'),
		() => sourceValues('src/features/personnel/personnelArtifact.types.ts', /type PersonnelFollowUpStatus = ([^;]*);/)
	],
	[
		'status_types.roster_effect',
		() => checkValues('status_types_roster_effect_check'),
		() => rosterEffectSchema.options
	],
	[
		'assignment_types.roster_weekend_mode',
		() => checkValues('assignment_types_roster_weekend_mode_check'),
		() => weekendModeSchema.options
	],
	[
		'assignment_types.assign_to',
		() => checkValues('assignment_types_assign_to_check'),
		() => sourceValues('src/features/calendar/contracts.ts', /assignTo: z\.enum\(\[([^\]]*)\]\)/)
	],
	['deletion_requests.status', () => checkValues('deletion_requests_status_check'), () => DELETION_REQUEST_STATUSES],
	[
		'organization_rank_catalog.category',
		() => checkValues('organization_rank_catalog_category_check'),
		() => sourceValues('src/features/personnel/rankCatalog.ts', /type RankCategory = ([^;]*);/)
	],
	[
		'organization_rank_catalog.source',
		() => checkValues('organization_rank_catalog_source_check'),
		() =>
			sourceValues('src/features/personnel/rankCatalogContracts.ts', /type OrganizationRankCatalogSource = ([^;]*);/)
	],
	[
		'beta_feedback.category',
		() => checkValues('beta_feedback_category_check'),
		() => sourceValues('src/features/feedback/contracts.ts', /type FeedbackCategory = ([^;]*);/)
	],
	[
		'beta_feedback.status',
		() => checkValues('beta_feedback_status_check'),
		() => sourceValues('src/features/feedback/contracts.ts', /type FeedbackStatus = ([^;]*);/)
	],
	[
		'sign_in_rosters.sort_by',
		() => checkValues('sign_in_rosters_sort_by_check'),
		() => sourceValues('src/features/sign-in-rosters/sign-in-rosters.types.ts', /sortBy: ([^;]*);/)
	],
	[
		'roster_starting_numbers.track',
		() => checkValues('roster_starting_numbers_track_check'),
		() =>
			sourceValues(
				'src/features/calendar/calendarPersistenceMapping.server.ts',
				/const trackSchema = z\.enum\(\[([^\]]*)\]\)/
			)
	],
	[
		'roster_starting_numbers.origin',
		() => checkValues('roster_starting_numbers_origin_check'),
		() => sourceValues('src/features/calendar/roster/rosterTypes.ts', /readonly origin: ([^;]*);/)
	],
	[
		'daily_assignments.source',
		() => checkValues('daily_assignments_source_check'),
		() => sourceValues('src/features/calendar/roster/rosterTypes.ts', /type AssignmentSource = ([^;]*);/)
	],
	[
		'organization_memberships.member_preset',
		() => checkValues('organization_memberships_member_preset_check'),
		() =>
			sourceValues('src/lib/access/memberAccessShape.ts', /type MemberPreset = ([^;]*);/).filter((preset) => {
				// 'custom' is derived from capability overrides and never stored (StoredMemberPreset).
				expect(readFileSync('src/lib/access/memberAccessShape.ts', 'utf8')).toContain(
					"type StoredMemberPreset = Exclude<MemberPreset, 'custom'>;"
				);
				return preset !== 'custom';
			})
	],
	[
		'organization_memberships.access_scope_kind',
		() => checkValues('organization_memberships_access_scope_kind_check'),
		() => sourceValues('src/lib/access/memberAccessShape.ts', /type ScopeSet = ([^;]*);/)
	],
	[
		'organization_memberships.role (enum organization_role)',
		() => enumValues('organization_role'),
		() => sourceValues('src/lib/access/memberAccessShape.ts', /type MembershipRole = ([^;]*);/)
	],
	[
		'platform_announcements.type (enum announcement_type)',
		() => enumValues('announcement_type'),
		() => sourceValues('src/features/notifications/contracts.ts', /type: ('info'[^;]*);/)
	],
	['platform_error_groups.kind', () => checkValues('platform_error_groups_kind_check'), () => ERROR_KINDS],
	[
		'platform_error_groups.origin',
		() => checkValues('platform_error_groups_origin_check'),
		() => sourceValues('src/features/error-reporting/contracts.ts', /type ErrorOrigin = ([^;]*);/)
	],
	[
		'access_requests.status',
		() => checkValues('access_requests_status_check'),
		() => sourceValues('src/features/identity/contracts.ts', /type AccessRequestStatus = ([^;]*);/)
	],
	[
		'organization_invitation_email_outbox.status',
		() => checkValues('organization_invitation_email_outbox_status_check'),
		() =>
			sourceValues(
				'src/features/organization/invitationDelivery.server.ts',
				/type OrganizationInvitationDeliveryStatus = ([^;]*);/
			)
	]
];

type UniqueKey = { table: string; columns: string[]; name: string };

function uniqueKeys(): UniqueKey[] {
	const keys: UniqueKey[] = [];
	for (const match of SCHEMA.matchAll(
		/ALTER TABLE ONLY public\.(\w+)\s+ADD CONSTRAINT (\w+) (?:PRIMARY KEY|UNIQUE) \(([^)]*)\);/g
	)) {
		keys.push({ table: match[1], name: match[2], columns: match[3].split(',').map((column) => column.trim()) });
	}
	for (const match of SCHEMA.matchAll(
		/CREATE UNIQUE INDEX (\w+) ON public\.(\w+) USING btree \(([^()]*)\)(?: WHERE \(\((\w+) IS NOT NULL\)\)| WHERE \((\w+) IS NOT NULL\))?;/g
	)) {
		// A partial index counts only when its predicate is "column IS NOT NULL": an eq filter on that column implies it.
		keys.push({ table: match[2], name: match[1], columns: match[3].split(',').map((column) => column.trim()) });
	}
	return keys;
}

type SingleRowRead = { site: string; table: string; columns: string[] };

// Table names passed through an identifier, resolved from the code that defines them.
const TABLE_IDENTIFIERS: Record<string, () => string[]> = {
	'src/features/deletion-requests/deletionRequestProvider.server.ts:TABLE': () =>
		sourceValues('src/features/deletion-requests/deletionRequestSupport.server.ts', /export const TABLE = ('\w+');/),
	'src/features/personnel/artifactWrites.server.ts:table': () =>
		sourceValues('src/features/personnel/artifactWrites.server.ts', /type ArtifactTable = ([^;]*);/)
};

// Every .single()/.maybeSingle() read or update on a table in server code, with the literal .eq() columns that
// precede it back to its .from(). Inserts, upserts and RPC calls return their own row and are skipped.
function singleRowReads(): { reads: SingleRowRead[]; unreadable: string[] } {
	const reads: SingleRowRead[] = [];
	const unreadable: string[] = [];
	for (const file of globSync('src/**/*.server.ts', { exclude: ['src/**/*.test.ts', 'src/**/*.test-support*.ts'] })) {
		const text = readFileSync(file, 'utf8');
		for (const call of text.matchAll(/\.(?:maybeSingle|single)\(\)/g)) {
			const before = text.slice(0, call.index);
			const from = before.lastIndexOf('.from(');
			const rpc = before.lastIndexOf('.rpc(');
			if (from < 0 || rpc > from) continue;
			const chain = before.slice(from);
			if (/\.(?:insert|upsert)\(/.test(chain)) continue;
			const literal = /^\.from\(\s*'(\w+)'/.exec(chain)?.[1];
			const identifier = /^\.from\(\s*(\w+)\s*\)/.exec(chain)?.[1];
			const tables = literal ? [literal] : (TABLE_IDENTIFIERS[`${file}:${identifier}`]?.() ?? []);
			const site = `${file}:${before.split('\n').length}`;
			const columns = [...chain.matchAll(/\.eq\(\s*'(\w+)'/g)].map((match) => match[1]);
			if (tables.length === 0 || columns.length === 0) unreadable.push(site);
			else for (const table of tables) reads.push({ site, table, columns });
		}
	}
	return { reads, unreadable };
}

describe('database invariants the TypeScript relies on', () => {
	it.each(ENUM_PAIRS)('PROVEN: %s allows exactly the values the TypeScript union names', (_column, database, ts) => {
		expect(sorted(database())).toEqual(sorted(ts()));
	});

	it('PROVEN: every single-row read in server code filters on a unique key, so it never sees two rows', () => {
		const keys = uniqueKeys();
		const { reads, unreadable } = singleRowReads();
		expect(reads.length).toBeGreaterThan(50);
		const unkeyed = reads.filter(
			(read) =>
				!keys.some((key) => key.table === read.table && key.columns.every((column) => read.columns.includes(column)))
		);
		expect(unkeyed.map((read) => `${read.site} ${read.table}(${read.columns.join(',')})`)).toEqual([]);
		// The scanner cannot read a computed filter column. Each site here was checked by hand:
		// routeIdentity filters on id (primary key) or url_slug (organizations_url_slug_key, partial on NOT NULL).
		expect(unreadable.map((site) => site.replace(/:\d+$/, ''))).toEqual([
			'src/features/organization/routeIdentity.server.ts'
		]);
	});
});

describe('counterexamples', () => {
	it('DB-C1: the Rating Scheme create schema accepts a period that ends before it starts', () => {
		const reversed = {
			ratedPersonId: '00000000-0000-4000-8000-0000000000a1',
			evalType: 'OER',
			ratingPeriodStart: '2027-12-31',
			ratingPeriodEnd: '2027-01-01'
		};
		expect(ratingSchemeEntryCreateSchema.parse(reversed)).toMatchObject({
			ratingPeriodStart: '2027-12-31',
			ratingPeriodEnd: '2027-01-01'
		});
	});
});
