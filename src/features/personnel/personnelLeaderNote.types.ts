export interface PersonnelLeaderNote {
	id: string;
	personnelId: string;
	author: string;
	text: string;
	createdAt: string;
	archivedAt: string | null;
	archivedBy: string | null;
}
