import type { InboxDetailOf, InboxKind } from '../../inboxTypes';

export interface InboxDetailProps<K extends InboxKind> {
	detail: InboxDetailOf<K>;
	onChanged: () => void;
}
