import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rosterEffectSchema, weekendModeSchema } from '$features/calendar/contracts';
import { DELETION_REQUEST_STATUSES } from '$features/deletion-requests/contracts';
import { ERROR_KINDS } from '$features/error-reporting/contracts';
import { WORKFLOW_STEPS } from '$features/rating-scheme/contracts';
import { ratingSchemeEntryCreateSchema } from '$features/rating-scheme/index.server';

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

type EnumPair = {
	column: string;
	databaseValues: () => string[];
	typeScriptValues: () => readonly string[];
};

const ENUM_PAIRS: EnumPair[] = [
	{
		column: 'calendar_taskings.status',
		databaseValues: () => checkValues('calendar_taskings_status_check'),
		typeScriptValues: () =>
			sourceValues('src/features/calendar/taskings/taskingReadModel.ts', /status: z\.enum\(\[([^\]]*)\]\)/)
	},
	{
		column: 'rating_scheme_entries.eval_type',
		databaseValues: () => checkValues('rating_scheme_entries_eval_type_check'),
		typeScriptValues: () =>
			sourceValues(
				'src/features/rating-scheme/server/ratingSchemeEntryMapping.server.ts',
				/evalType: z\.enum\(\[([^\]]*)\]\)/
			)
	},
	{
		column: 'rating_scheme_entries.workflow_status',
		databaseValues: () => checkValues('rating_scheme_entries_workflow_status_check'),
		typeScriptValues: () => WORKFLOW_STEPS.map((step) => step.value)
	},
	{
		column: 'special_days.type',
		databaseValues: () => checkValues('special_days_type_check'),
		typeScriptValues: () => sourceValues('src/features/calendar/contracts.ts', /type: z\.enum\(\[([^\]]*)\]\)/)
	},
	{
		column: 'onboarding_template_steps.step_type',
		databaseValues: () => checkValues('onboarding_template_steps_step_type_check'),
		typeScriptValues: () =>
			sourceValues('src/features/onboarding/onboarding.types.ts', /type OnboardingStepType = ([^;]*);/)
	},
	{
		column: 'onboarding_step_progress.step_type',
		databaseValues: () => checkValues('onboarding_step_progress_step_type_check'),
		typeScriptValues: () =>
			sourceValues('src/features/onboarding/onboarding.types.ts', /type OnboardingStepType = ([^;]*);/)
	},
	{
		column: 'personnel_onboardings.status',
		databaseValues: () => checkValues('personnel_onboardings_status_check'),
		typeScriptValues: () =>
			sourceValues('src/features/onboarding/onboarding.types.ts', /type OnboardingStatus = ([^;]*);/)
	},
	{
		column: 'personnel_follow_ups.status',
		databaseValues: () => checkValues('personnel_follow_ups_status_check'),
		typeScriptValues: () =>
			sourceValues('src/features/personnel/personnelArtifact.types.ts', /type PersonnelFollowUpStatus = ([^;]*);/)
	},
	{
		column: 'status_types.roster_effect',
		databaseValues: () => checkValues('status_types_roster_effect_check'),
		typeScriptValues: () => rosterEffectSchema.options
	},
	{
		column: 'assignment_types.roster_weekend_mode',
		databaseValues: () => checkValues('assignment_types_roster_weekend_mode_check'),
		typeScriptValues: () => weekendModeSchema.options
	},
	{
		column: 'assignment_types.assign_to',
		databaseValues: () => checkValues('assignment_types_assign_to_check'),
		typeScriptValues: () => sourceValues('src/features/calendar/contracts.ts', /assignTo: z\.enum\(\[([^\]]*)\]\)/)
	},
	{
		column: 'deletion_requests.status',
		databaseValues: () => checkValues('deletion_requests_status_check'),
		typeScriptValues: () => DELETION_REQUEST_STATUSES
	},
	{
		column: 'organization_rank_catalog.category',
		databaseValues: () => checkValues('organization_rank_catalog_category_check'),
		typeScriptValues: () => sourceValues('src/features/personnel/rankCatalog.ts', /type RankCategory = ([^;]*);/)
	},
	{
		column: 'organization_rank_catalog.source',
		databaseValues: () => checkValues('organization_rank_catalog_source_check'),
		typeScriptValues: () =>
			sourceValues('src/features/personnel/rankCatalogContracts.ts', /type OrganizationRankCatalogSource = ([^;]*);/)
	},
	{
		column: 'beta_feedback.category',
		databaseValues: () => checkValues('beta_feedback_category_check'),
		typeScriptValues: () => sourceValues('src/features/feedback/contracts.ts', /type FeedbackCategory = ([^;]*);/)
	},
	{
		column: 'beta_feedback.status',
		databaseValues: () => checkValues('beta_feedback_status_check'),
		typeScriptValues: () => sourceValues('src/features/feedback/contracts.ts', /type FeedbackStatus = ([^;]*);/)
	},
	{
		column: 'sign_in_rosters.sort_by',
		databaseValues: () => checkValues('sign_in_rosters_sort_by_check'),
		typeScriptValues: () => sourceValues('src/features/sign-in-rosters/sign-in-rosters.types.ts', /sortBy: ([^;]*);/)
	},
	{
		column: 'roster_starting_numbers.track',
		databaseValues: () => checkValues('roster_starting_numbers_track_check'),
		typeScriptValues: () =>
			sourceValues(
				'src/features/calendar/calendarPersistenceMapping.server.ts',
				/const trackSchema = z\.enum\(\[([^\]]*)\]\)/
			)
	},
	{
		column: 'roster_starting_numbers.origin',
		databaseValues: () => checkValues('roster_starting_numbers_origin_check'),
		typeScriptValues: () => sourceValues('src/features/calendar/roster/rosterTypes.ts', /readonly origin: ([^;]*);/)
	},
	{
		column: 'daily_assignments.source',
		databaseValues: () => checkValues('daily_assignments_source_check'),
		typeScriptValues: () =>
			sourceValues('src/features/calendar/roster/rosterTypes.ts', /type AssignmentSource = ([^;]*);/)
	},
	{
		column: 'organization_memberships.member_preset',
		databaseValues: () => checkValues('organization_memberships_member_preset_check'),
		typeScriptValues: () =>
			sourceValues('src/lib/access/memberAccessShape.ts', /type MemberPreset = ([^;]*);/).filter((preset) => {
				expect(readFileSync('src/lib/access/memberAccessShape.ts', 'utf8')).toContain(
					"type StoredMemberPreset = Exclude<MemberPreset, 'custom'>;"
				);
				return preset !== 'custom';
			})
	},
	{
		column: 'organization_memberships.access_scope_kind',
		databaseValues: () => checkValues('organization_memberships_access_scope_kind_check'),
		typeScriptValues: () => sourceValues('src/lib/access/memberAccessShape.ts', /type ScopeSet = ([^;]*);/)
	},
	{
		column: 'organization_memberships.role (enum organization_role)',
		databaseValues: () => enumValues('organization_role'),
		typeScriptValues: () => sourceValues('src/lib/access/memberAccessShape.ts', /type MembershipRole = ([^;]*);/)
	},
	{
		column: 'platform_announcements.type (enum announcement_type)',
		databaseValues: () => enumValues('announcement_type'),
		typeScriptValues: () => sourceValues('src/features/notifications/contracts.ts', /type: ('info'[^;]*);/)
	},
	{
		column: 'platform_error_groups.kind',
		databaseValues: () => checkValues('platform_error_groups_kind_check'),
		typeScriptValues: () => ERROR_KINDS
	},
	{
		column: 'platform_error_groups.origin',
		databaseValues: () => checkValues('platform_error_groups_origin_check'),
		typeScriptValues: () => sourceValues('src/features/error-reporting/contracts.ts', /type ErrorOrigin = ([^;]*);/)
	},
	{
		column: 'access_requests.status',
		databaseValues: () => checkValues('access_requests_status_check'),
		typeScriptValues: () => sourceValues('src/features/identity/contracts.ts', /type AccessRequestStatus = ([^;]*);/)
	},
	{
		column: 'organization_invitation_email_outbox.status',
		databaseValues: () => checkValues('organization_invitation_email_outbox_status_check'),
		typeScriptValues: () =>
			sourceValues(
				'src/features/organization/invitationDelivery.server.ts',
				/type OrganizationInvitationDeliveryStatus = ([^;]*);/
			)
	}
];

