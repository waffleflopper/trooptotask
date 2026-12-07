import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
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

function checkValues(column: string): string[] {
	const [table, name] = column.split('.');
	const constraint = `${table}_${name}_check`;
	const line = SCHEMA.split('\n').find((row) => row.includes(`CONSTRAINT ${constraint} CHECK`));
	if (!line) throw new Error(`no CHECK constraint ${constraint} in current-schema.sql`);
	const allowed = `\\(${name} = ANY \\(ARRAY\\[('[^']*'::text(?:, '[^']*'::text)*)\\]\\)\\)`;
	const predicate = new RegExp(`CHECK \\((?:${allowed}|\\(\\(${name} IS NULL\\) OR ${allowed}\\))\\),?$`).exec(line);
	if (!predicate) throw new Error(`${constraint} does not allow a plain list of ${name} values: ${line.trim()}`);
	return quoted(predicate[1] ?? predicate[2]);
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
		databaseValues: () => checkValues('calendar_taskings.status'),
		typeScriptValues: () =>
			sourceValues('src/features/calendar/taskings/taskingReadModel.ts', /status: z\.enum\(\[([^\]]*)\]\)/)
	},
	{
		column: 'rating_scheme_entries.eval_type',
		databaseValues: () => checkValues('rating_scheme_entries.eval_type'),
		typeScriptValues: () =>
			sourceValues(
				'src/features/rating-scheme/server/ratingSchemeEntryMapping.server.ts',
				/evalType: z\.enum\(\[([^\]]*)\]\)/
			)
	},
	{
		column: 'rating_scheme_entries.workflow_status',
		databaseValues: () => checkValues('rating_scheme_entries.workflow_status'),
		typeScriptValues: () => WORKFLOW_STEPS.map((step) => step.value)
	},
	{
		column: 'special_days.type',
		databaseValues: () => checkValues('special_days.type'),
		typeScriptValues: () => sourceValues('src/features/calendar/contracts.ts', /type: z\.enum\(\[([^\]]*)\]\)/)
	},
	{
		column: 'onboarding_template_steps.step_type',
		databaseValues: () => checkValues('onboarding_template_steps.step_type'),
		typeScriptValues: () =>
			sourceValues('src/features/onboarding/onboarding.types.ts', /type OnboardingStepType = ([^;]*);/)
	},
	{
		column: 'onboarding_step_progress.step_type',
		databaseValues: () => checkValues('onboarding_step_progress.step_type'),
		typeScriptValues: () =>
			sourceValues('src/features/onboarding/onboarding.types.ts', /type OnboardingStepType = ([^;]*);/)
	},
	{
		column: 'personnel_onboardings.status',
		databaseValues: () => checkValues('personnel_onboardings.status'),
		typeScriptValues: () =>
			sourceValues('src/features/onboarding/onboarding.types.ts', /type OnboardingStatus = ([^;]*);/)
	},
	{
		column: 'personnel_follow_ups.status',
		databaseValues: () => checkValues('personnel_follow_ups.status'),
		typeScriptValues: () =>
			sourceValues('src/features/personnel/personnelArtifact.types.ts', /type PersonnelFollowUpStatus = ([^;]*);/)
	},
	{
		column: 'status_types.roster_effect',
		databaseValues: () => checkValues('status_types.roster_effect'),
		typeScriptValues: () => rosterEffectSchema.options
	},
	{
		column: 'assignment_types.roster_weekend_mode',
		databaseValues: () => checkValues('assignment_types.roster_weekend_mode'),
		typeScriptValues: () => weekendModeSchema.options
	},
	{
		column: 'assignment_types.assign_to',
		databaseValues: () => checkValues('assignment_types.assign_to'),
		typeScriptValues: () => sourceValues('src/features/calendar/contracts.ts', /assignTo: z\.enum\(\[([^\]]*)\]\)/)
	},
	{
		column: 'deletion_requests.status',
		databaseValues: () => checkValues('deletion_requests.status'),
		typeScriptValues: () => DELETION_REQUEST_STATUSES
	},
	{
		column: 'organization_rank_catalog.category',
		databaseValues: () => checkValues('organization_rank_catalog.category'),
		typeScriptValues: () => sourceValues('src/features/personnel/rankCatalog.ts', /type RankCategory = ([^;]*);/)
	},
	{
		column: 'organization_rank_catalog.source',
		databaseValues: () => checkValues('organization_rank_catalog.source'),
		typeScriptValues: () =>
			sourceValues('src/features/personnel/rankCatalogContracts.ts', /type OrganizationRankCatalogSource = ([^;]*);/)
	},
	{
		column: 'beta_feedback.category',
		databaseValues: () => checkValues('beta_feedback.category'),
		typeScriptValues: () => sourceValues('src/features/feedback/contracts.ts', /type FeedbackCategory = ([^;]*);/)
	},
	{
		column: 'beta_feedback.status',
		databaseValues: () => checkValues('beta_feedback.status'),
		typeScriptValues: () => sourceValues('src/features/feedback/contracts.ts', /type FeedbackStatus = ([^;]*);/)
	},
	{
		column: 'sign_in_rosters.sort_by',
		databaseValues: () => checkValues('sign_in_rosters.sort_by'),
		typeScriptValues: () => sourceValues('src/features/sign-in-rosters/sign-in-rosters.types.ts', /sortBy: ([^;]*);/)
	},
	{
		column: 'roster_starting_numbers.track',
		databaseValues: () => checkValues('roster_starting_numbers.track'),
		typeScriptValues: () =>
			sourceValues(
				'src/features/calendar/calendarPersistenceMapping.server.ts',
				/const trackSchema = z\.enum\(\[([^\]]*)\]\)/
			)
	},
	{
		column: 'roster_starting_numbers.origin',
		databaseValues: () => checkValues('roster_starting_numbers.origin'),
		typeScriptValues: () => sourceValues('src/features/calendar/roster/rosterTypes.ts', /readonly origin: ([^;]*);/)
	},
	{
		column: 'daily_assignments.source',
		databaseValues: () => checkValues('daily_assignments.source'),
		typeScriptValues: () =>
			sourceValues('src/features/calendar/roster/rosterTypes.ts', /type AssignmentSource = ([^;]*);/)
	},
	{
		column: 'organization_memberships.member_preset',
		databaseValues: () => checkValues('organization_memberships.member_preset'),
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
		databaseValues: () => checkValues('organization_memberships.access_scope_kind'),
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
		databaseValues: () => checkValues('platform_error_groups.kind'),
		typeScriptValues: () => ERROR_KINDS
	},
	{
		column: 'platform_error_groups.origin',
		databaseValues: () => checkValues('platform_error_groups.origin'),
		typeScriptValues: () => sourceValues('src/features/error-reporting/contracts.ts', /type ErrorOrigin = ([^;]*);/)
	},
	{
		column: 'access_requests.status',
		databaseValues: () => checkValues('access_requests.status'),
		typeScriptValues: () => sourceValues('src/features/identity/contracts.ts', /type AccessRequestStatus = ([^;]*);/)
	},
	{
		column: 'organization_invitation_email_outbox.status',
		databaseValues: () => checkValues('organization_invitation_email_outbox.status'),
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

const HAND_CHECKED_UNREADABLE_SITES: Record<string, { table: string; keys: string[][] }> = {
	"src/features/organization/routeIdentity.server.ts supabase .from('organizations') .select('id, name, url_slug, suspended_at, disabled_features, created_at') .eq(isOrganizationIdSegment(segment) ? 'id' : 'url_slug', segment) .maybeSingle() in function 04bd992a05bb":
		{ table: 'organizations', keys: [['id'], ['url_slug']] },
	'src/features/sign-in-rosters/rosterPersistence.server.ts query.single() in function 45e23db4efed': {
		table: 'sign_in_rosters',
		keys: [['id']]
	}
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

type Chain = { tables: string[]; columns: string[]; caps: string[]; writes: boolean };

type Scan = {
	checker: ts.TypeChecker;
	file: string;
	source: ts.SourceFile;
	tableArguments: Map<ts.Declaration, string>;
};

const SINGLE_ROW_CALLS = new Set(['single', 'maybeSingle']);
const WRITE_CALLS = new Set(['insert', 'upsert', 'rpc']);
const CAP_CALLS = new Set(['limit', 'range']);
const SINGLE_ROW_CALL_TEXT = /\.(?:maybeSingle|single)\s*(?:<[^()]*>)?\(\)/g;
const MAX_HOPS = 3;
const COMPUTED_CALLS_THAT_ARE_NOT_QUERIES = [
	'src/features/data-export/organizationExport.server.ts reads[section.key]()',
	"src/features/organization/setup/setupFlow.svelte.ts (save ?? (() => this.answerUnlessSettled(step.key, 'reviewed')))()",
	'src/lib/components/patterns/reorder-list/reorder-controller.svelte.ts getContext<() => string>(ITEM)()',
	'src/lib/components/ui/data-table/useDataTable.svelte.ts (option as () => T | undefined)()',
	"src/features/dashboard/server/dashboardTaskings.server.ts dashboardSourceAccess(ctx)('taskingAttention')",
	'src/features/identity/passwordRecoveryRequest.server.ts (deps.checkRateLimit ?? checkForgotPasswordRateLimit)({ email, ip })',
	'src/routes/org/[orgId]/personnel/+page.server.ts (deps.loadSignals ?? loadSignals)(event, asOf)',
	'src/routes/org/[orgId]/rootOrgLayoutLoad.server.ts (deps.streamSetupEntry ?? streamOrganizationSetupEntry)({ locals, cookies, orgId: data.shell.org.id })'
];

function unwrap(node: ts.Expression): ts.Expression {
	while (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) {
		node = node.expression;
	}
	return node;
}

function chainTop(node: ts.Expression): ts.Expression {
	let top = node;
	while (
		(ts.isPropertyAccessExpression(top.parent) || ts.isCallExpression(top.parent)) &&
		top.parent.expression === top
	) {
		top = top.parent;
	}
	return top;
}

function chainRoot(node: ts.Expression): { root: ts.Expression; methods: string[] } {
	const methods: string[] = [];
	node = unwrap(node);
	while (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
		methods.push(node.expression.name.text);
		node = unwrap(node.expression.expression);
	}
	return { root: node, methods };
}

function declarationOf(scan: Scan, identifier: ts.Identifier): ts.Declaration | undefined {
	const { parent } = identifier;
	const symbol = ts.isShorthandPropertyAssignment(parent)
		? scan.checker.getShorthandAssignmentValueSymbol(parent)
		: ts.isExportSpecifier(parent)
			? scan.checker.getExportSpecifierLocalTargetSymbol(parent)
			: scan.checker.getSymbolAtLocation(identifier);
	const declarations = symbol?.declarations ?? [];
	return declarations.length === 1 ? declarations[0] : undefined;
}

function referencesOf(scan: Scan, declaration: ts.NamedDeclaration): ts.Identifier[] {
	const references: ts.Identifier[] = [];
	const visit = (node: ts.Node) => {
		if (ts.isIdentifier(node) && node !== declaration.name && declarationOf(scan, node) === declaration) {
			references.push(node);
		}
		ts.forEachChild(node, visit);
	};
	visit(scan.source);
	return references;
}

function isSingleRowCall(node: ts.Expression): boolean {
	return (
		ts.isCallExpression(node) &&
		ts.isPropertyAccessExpression(node.expression) &&
		SINGLE_ROW_CALLS.has(node.expression.name.text)
	);
}

function isNarrowingAssignment(scan: Scan, node: ts.Node, declaration: ts.Declaration): boolean {
	if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
	if (!ts.isIdentifier(node.left) || declarationOf(scan, node.left) !== declaration) return false;
	const { root, methods } = chainRoot(node.right);
	return (
		ts.isIdentifier(root) &&
		declarationOf(scan, root) === declaration &&
		methods.length > 0 &&
		!methods.some((method) => CAP_CALLS.has(method) || method === 'from' || SINGLE_ROW_CALLS.has(method))
	);
}

function isInNarrowingAssignment(scan: Scan, reference: ts.Identifier, declaration: ts.Declaration): boolean {
	const assignment = ts.isBinaryExpression(reference.parent) ? reference.parent : chainTop(reference).parent;
	return isNarrowingAssignment(scan, assignment, declaration);
}

function flowTarget(reference: ts.Identifier): ts.Node | undefined {
	const { methods } = chainRoot(chainTop(reference));
	if (methods.some((method) => CAP_CALLS.has(method) || SINGLE_ROW_CALLS.has(method))) return undefined;
	let node: ts.Node = chainTop(reference);
	while (
		ts.isParenthesizedExpression(node.parent) ||
		(ts.isConditionalExpression(node.parent) && node.parent.condition !== node)
	) {
		node = node.parent;
	}
	const holder = node.parent;
	const flows =
		(ts.isVariableDeclaration(holder) && holder.initializer === node && isConst(holder)) ||
		(ts.isReturnStatement(holder) && holder.expression === node) ||
		(ts.isArrowFunction(holder) && holder.body === node);
	return flows ? holder : undefined;
}

function referencesAreSafe(scan: Scan, declaration: ts.VariableDeclaration): boolean {
	const references = referencesOf(scan, declaration).filter(
		(reference) => !isInNarrowingAssignment(scan, reference, declaration)
	);
	if (references.every((reference) => isSingleRowCall(chainTop(reference)))) return true;
	const targets = new Set(references.map(flowTarget));
	return targets.size === 1 && !targets.has(undefined);
}

function isConst(declaration: ts.VariableDeclaration): boolean {
	return ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const) !== 0;
}

function helperFunction(scan: Scan, declaration: ts.Declaration): ts.SignatureDeclaration | undefined {
	const fn =
		ts.isVariableDeclaration(declaration) && declaration.initializer && isConst(declaration)
			? unwrap(declaration.initializer)
			: declaration;
	if (!ts.isFunctionDeclaration(fn) && !ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return undefined;
	if (fn.asteriskToken || !fn.body) return undefined;
	const named = declaration as ts.NamedDeclaration;
	const onlyCalled = referencesOf(scan, named).every(
		(reference) => ts.isCallExpression(reference.parent) && reference.parent.expression === reference
	);
	return onlyCalled ? fn : undefined;
}

function returnedExpression(fn: ts.SignatureDeclaration): ts.Expression | undefined {
	const body = (fn as ts.FunctionLikeDeclarationBase).body;
	if (!body) return undefined;
	if (!ts.isBlock(body)) return body;
	const returns: ts.ReturnStatement[] = [];
	const visit = (node: ts.Node) => {
		if (ts.isReturnStatement(node)) returns.push(node);
		if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
	};
	body.statements.forEach(visit);
	return returns.length === 1 ? returns[0].expression : undefined;
}

function tableNames(scan: Scan, argument: ts.Expression | undefined): string[] {
	if (!argument) return [];
	if (ts.isStringLiteral(argument)) return [argument.text];
	const identifier = ts.isElementAccessExpression(argument) ? argument.expression : argument;
	if (!ts.isIdentifier(identifier)) return [];
	const declaration = declarationOf(scan, identifier);
	if (!declaration) return [];
	const passedOnly = (reference: ts.Identifier) =>
		ts.isCallExpression(reference.parent) && reference.parent.arguments.includes(reference);
	if (ts.isParameter(declaration) && !referencesOf(scan, declaration).every(passedOnly)) return [];
	const passed = scan.tableArguments.get(declaration);
	if (passed) return [passed];
	if (ts.isVariableDeclaration(declaration) && isConst(declaration) && declaration.initializer) {
		const initializer = unwrap(declaration.initializer);
		if (ts.isStringLiteral(initializer)) return [initializer.text];
	}
	if (ts.isImportSpecifier(declaration) || ts.isParameter(declaration)) {
		return TABLE_IDENTIFIERS[`${scan.file}:${identifier.text}`]?.() ?? [];
	}
	return [];
}

function bothBranches(
	scan: Scan,
	conditional: ts.ConditionalExpression,
	hops: number,
	scope: ts.Node | undefined
): Chain | undefined {
	const whenTrue = readChain(scan, conditional.whenTrue, hops + 1, scope);
	const whenFalse = readChain(scan, conditional.whenFalse, hops + 1, scope);
	if (!whenTrue || !whenFalse) return undefined;
	const same = (left: string[], right: string[]) => [...left].sort().join() === [...right].sort().join();
	if (!same(whenTrue.tables, whenFalse.tables) || !same(whenTrue.caps, whenFalse.caps)) return undefined;
	if (whenTrue.writes !== whenFalse.writes) return undefined;
	return {
		tables: whenTrue.tables,
		columns: whenTrue.columns.filter((column) => whenFalse.columns.includes(column)),
		caps: whenTrue.caps,
		writes: whenTrue.writes
	};
}

function readChain(scan: Scan, expression: ts.Expression, hops = 0, scope?: ts.Node): Chain | undefined {
	const chain: Chain = { tables: [], columns: [], caps: [], writes: false };
	let node = unwrap(expression);
	while (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
		const name = node.expression.name.text;
		const [first, second] = node.arguments;
		if (name === 'eq' && first && ts.isStringLiteral(first)) chain.columns.push(first.text);
		if (name === 'is' && first && ts.isStringLiteral(first) && second?.kind === ts.SyntaxKind.NullKeyword) {
			chain.columns.push(`${first.text} IS NULL`);
		}
		if (WRITE_CALLS.has(name)) chain.writes = true;
		if (name === 'rpc') return chain;
		if (CAP_CALLS.has(name)) {
			const rowCapOfOne =
				name === 'limit' && node.arguments.length === 1 && ts.isNumericLiteral(first) && first.text === '1';
			chain.caps.push(rowCapOfOne ? 'limit(1)' : node.getText());
		}
		if (name === 'from') {
			chain.tables = tableNames(scan, first);
			return chain;
		}
		node = unwrap(node.expression.expression);
	}
	if (hops >= MAX_HOPS) return undefined;
	const merge = (inner: Chain | undefined): Chain | undefined =>
		inner && {
			tables: inner.tables,
			columns: [...chain.columns, ...inner.columns],
			caps: [...chain.caps, ...inner.caps],
			writes: chain.writes || inner.writes
		};
	if (ts.isConditionalExpression(node)) return merge(bothBranches(scan, node, hops, scope));
	if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
		const declaration = declarationOf(scan, node.expression);
		const fn = declaration && helperFunction(scan, declaration);
		const returned = fn && returnedExpression(fn);
		if (!fn || !returned) return undefined;
		fn.parameters.forEach((parameter, index) => {
			const argument = node.arguments[index];
			if (argument && ts.isStringLiteral(argument)) scan.tableArguments.set(parameter, argument.text);
		});
		const inner = readChain(scan, returned, hops + 1, fn);
		fn.parameters.forEach((parameter) => scan.tableArguments.delete(parameter));
		return merge(inner);
	}
	if (ts.isIdentifier(node)) {
		const declaration = declarationOf(scan, node);
		if (
			!declaration ||
			!ts.isVariableDeclaration(declaration) ||
			!ts.isIdentifier(declaration.name) ||
			!declaration.initializer ||
			(scope && (declaration.pos < scope.pos || declaration.end > scope.end)) ||
			!referencesAreSafe(scan, declaration)
		) {
			return undefined;
		}
		return merge(readChain(scan, declaration.initializer, hops + 1, scope));
	}
	return undefined;
}

function capsAfter(call: ts.CallExpression): string[] {
	const caps: string[] = [];
	for (let node: ts.Node = chainTop(call); node !== call; node = (node as ts.CallExpression).expression) {
		if (ts.isPropertyAccessExpression(node)) continue;
		const callee = (node as ts.CallExpression).expression;
		if (ts.isPropertyAccessExpression(callee) && CAP_CALLS.has(callee.name.text)) caps.push(node.getText());
	}
	return caps;
}

function isFunctionLiteral(node: ts.Expression): boolean {
	const inner = unwrap(node);
	return ts.isArrowFunction(inner) || ts.isFunctionExpression(inner);
}

function hidesSingleRowCall(scan: Scan, node: ts.Node): boolean {
	if (ts.isCallExpression(node)) {
		const callee = node.expression;
		if (!scan.file.endsWith('.server.ts') && (node.arguments.length > 0 || isFunctionLiteral(callee))) return false;
		if (ts.isParenthesizedExpression(callee) || ts.isNonNullExpression(callee)) return true;
		return (
			!ts.isIdentifier(callee) &&
			!ts.isPropertyAccessExpression(callee) &&
			callee.kind !== ts.SyntaxKind.ImportKeyword &&
			callee.kind !== ts.SyntaxKind.SuperKeyword
		);
	}
	const named = ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : undefined;
	if (!named || !SINGLE_ROW_CALLS.has(named)) return false;
	const declaration = ts.isIdentifier(node) ? declarationOf(scan, node) : undefined;
	if (declaration && ts.isFunctionDeclaration(declaration)) return false;
	const access = node.parent;
	return !(
		ts.isPropertyAccessExpression(access) &&
		access.name === node &&
		ts.isCallExpression(access.parent) &&
		access.parent.expression === access
	);
}

function outermostFunctionHash(node: ts.Node): string {
	let outermost = node;
	for (let at = node; !ts.isSourceFile(at); at = at.parent) {
		if (ts.isFunctionLike(at)) outermost = at;
	}
	return createHash('sha256').update(outermost.getText()).digest('hex').slice(0, 12);
}

function svelteNamesSingleRowCall(source: string): boolean {
	let named = false;
	JSON.stringify(parse(source, { modern: true }), (_key, value) => {
		if (value?.type === 'Identifier' && SINGLE_ROW_CALLS.has(value.name)) named = true;
		if (value?.type === 'Literal' && SINGLE_ROW_CALLS.has(value.value)) named = true;
		return typeof value === 'bigint' ? String(value) : value;
	});
	return named;
}

const SCAN_TIMEOUT_MS = 60_000;

type SingleRowScan = { reads: SingleRowRead[]; unreadable: string[]; unparsed: string[] };

let singleRowScan: SingleRowScan | undefined;

function singleRowReads(): SingleRowScan {
	return (singleRowScan ??= scanSingleRowReads());
}

function scanSingleRowReads(): SingleRowScan {
	const reads: SingleRowRead[] = [];
	const unreadable: string[] = [];
	const unparsed: string[] = [];
	const files = globSync('src/**/*.{ts,js}', {
		exclude: ['src/**/*.test.{ts,js}', 'src/**/*.test-support*.{ts,js}']
	});
	const program = ts.createProgram(files, {
		noResolve: true,
		noLib: true,
		allowJs: true,
		types: [],
		target: ts.ScriptTarget.Latest
	});
	const checker = program.getTypeChecker();
	for (const file of files) {
		const source = program.getSourceFile(file)!;
		const scan: Scan = { checker, file, source, tableArguments: new Map() };
		const calls: ts.CallExpression[] = [];
		const visit = (node: ts.Node) => {
			if (ts.isCallExpression(node) && isSingleRowCall(node)) calls.push(node);
			const computed = hidesSingleRowCall(scan, node)
				? `${file} ${(ts.isCallExpression(node) ? node : node.parent).getText().replace(/\s+/g, ' ')}`
				: '';
			if (computed && !COMPUTED_CALLS_THAT_ARE_NOT_QUERIES.includes(computed)) unparsed.push(computed);
			ts.forEachChild(node, visit);
		};
		visit(source);
		if (calls.length !== (source.text.match(SINGLE_ROW_CALL_TEXT) ?? []).length) unparsed.push(file);
		for (const call of calls) {
			const chain = readChain(scan, call);
			if (chain?.writes) continue;
			const caps = [...capsAfter(call), ...(chain?.caps ?? [])];
			if (caps.length === 1 && caps[0] === 'limit(1)') continue;
			const site = `${file}:${source.getLineAndCharacterOfPosition(call.getStart()).line + 1}`;
			if (!chain || chain.tables.length === 0 || chain.columns.length === 0 || caps.length > 0) {
				unreadable.push(`${file} ${call.getText()} in function ${outermostFunctionHash(call)}`.replace(/\s+/g, ' '));
			} else for (const table of chain.tables) reads.push({ site, table, columns: chain.columns });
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
	it('no Svelte component names single or maybeSingle in its code', () => {
		const components = globSync('src/**/*.svelte');
		expect(components.length).toBeGreaterThan(100);
		expect(components.filter((file) => svelteNamesSingleRowCall(readFileSync(file, 'utf8')))).toEqual([]);
	});

	it.each(ENUM_PAIRS)(
		'PROVEN: $column allows exactly the values the TypeScript union names',
		({ databaseValues, typeScriptValues }) => {
			expect(sorted(databaseValues())).toEqual(sorted(typeScriptValues()));
		}
	);

	it(
		'PROVEN: every single-row read in src TypeScript and JavaScript filters on a unique key, so it never sees two rows',
		() => {
			const keys = uniqueKeys();
			const { reads, unreadable, unparsed } = singleRowReads();
			expect(unparsed).toEqual([]);
			expect(reads.length).toBeGreaterThan(50);
			const unkeyed = unkeyedReads(reads, keys).filter((read) => !UNKEYED_COUNTEREXAMPLE_READS.includes(read));
			expect(unkeyed).toEqual([]);
			expect(unreadable.toSorted()).toEqual(Object.keys(HAND_CHECKED_UNREADABLE_SITES).toSorted());
			for (const { table, keys: needed } of Object.values(HAND_CHECKED_UNREADABLE_SITES)) {
				for (const columns of needed) {
					expect(keys.some((key) => key.table === table && key.columns.join() === columns.join())).toBe(true);
				}
			}
		},
		SCAN_TIMEOUT_MS
	);

	it('HOLDS (tested): the Rating Scheme create schema refuses what the Rating Scheme trigger refuses', () => {
		const rated = '00000000-0000-4000-8000-0000000000a1';
		const entry = {
			ratedPersonId: rated,
			evalType: 'OER',
			ratingPeriodStart: '2027-01-01',
			ratingPeriodEnd: '2027-12-31'
		};
		expect(ratingSchemeEntryCreateSchema.safeParse(entry).success).toBe(true);
		expect(ratingSchemeEntryCreateSchema.safeParse({ ...entry, ratingPeriodEnd: '2027-01-01' }).success).toBe(true);
		expect(
			ratingSchemeEntryCreateSchema.safeParse({
				...entry,
				ratingPeriodStart: '2027-12-31',
				ratingPeriodEnd: '2027-01-01'
			}).success
		).toBe(false);
		for (const field of ['raterPersonId', 'intermediateRaterPersonId', 'seniorRaterPersonId']) {
			expect(ratingSchemeEntryCreateSchema.safeParse({ ...entry, [field]: rated }).success, field).toBe(false);
		}
		const trigger =
			/CREATE FUNCTION organization_private\.require_rating_scheme_entry_integrity\(\)[\s\S]*?\n\$\$;/.exec(
				SCHEMA
			)?.[0] ?? '';
		expect(trigger).toMatch(/NEW\.rating_period_start > NEW\.rating_period_end/);
		expect(trigger).toContain('The rating period cannot end before it starts');
		expect(trigger).toContain('The rated Soldier cannot be their own rater, intermediate rater or senior rater');
		for (const column of ['rater_person_id', 'intermediate_rater_person_id', 'senior_rater_person_id']) {
			expect(trigger, column).toMatch(new RegExp(`NEW\\.${column} = NEW\\.rated_person_id`));
			expect(trigger, column).toMatch(new RegExp(`NEW\\.${column} IS DISTINCT FROM prior\\.${column}`));
		}
		expect(SCHEMA).not.toMatch(/CONSTRAINT rating_scheme_entries_(period_order|no_self_rating)_check/);
	});
});

describe('counterexamples', () => {
	it(
		'DB-C4: the onboarding step lookup by template and name reads with .single() though no unique key covers (template_id, name)',
		() => {
			expect(unkeyedReads(singleRowReads().reads, uniqueKeys())).toEqual(UNKEYED_COUNTEREXAMPLE_READS);
		},
		SCAN_TIMEOUT_MS
	);
});
