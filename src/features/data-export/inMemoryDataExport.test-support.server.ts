import type { DataExportLifecycleWriter } from './index.server';
import type { FixtureRowStore } from '$lib/server/adapters/test-support/inMemoryRows.types';

export function createTestDataExportLifecycleWriter(store: FixtureRowStore, orgId: string): DataExportLifecycleWriter {
	return {
		async createProcessing(input) {
			const row = await store.insert<{ id: string }>('data_exports', orgId, {
				requested_by: input.requestedBy,
				status: 'processing',
				created_at: input.createdAt
			});
			return { exportId: row.id };
		},
		async markCompleted(input) {
			const row = await store.findOne<{ status: string }>('data_exports', orgId, { id: input.exportId });
			if (row?.status !== 'processing') throw new Error('No processing export');
			await store.update('data_exports', orgId, input.exportId, {
				status: 'completed',
				completed_at: new Date().toISOString(),
				file_size_bytes: input.fileSizeBytes
			});
		},
		async markFailed(input) {
			const row = await store.findOne<{ status: string }>('data_exports', orgId, { id: input.exportId });
			if (row?.status !== 'processing') throw new Error('No processing export');
			await store.update('data_exports', orgId, input.exportId, {
				status: 'failed',
				completed_at: new Date().toISOString()
			});
		}
	};
}
