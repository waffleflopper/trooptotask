import type { PersonnelLeaderNote } from './personnelLeaderNote.types';

export interface PersonnelCounselingRecord {
	id: string;
	personnelId: string;
	dateConducted: string;
	title: string;
	summary?: string;
	status: 'uploaded' | 'needs-title' | 'archived';
	conductedBy: string | null;
	uploadedBy: string;
	fileName: string;
	createdAt: string;
	archivedAt?: string | null;
	archivedBy?: string | null;
}

export interface PersonnelCounselingsRead {
	records: PersonnelCounselingRecord[];
	total: number;
	uploaderLabel: string | null;
	coveredMonths: string[];
	lastConductedOn: string | null;
}

export interface PersonnelDocumentsRead {
	records: PersonnelDocument[];
	total: number;
	usedBytes: number;
	capBytes: number;
}

export interface PersonnelDocument {
	id: string;
	personnelId: string;
	title: string;
	fileName: string;
	fileSizeBytes: number;
	contentType: string;
	uploadedBy: string;
	createdAt: string;
	archivedAt?: string | null;
	archivedBy?: string | null;
}

export type PersonnelFollowUpStatus = 'open' | 'completed' | 'archived';

export interface PersonnelFollowUp {
	id: string;
	personnelId: string;
	title: string;
	notes: string;
	dueDate: string | null;
	status: PersonnelFollowUpStatus;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	completedAt: string | null;
	completedBy: string | null;
	archivedAt?: string | null;
	archivedBy?: string | null;
}

export interface PersonnelOpenFollowUps {
	followUps: PersonnelFollowUp[];
	total: number;
}

export interface PersonnelArtifactArchiveState {
	id: string;
	archivedAt: string | null;
}

export interface PersonnelFollowUpLifecycleState extends PersonnelArtifactArchiveState {
	status: PersonnelFollowUpStatus;
}

export type PersonnelArchivedArtifact =
	| ({ kind: 'follow-up' } & PersonnelFollowUp)
	| ({ kind: 'counseling' } & PersonnelCounselingRecord & { archivedAt: string | null })
	| ({ kind: 'document' } & PersonnelDocument & { archivedAt: string | null })
	| ({ kind: 'note' } & PersonnelLeaderNote & { archivedAt: string | null });
