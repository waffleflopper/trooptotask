import { loadRatingSchemeEntryEditor, loadRatingSchemeEntryModal } from '$features/rating-scheme';
import { needsYouPanel, type NeedsYouPanel } from '../../sections/needsYou';
import UpdateStatusPanel from './UpdateStatusPanel.svelte';

export async function openUpdateStatusPanel(orgId: string, entryId: string): Promise<NeedsYouPanel> {
	const [{ default: Modal }, editor] = await Promise.all([
		loadRatingSchemeEntryModal(),
		loadRatingSchemeEntryEditor(orgId, entryId)
	]);
	return needsYouPanel(UpdateStatusPanel, { orgId, editor, Modal });
}