const UNIQUE_INDEX_WHERE_COLUMN_IS_NOT_NULL =
	/CREATE UNIQUE INDEX (\w+) ON public\.(\w+) USING btree \(([^()]*)\)(?: WHERE \(\((\w+) IS NOT NULL\)\)| WHERE \((\w+) IS NOT NULL\))?;/g;

type UniqueKey = { table: string; columns: string[]; name: string };

function uniqueKeys(): UniqueKey[] {
	const keys: UniqueKey[] = [];
	for (const match of SCHEMA.matchAll(
		/ALTER TABLE ONLY public\.(\w+)\s+ADD CONSTRAINT (\w+) (?:PRIMARY KEY|UNIQUE) \(([^)]*)\);/g
	)) {
		keys.push({ table: match[1], name: match[2], columns: match[3].split(',').map((column) => column.trim()) });
	}
	for (const match of SCHEMA.matchAll(UNIQUE_INDEX_WHERE_COLUMN_IS_NOT_NULL)) {
		keys.push({ table: match[2], name: match[1], columns: match[3].split(',').map((column) => column.trim()) });
	}
	return keys;
}

const HAND_CHECKED_UNREADABLE_SITE_KEYS: Record<string, string> = {
	'src/features/organization/routeIdentity.server.ts':
		'id (primary key) or url_slug (organizations_url_slug_key, partial on NOT NULL)'
};

type SingleRowRead = { site: string; table: string; columns: string[] };

const TABLE_IDENTIFIERS: Record<string, () => string[]> = {
	'src/features/deletion-requests/deletionRequestProvider.server.ts:TABLE': () =>
		sourceValues('src/features/deletion-requests/deletionRequestSupport.server.ts', /export const TABLE = ('\w+');/),
	'src/features/personnel/artifactWrites.server.ts:table': () =>
		sourceValues('src/features/personnel/artifactWrites.server.ts', /type ArtifactTable = ([^;]*);/)
};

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
	it.each(ENUM_PAIRS)(
		'PROVEN: $column allows exactly the values the TypeScript union names',
		({ databaseValues, typeScriptValues }) => {
			expect(sorted(databaseValues())).toEqual(sorted(typeScriptValues()));
		}
	);

	it('PROVEN: every single-row read in server code filters on a unique key, so it never sees two rows', () => {
		const keys = uniqueKeys();
		const { reads, unreadable } = singleRowReads();
		expect(reads.length).toBeGreaterThan(50);
		const unkeyed = reads.filter(
			(read) =>
				!keys.some((key) => key.table === read.table && key.columns.every((column) => read.columns.includes(column)))
		);
		expect(unkeyed.map((read) => `${read.site} ${read.table}(${read.columns.join(',')})`)).toEqual([]);
		expect(unreadable.map((site) => site.replace(/:\d+$/, ''))).toEqual(Object.keys(HAND_CHECKED_UNREADABLE_SITE_KEYS));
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
