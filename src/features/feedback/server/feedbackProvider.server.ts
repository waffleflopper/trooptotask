import type { SupabaseClient } from '$lib/server/database';
import { selectAllSupabaseRows } from '$lib/server/supabasePagination.server';
import type { FeedbackExportRow, FeedbackSubmissionStore } from './feedbackPorts.server';

export function createSupabaseFeedbackSubmissionStore(getClient: () => SupabaseClient): FeedbackSubmissionStore {
	return {
		async insertFeedbackSubmission(input) {
			const { error } = await getClient().from('beta_feedback').insert({
				user_id: input.userId,
				user_email: input.userEmail,
				organization_id: input.organizationId,
				organization_name: input.organizationName,
				category: input.category,
				message: input.message,
				page_url: input.pageUrl,
				page_section: input.pageSection,
				error_reference: input.errorReference
			});
			if (error) throw new Error('Failed to insert feedback', { cause: error });
		}
	};
}

export async function listFeedbackExportRows(
	client: SupabaseClient,
	organizationId: string
): Promise<FeedbackExportRow[]> {
	const { data, error } = await selectAllSupabaseRows<FeedbackExportRow>(async (from, to) => {
		const response = await client
			.from('beta_feedback')
			.select(
				'id,user_id,user_email,organization_id,organization_name,category,message,page_url,status,created_at,updated_at,github_issue_number,github_issue_url,page_section'
			)
			.eq('organization_id', organizationId)
			.order('id', { ascending: true })
			.range(from, to);
		return { data: response.data as FeedbackExportRow[] | null, error: response.error };
	});
	if (error) throw new Error('Failed to export feedback', { cause: error });
	return (data ?? []).map((row) => ({ ...row, admin_notes: null }));
}
