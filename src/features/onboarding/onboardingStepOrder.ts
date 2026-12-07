interface OrderedStep {
	id: string;
	sortOrder: number;
}

export function byStepOrder(a: OrderedStep, b: OrderedStep): number {
	if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
