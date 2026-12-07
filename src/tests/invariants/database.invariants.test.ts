import { globSync, readFileSync } from 'node:fs';
import ts from 'typescript';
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

const UNIQUE_INDEX_WHERE_COLUMN_IS_NULL =
	/CREATE UNIQUE INDEX (\w+) ON public\.(\w+) USING btree \(([^()]*)\) WHERE \((\w+) IS NULL\);/g;

type UniqueKey = { table: string; columns: string[]; name: string };

function uniqueKeys(): UniqueKey[] {
	const keys: UniqueKey[] = [];
	for (const match of SCHEMA.matchAll(
		/ALTER TABLE ONLY public\.(\w+)\s+ADD CONSTRAINT (\w+) (?:PRIMARY KEY|UNIQUE) \(([^)]*)\);/g
	)) {
		keys.push({ table: match[1], name: match[2], columns: match[3].split(',').map((column) => column.trim()) });
	}
	for (const match of SCHEMA.matchAll(UNIQUE_INDEX_WHERE_COLUMN_IS_NOT_NULL)) {
		const columns = match[3].split(',').map((column) => column.trim());
		const predicateColumn = match[4] ?? match[5];
		if (predicateColumn && !columns.includes(predicateColumn)) continue;
		keys.push({ table: match[2], name: match[1], columns });
	}
	for (const match of SCHEMA.matchAll(UNIQUE_INDEX_WHERE_COLUMN_IS_NULL)) {
		const columns = match[3].split(',').map((column) => column.trim());
		keys.push({ table: match[2], name: match[1], columns: [...columns, `${match[4]} IS NULL`] });
	}
	return keys;
}

const UNKEYED_COUNTEREXAMPLE_READS = [
	'src/features/onboarding/server/onboardingCatalogPersistence.server.ts onboarding_template_steps(name,template_id,organization_id)'
];

const HAND_CHECKED_UNREADABLE_SITE_KEYS: Record<string, string> = {
	"src/features/organization/routeIdentity.server.ts eq(isOrganizationIdSegment(segment) ? 'id' : 'url_slug')":
		'id (primary key) or url_slug (organizations_url_slug_key, partial on NOT NULL)'
};

type SingleRowRead = { site: string; table: string; columns: string[] };

const TABLE_IDENTIFIERS: Record<string, () => string[]> = {
	'src/features/deletion-requests/deletionRequestProvider.server.ts:TABLE': () =>
		sourceValues('src/features/deletion-requests/deletionRequestSupport.server.ts', /export const TABLE = ('\w+');/),
	'src/features/personnel/artifactWrites.server.ts:table': () =>
		sourceValues('src/features/personnel/artifactWrites.server.ts', /type ArtifactTable = ([^;]*);/),
	'src/features/training/server/trainingCompletionPersistence.server.ts:TRAINING_COMPLETION_TABLES': () =>
		sourceValues(
			'src/features/training/server/trainingPersistenceMapping.server.ts',
			/export const TRAINING_COMPLETION_TABLES = \{([^}]*)\}/
		)
};

type Chain = {
	tables: string[];
	columns: string[];
	unresolved: string[];
	boundedElsewhere: boolean;
	parameter?: string;
};

const SINGLE_ROW_CALLS = new Set(['single', 'maybeSingle']);
const WRITE_CALLS = new Set(['insert', 'upsert', 'rpc']);
const SINGLE_ROW_CALL_TEXT = /\.(?:maybeSingle|single)\s*(?:<[^()]*>)?\(\)/g;

function unwrap(node: ts.Expression): ts.Expression {
	while (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) {
		node = node.expression;
	}
	return node;
}

function chainTop(node: ts.Node): ts.Expression {
	let top = node as ts.Expression;
	while (
		(ts.isPropertyAccessExpression(top.parent) || ts.isCallExpression(top.parent)) &&
		top.parent.expression === top
	) {
		top = top.parent;
	}
	return top;
}

function findNodes<T extends ts.Node>(root: ts.Node, match: (node: ts.Node) => node is T): T[] {
	const found: T[] = [];
	const visit = (node: ts.Node) => {
		if (match(node)) found.push(node);
		ts.forEachChild(node, visit);
	};
	visit(root);
	return found;
}

function scopeOf(declaration: ts.Node): ts.Node {
	let scope = declaration.parent;
	while (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isFunctionLike(scope)) scope = scope.parent;
	return scope;
}

const isVisibleAt = (declaration: ts.Node, use: ts.Node) => {
	const scope = scopeOf(declaration);
	return scope.pos <= use.pos && use.end <= scope.end;
};

const isCallOf =
	(name: string) =>
	(node: ts.Node): node is ts.CallExpression =>
		ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === name;

function declarationsNamed(source: ts.SourceFile, name: string, use: ts.Node) {
	return findNodes(
		source,
		(candidate): candidate is ts.FunctionDeclaration | ts.VariableDeclaration =>
			(ts.isFunctionDeclaration(candidate) || ts.isVariableDeclaration(candidate)) &&
			candidate.name !== undefined &&
			ts.isIdentifier(candidate.name) &&
			candidate.name.text === name &&
			isVisibleAt(candidate, use)
	);
}

