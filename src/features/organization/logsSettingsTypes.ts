import type { AuditLogFilters } from '$lib/audit/auditLogFilters';
import type { AuditLogQueryResult } from '$lib/audit/contracts';

export interface LogsSettingsData {
	auditLog: Promise<AuditLogQueryResult>;
	filters: AuditLogFilters;
	timeZone: string;
	today: string;
}

export interface LogsFilterOptions {
	people: { id: string; label: string; archived: boolean }[];
	members: { userId: string; label: string }[];
	actions: string[];
}
