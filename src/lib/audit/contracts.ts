import type { AuditLogFilters } from './auditLogFilters';

export type AuditSeverity = 'info' | 'warning' | 'critical';
export type {
	PlatformAudit,
	PlatformAuditSeverity,
	PlatformActivityEvent,
	PlatformAuditOrganizationActivity,
	PlatformAuditUserActivity,
	PlatformActivityInput,
	PlatformActivityResult,
	PlatformAuditDashboardActivity
} from './platformContracts';

export interface AuditSubject {
	personnelId: string | null;
	label?: string;
}

export interface AuditEvent {
	action: string;
	resourceType: string;
	resourceId?: string;
	orgId?: string;
	details?: Record<string, unknown>;
	severity?: AuditSeverity;
	record?: string;
	subject?: AuditSubject;
	batchId?: string;
}

export interface AuditPort {
	log(event: AuditEvent): Promise<void>;
}

export interface BatchAuditPort extends AuditPort {
	logMany(events: AuditEvent[]): Promise<void>;
}

export interface AuditLogEntry {
	id: string;
	userId: string | null;
	actor: string | null;
	action: string;
	resourceType: string | null;
	resourceId: string | null;
	details: Record<string, unknown> | null;
	recordLabel: string | null;
	subject: { personnelId: string | null; label: string } | null;
	batchId: string | null;
	createdAt: string;
}

export interface AuditLogQueryInput {
	filters: AuditLogFilters;
	timeZone: string;
	after?: string;
	limit?: number;
}

export interface AuditLogQueryResult {
	logs: AuditLogEntry[];
	nextCursor: string | null;
}
