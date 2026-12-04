import type { CalendarCatalogPersistence, SavedStatusType } from './contracts';

export function listStatusTypes(
	catalogs: Pick<CalendarCatalogPersistence, 'listStatusTypes'>
): Promise<SavedStatusType[]> {
	return catalogs.listStatusTypes();
}

export function listStatusTypeLabels(
	catalogs: Pick<CalendarCatalogPersistence, 'listStatusTypeLabels'>
): Promise<Array<{ id: string; name: string }>> {
	return catalogs.listStatusTypeLabels();
}
