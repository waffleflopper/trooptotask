import type { PersonnelFollowUp, PersonnelArchivedArtifact } from './personnelArtifact.types';
import type { PersonnelLeaderNote } from './personnelLeaderNote.types';
import type { PersonnelExtendedInfo } from './personnelExtendedInfo.types';
import type { Personnel } from './personnel.types';
import type { PersonnelAttention } from './personnelReadiness.types';

export interface PersonnelDetailHeader {
	person: Personnel;
	dodId: string | null;
	basd: string | null;
	dateOfRank: string | null;
}

export interface PersonnelDetailTabCounts {
	log: number;
	archived: number;
}

export interface PersonnelDetailLayoutStreams {
	availabilityToday: Promise<PersonnelAvailabilityToday | null>;
	tabCounts: Promise<PersonnelDetailTabCounts | null>;
	readinessBadge: Promise<PersonnelAttention['readinessBadge'] | null>;
}

export interface PersonnelLogNotes {
	notes: PersonnelLeaderNote[];
	total: number;
}

export interface PersonnelLogPageData {
	followUps: Promise<PersonnelFollowUp[]>;
	notes: Promise<PersonnelLogNotes>;
}

export interface PersonnelDataSheetPageData {
	dataSheet: Promise<PersonnelExtendedInfo | null>;
}

export interface PersonnelArchivedPageData {
	archived: Promise<PersonnelArchivedArtifact[]>;
}

export interface PersonnelAvailabilityToday {
	value: string;
	detail: string;
	tone: 'good' | 'watch';
}
