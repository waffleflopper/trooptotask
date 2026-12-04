export const WHATS_NEW_VISIBLE_COUNT = 3;

export const WHATS_NEW_LIMITS = { titleLength: 200, paragraphCount: 30, paragraphLength: 1500 } as const;

export interface WhatsNewEntry {
	id: string;
	title: string;
	paragraphs: string[];
	publishedOn: string | null;
	updatedBy: string | null;
	updatedAt: string;
}

export interface PublishedWhatsNewEntry {
	id: string;
	title: string;
	paragraphs: string[];
	publishedOn: string;
}

export interface WhatsNewListEntry extends WhatsNewEntry {
	shownToUsers: boolean;
}

export interface WhatsNewSaveInput {
	id: string | null;
	title: string;
	paragraphs: string[];
	publishOn?: string;
}

export type WhatsNewValidation =
	| { valid: true; title: string; paragraphs: string[]; publishOn?: string }
	| { valid: false; error: string };

export type WhatsNewSaveResult =
	| { status: 'saved'; id: string; published: boolean }
	| { status: 'invalid'; error: string }
	| { status: 'not_found' };

export type WhatsNewDeleteResult = { status: 'deleted' } | { status: 'not_found' };