function readChain(file: string, source: ts.SourceFile, expression: ts.Expression, hops = 0): Chain {
	const chain: Chain = { tables: [], columns: [], unresolved: [], boundedElsewhere: false };
	let limitSeen = false;
	let node = unwrap(expression);
	while (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
		const name = node.expression.name.text;
		const [first, second] = node.arguments;
		if (name === 'eq' && first && ts.isStringLiteral(first)) chain.columns.push(first.text);
		else if (name === 'eq' && first) chain.unresolved.push(`eq(${first.getText()})`);
		if (name === 'is' && first && ts.isStringLiteral(first) && second?.kind === ts.SyntaxKind.NullKeyword) {
			chain.columns.push(`${first.text} IS NULL`);
		}
		if (WRITE_CALLS.has(name)) chain.boundedElsewhere = true;
		if (name === 'limit' && !limitSeen) {
			limitSeen = true;
			const rowCapOfOne = node.arguments.length === 1 && ts.isNumericLiteral(first) && first.text === '1';
			if (rowCapOfOne) chain.boundedElsewhere = true;
		}
		if (name === 'from' && first && ts.isStringLiteral(first)) chain.tables = [first.text];
		const identifier = first && ts.isElementAccessExpression(first) ? first.expression : first;
		if (name === 'from' && identifier && ts.isIdentifier(identifier)) {
			chain.tables = TABLE_IDENTIFIERS[`${file}:${identifier.text}`]?.() ?? [];
			chain.parameter = identifier.text;
		}
		if (name === 'from') return chain;
		node = unwrap(node.expression.expression);
	}
	if (hops > 3) return chain;
	const merge = (inner: Chain, tables = inner.tables): Chain => ({
		tables,
		columns: [...chain.columns, ...inner.columns],
		unresolved: [...chain.unresolved, ...inner.unresolved],
		boundedElsewhere: chain.boundedElsewhere || inner.boundedElsewhere
	});
	if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
		const definitions = declarationsNamed(source, node.expression.text, node);
		const froms = definitions.length === 1 ? findNodes(definitions[0], isCallOf('from')) : [];
		if (froms.length !== 1) return chain;
		const inner = readChain(file, source, chainTop(froms[0]), hops + 1);
		const [argument] = node.arguments;
		const named = inner.tables.length === 0 && inner.parameter && argument && ts.isStringLiteral(argument);
		return merge(inner, named ? [argument.text] : inner.tables);
	}
	if (ts.isIdentifier(node)) {
		const use = node;
		const declaration = declarationsNamed(source, use.text, use)
			.filter((candidate) => ts.isVariableDeclaration(candidate) && candidate.end <= use.pos)
			.at(-1) as ts.VariableDeclaration | undefined;
		if (!declaration?.initializer) return chain;
		return merge(readChain(file, source, declaration.initializer, hops + 1));
	}
	return chain;
}

function singleRowReads(): { reads: SingleRowRead[]; unreadable: string[]; unparsed: string[] } {
	const reads: SingleRowRead[] = [];
	const unreadable: string[] = [];
	const unparsed: string[] = [];
	for (const file of globSync('src/**/*.server.ts', { exclude: ['src/**/*.test.ts', 'src/**/*.test-support*.ts'] })) {
		const text = readFileSync(file, 'utf8');
		const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
		const calls: ts.CallExpression[] = [];
		const visit = (node: ts.Node) => {
			if (
				ts.isCallExpression(node) &&
				ts.isPropertyAccessExpression(node.expression) &&
				SINGLE_ROW_CALLS.has(node.expression.name.text)
			) {
				calls.push(node);
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
		if (calls.length !== (text.match(SINGLE_ROW_CALL_TEXT) ?? []).length) unparsed.push(file);
		for (const call of calls) {
			const { tables, columns, unresolved, boundedElsewhere } = readChain(file, source, call);
			if (boundedElsewhere) continue;
			const site = `${file}:${source.getLineAndCharacterOfPosition((call.expression as ts.PropertyAccessExpression).name.getStart()).line + 1}`;
			if (tables.length === 0 || columns.length === 0) unreadable.push(`${file} ${unresolved.join(' ')}`.trim());
			else for (const table of tables) reads.push({ site, table, columns });
		}
	}
	return { reads, unreadable, unparsed };
}

function unkeyedReads(reads: SingleRowRead[], keys: UniqueKey[]): string[] {
	return reads
		.filter(
			(read) =>
				!keys.some((key) => key.table === read.table && key.columns.every((column) => read.columns.includes(column)))
		)
		.map((read) => `${read.site.replace(/:\d+$/, '')} ${read.table}(${read.columns.join(',')})`);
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
		const { reads, unreadable, unparsed } = singleRowReads();
		expect(unparsed).toEqual([]);
		expect(reads.length).toBeGreaterThan(50);
		const unkeyed = unkeyedReads(reads, keys).filter((read) => !UNKEYED_COUNTEREXAMPLE_READS.includes(read));
		expect(unkeyed).toEqual([]);
		expect(unreadable).toEqual(Object.keys(HAND_CHECKED_UNREADABLE_SITE_KEYS));
	});
});

describe('counterexamples', () => {
	it('DB-C4: the onboarding step lookup by template and name reads with .single() though no unique key covers (template_id, name)', () => {
		expect(unkeyedReads(singleRowReads().reads, uniqueKeys())).toEqual(UNKEYED_COUNTEREXAMPLE_READS);
	});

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
