export interface PolicyAuditSink {
	log(event: {
		action: string;
		resourceType: string;
		resourceId?: string;
		orgId?: string;
		details?: Record<string, unknown>;
		severity?: 'info' | 'warning' | 'critical';
		record?: string;
		subject?: { personnelId: string | null; label?: string };
		batchId?: string;
	}): Promise<void>;
}
