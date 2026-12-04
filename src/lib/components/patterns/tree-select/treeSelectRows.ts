export interface TreeSelectOption {
	id: string;
	label: string;
	depth: number;
	count?: number;
	disabled?: boolean;
	aside?: boolean;
}

export interface TreeSelectRow {
	option: TreeSelectOption;
	hasChildren: boolean;
	expanded: boolean;
	parentId: string | null;
	match: boolean;
}

export interface TreeShape {
	parentOf: ReadonlyMap<string, string | null>;
	withChildren: ReadonlySet<string>;
}

export function treeShape(options: readonly TreeSelectOption[]): TreeShape {
	const parentOf = new Map<string, string | null>();
	const withChildren = new Set<string>();
	const path: TreeSelectOption[] = [];
	for (const option of options) {
		while (path.length > 0 && path[path.length - 1].depth >= option.depth) path.pop();
		const parent = option.aside ? undefined : path[path.length - 1];
		parentOf.set(option.id, parent?.id ?? null);
		if (parent) withChildren.add(parent.id);
		path.push(option);
	}
	return { parentOf, withChildren };
}

export function ancestorsOf(shape: TreeShape, id: string): string[] {
	const ancestors: string[] = [];
	for (let parent = shape.parentOf.get(id) ?? null; parent; parent = shape.parentOf.get(parent) ?? null) {
		ancestors.push(parent);
	}
	return ancestors;
}

export function visibleRows(
	options: readonly TreeSelectOption[],
	shape: TreeShape,
	expanded: ReadonlySet<string>,
	query: string
): TreeSelectRow[] {
	const needle = query.trim().toLocaleLowerCase();
	const row = (option: TreeSelectOption, open: boolean, match = true): TreeSelectRow => ({
		option,
		hasChildren: shape.withChildren.has(option.id),
		expanded: open && shape.withChildren.has(option.id),
		parentId: shape.parentOf.get(option.id) ?? null,
		match
	});
	if (needle) {
		const matches = new Set<string>();
		const opened = new Set<string>();
		for (const option of options) {
			if (!option.label.toLocaleLowerCase().includes(needle)) continue;
			matches.add(option.id);
			for (const ancestor of ancestorsOf(shape, option.id)) opened.add(ancestor);
		}
		return options
			.filter((option) => matches.has(option.id) || opened.has(option.id))
			.map((option) => row(option, opened.has(option.id), matches.has(option.id)));
	}
	return options
		.filter((option) => ancestorsOf(shape, option.id).every((ancestor) => expanded.has(ancestor)))
		.map((option) => row(option, expanded.has(option.id)));
}

export function impliedIds(shape: TreeShape, value: readonly string[]): Set<string> {
	const chosen = new Set(value);
	const implied = new Set<string>();
	for (const id of shape.parentOf.keys()) {
		if (ancestorsOf(shape, id).some((ancestor) => chosen.has(ancestor))) implied.add(id);
	}
	return implied;
}

export function toggleSelection(
	options: readonly TreeSelectOption[],
	shape: TreeShape,
	value: readonly string[],
	id: string
): string[] {
	const chosen = new Set(value);
	if (chosen.has(id)) chosen.delete(id);
	else if (ancestorsOf(shape, id).some((ancestor) => chosen.has(ancestor))) return [...value];
	else chosen.add(id);
	const covered = (node: string) => ancestorsOf(shape, node).some((ancestor) => chosen.has(ancestor));
	const known = options.filter((option) => chosen.has(option.id) && !covered(option.id)).map((option) => option.id);
	const unknown = value.filter((node) => chosen.has(node) && !shape.parentOf.has(node));
	return [...known, ...unknown];
}
