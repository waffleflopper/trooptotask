import type { Component } from 'svelte';
import type { InboxItem, InboxItemOf, InboxKind } from '../../inboxTypes';
import { formatAdminLabel } from '../adminTheme';
import AccessRequestDetail from './AccessRequestDetail.svelte';
import type { InboxDetailProps } from './inboxDetailProps';
import FeedbackDetail from './FeedbackDetail.svelte';
import SetupEmailDetail from './SetupEmailDetail.svelte';
import type { InboxTone } from './inboxTones';

export interface InboxKindView<K extends InboxKind> {
	label: string;
	filterLabel: string;
	tone: InboxTone;
	badge?: string;
	eyebrow: (item: InboxItemOf<K>) => string;
	Detail: Component<InboxDetailProps<K>>;
}

export const INBOX_KIND_VIEWS: { [K in InboxKind]: InboxKindView<K> } = {
	accessRequest: {
		label: 'Access request',
		filterLabel: 'Access',
		tone: 'accent',
		badge: 'Closed beta',
		eyebrow: (item) => `Access request · ${item.outcome ? formatAdminLabel(item.outcome) : 'Closed beta'}`,
		Detail: AccessRequestDetail
	},
	setupEmailFailed: {
		label: 'Setup email failed',
		filterLabel: 'Setup emails',
		tone: 'danger',
		eyebrow: (item) => `Setup email · ${item.reason === 'bounced' ? 'Bounced' : 'Expired unused'}`,
		Detail: SetupEmailDetail
	},
	feedback: {
		label: 'Feedback',
		filterLabel: 'Feedback',
		tone: 'info',
		eyebrow: (item) => `Feedback · ${formatAdminLabel(item.category)}${item.closedAt ? ' · Closed' : ''}`,
		Detail: FeedbackDetail
	}
};

export function detailComponentFor(kind: InboxKind) {
	return INBOX_KIND_VIEWS[kind].Detail as Component<InboxDetailProps<InboxKind>>;
}

export function eyebrowFor(item: InboxItem): string {
	return (INBOX_KIND_VIEWS[item.kind].eyebrow as (item: InboxItem) => string)(item);
}
