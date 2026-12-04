import type { CalendarCatalogPersistence, SavedAssignmentType } from './contracts';

export function listAssignmentTypes(
	catalogs: Pick<CalendarCatalogPersistence, 'listAssignmentTypes'>
): Promise<SavedAssignmentType[]> {
	return catalogs.listAssignmentTypes();
}

export function listAssignmentTypeTargets(
	catalogs: Pick<CalendarCatalogPersistence, 'listAssignmentTypeTargets'>,
	ids: string[]
): Promise<Array<{ id: string; assignTo: 'personnel' | 'group' }>> {
	return catalogs.listAssignmentTypeTargets(ids);
}
