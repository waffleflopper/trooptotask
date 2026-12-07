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

function maskStringsAndComments(text: string): string {
	const masked = text.split('');
	const blank = (from: number, to: number) => {
		for (let position = from; position < to; position++) if (masked[position] !== '\n') masked[position] = '_';
	};
	const expressionDepths: number[] = [];
	let braces = 0;
	let previous = '';
	let index = 0;
	const readTemplateText = () => {
		const from = index;
		while (index < text.length) {
			if (text[index] === '\\') index += 2;
			else if (text[index] === '`') {
				blank(from, index);
				index++;
				return;
			} else if (text[index] === '$' && text[index + 1] === '{') {
				blank(from, index);
				index += 2;
				expressionDepths.push(braces++);
				return;
			} else index++;
		}
	};
	while (index < text.length) {
		const char = text[index];
		const pair = text.slice(index, index + 2);
		if (pair === '//') {
			const end = text.indexOf('\n', index);
			const stop = end < 0 ? text.length : end;
			blank(index, stop);
			index = stop;
		} else if (pair === '/*') {
			const end = text.indexOf('*/', index + 2);
			const stop = end < 0 ? text.length : end + 2;
			blank(index, stop);
			index = stop;
		} else if (char === "'" || char === '"') {
			const from = ++index;
			while (index < text.length && text[index] !== char && text[index] !== '\n') index += text[index] === '\\' ? 2 : 1;
			blank(from, index);
			index++;
			previous = char;
		} else if (char === '`') {
			index++;
			readTemplateText();
			previous = char;
		} else if (char === '/' && (previous === '' || '(,=:[!&|?{};'.includes(previous))) {
			const from = ++index;
			let inClass = false;
			while (index < text.length && text[index] !== '\n' && (inClass || text[index] !== '/')) {
				if (text[index] === '\\') index++;
				else if (text[index] === '[') inClass = true;
				else if (text[index] === ']') inClass = false;
				index++;
			}
			blank(from, index);
			index++;
			previous = '/';
		} else {
			if (char === '{') braces++;
			if (char === '}') {
				braces--;
				if (expressionDepths.at(-1) === braces) {
					expressionDepths.pop();
					index++;
					readTemplateText();
					previous = '`';
					continue;
				}
			}
			if (!/\s/.test(char)) previous = char;
			index++;
		}
	}
	return masked.join('');
}

function isAssignmentEquals(masked: string, position: number): boolean {
	return !/[=!<>]/.test(masked[position - 1] ?? '') && masked[position + 1] !== '=';
}

function chainStart(masked: string, callIndex: number): number {
	let depth = 0;
	for (let position = callIndex - 1; position >= 0; position--) {
		const char = masked[position];
		if (')]}'.includes(char)) depth++;
		else if ('([{'.includes(char)) {
			if (depth === 0) return position + 1;
			depth--;
		} else if (depth === 0) {
			const pair = masked.slice(position - 1, position + 1);
			if (char === ';' || char === ',' || char === '?' || char === ':' || pair === '&&' || pair === '||') {
				return position + 1;
			}
			if (char === '=' && (masked[position + 1] === '>' || isAssignmentEquals(masked, position))) return position + 1;
		}
	}
	return 0;
}

function topLevelOnly(chain: string): string {
	let depth = 0;
	let flat = '';
	for (const char of chain) {
		if (')]}'.includes(char)) depth--;
		flat += depth > 0 && char !== '\n' ? ' ' : char;
		if ('([{'.includes(char)) depth++;
	}
	return flat;
}

type Chain = { tables: string[]; columns: string[]; parameter?: string };

function chainEnd(masked: string, from: number): number {
	let depth = 0;
	for (let position = from; position < masked.length; position++) {
		const char = masked[position];
		if ('([{'.includes(char)) depth++;
		else if (')]}'.includes(char)) {
			if (depth === 0) return position;
			depth--;
		} else if (depth === 0 && char === ';') return position;
	}
	return masked.length;
}

