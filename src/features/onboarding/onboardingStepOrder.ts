interface OrderedStep {
	id: string;
	sortOrder: number;
	templateStepId?: string | null;
}

function byCodeUnit(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

export function byStepOrder(a: OrderedStep, b: OrderedStep): number {
	return (
		a.sortOrder - b.sortOrder ||
		byCodeUnit(a.templateStepId ?? a.id, b.templateStepId ?? b.id) ||
		byCodeUnit(a.id, b.id)
	);
}
