import { loadRatingSchemeEntryEditor, loadRatingSchemeEntryModal } from '$features/rating-scheme';
import type { NeedsYouPanel } from '../../sections/needsYou';
import UpdateStatusPanel from './UpdateStatusPanel.svelte';

export async function openUpdateStatusPanel(orgId: string, entryId: string): Promise<NeedsYouPanel> {
	const [{ default: Modal }, editor] = await Promise.all([
		loadRatingSchemeEntryModal(),
		loadRatingSchemeEntryEditor(orgId, entryId)
	]);
	return { kind: 'updateStatus', component: UpdateStatusPanel, props: { orgId, editor, Modal } };
}