function readChain(file: string, text: string, masked: string, start: number, end: number, hops = 0): Chain {
	const chain = text.slice(start, end);
	const flat = topLevelOnly(masked.slice(start, end));
	const members = [...flat.matchAll(/\.(\w+)\(/g)].map((member) => ({ name: member[1], at: member.index }));
	const columns = members
		.filter((member) => member.name === 'eq')
		.flatMap((member) => /^\.eq\(\s*'(\w+)'/.exec(chain.slice(member.at))?.[1] ?? []);
	const from = members.find((member) => member.name === 'from');
	if (from) {
		const literal = /^\.from\(\s*'(\w+)'/.exec(chain.slice(from.at))?.[1];
		const identifier = /^\.from\(\s*(\w+)\s*\)/.exec(chain.slice(from.at))?.[1];
		if (literal) return { tables: [literal], columns };
		return { tables: TABLE_IDENTIFIERS[`${file}:${identifier}`]?.() ?? [], columns, parameter: identifier };
	}
	const root = /^\s*(?:(?:await|return)\s+)?(\w+)\s*(\()?/.exec(flat);
	if (!root || hops > 3) return { tables: [], columns };
	const name = root[1];
	if (root[2]) {
		const definition = new RegExp(
			`\\bfunction\\s+${name}\\b|\\b${name}\\s*=\\s*(?:async\\s*)?(?:<[^>]*>\\s*)?\\(`
		).exec(masked);
		const fromAt = definition ? masked.indexOf('.from(', definition.index) : -1;
		if (fromAt < 0) return { tables: [], columns };
		const inner = readChain(file, text, masked, chainStart(masked, fromAt), chainEnd(masked, fromAt), hops + 1);
		const argument = /^\s*(?:(?:await|return)\s+)?\w+\s*\(\s*'(\w+)'/.exec(chain)?.[1];
		const tables = inner.tables.length === 0 && inner.parameter && argument ? [argument] : inner.tables;
		return { tables, columns: [...columns, ...inner.columns] };
	}
	const declaration = [
		...masked.slice(0, start).matchAll(new RegExp(`\\b(?:let|const)\\s+${name}\\s*=\\s*`, 'g'))
	].pop();
	if (!declaration) return { tables: [], columns };
	const initializer = declaration.index + declaration[0].length;
	const inner = readChain(file, text, masked, initializer, chainEnd(masked, initializer), hops + 1);
	return { tables: inner.tables, columns: [...columns, ...inner.columns] };
}

function singleRowReads(): { reads: SingleRowRead[]; unreadable: string[]; unscanned: string[] } {
	const reads: SingleRowRead[] = [];
	const unreadable: string[] = [];
	const unscanned: string[] = [];
	for (const file of globSync('src/**/*.server.ts', { exclude: ['src/**/*.test.ts', 'src/**/*.test-support*.ts'] })) {
		const text = readFileSync(file, 'utf8');
		const masked = maskStringsAndComments(text);
		const callPattern = /\.(?:maybeSingle|single)\(\)/g;
		if ((masked.match(callPattern) ?? []).length !== (text.match(callPattern) ?? []).length) unscanned.push(file);
		for (const call of masked.matchAll(/\.(?:maybeSingle|single)\(\)/g)) {
			const start = chainStart(masked, call.index);
			if (/\.(?:insert|upsert|rpc)\(/.test(topLevelOnly(masked.slice(start, call.index)))) continue;
			const { tables, columns } = readChain(file, text, masked, start, call.index);
			const site = `${file}:${text.slice(0, call.index).split('\n').length}`;
			if (tables.length === 0 || columns.length === 0) unreadable.push(site);
			else for (const table of tables) reads.push({ site, table, columns });
		}
	}
	return { reads, unreadable, unscanned };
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
		const { reads, unreadable, unscanned } = singleRowReads();
		expect(unscanned).toEqual([]);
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
