import type { PlatformAnnouncement, WhatsNewListEntry } from '../../contracts';

type Streamed<T> = Promise<({ status: 'loaded' } & T) | { status: 'failed' }>;

export interface AnnouncementBannersPageData {
	adminUserId: string;
	banners: Streamed<{ announcements: PlatformAnnouncement[] }>;
	dismissals: Streamed<{ counts: Record<string, number> }>;
}

export interface WhatsNewPageData {
	adminUserId: string;
	entries: Streamed<{ entries: WhatsNewListEntry[] }>;
}

export type AnnouncementPageForm = { error?: string; success?: boolean } | null | undefined;
