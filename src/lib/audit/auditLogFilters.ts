import { z } from 'zod';
import { dateOnlySchema, uuidSchema } from '$lib/utils/inputSchemas';

export interface AuditLogFilters {
	personId?: string;
	userId?: string;
	kind?: string;
	from?: string;
	to?: string;
}

export const AUDIT_LOG_FILTER_PARAMS = {
	personId: 'person',
	userId: 'member',
	kind: 'kind',
	from: 'from',
	to: 'to'
} as const;

const kindSchema = z.string().regex(/^[A-Za-z0-9_.:>-]{1,120}$/);

const FIELD_SCHEMAS = {
	personId: uuidSchema,
	userId: uuidSchema,
	kind: kindSchema,
	from: dateOnlySchema,
	to: dateOnlySchema
} as const satisfies Record<keyof AuditLogFilters, z.ZodType<string>>;

export function parseAuditLogFilters(params: URLSearchParams): AuditLogFilters {
	const filters: AuditLogFilters = {};
	for (const key of Object.keys(AUDIT_LOG_FILTER_PARAMS) as (keyof AuditLogFilters)[]) {
		const parsed = FIELD_SCHEMAS[key].safeParse(params.get(AUDIT_LOG_FILTER_PARAMS[key]));
		if (parsed.success) filters[key] = parsed.data;
	}
	return filters;
}

export function auditLogFilterParams(filters: AuditLogFilters): URLSearchParams {
	const params = new URLSearchParams();
	for (const key of Object.keys(AUDIT_LOG_FILTER_PARAMS) as (keyof AuditLogFilters)[]) {
		const value = filters[key];
		if (value) params.set(AUDIT_LOG_FILTER_PARAMS[key], value);
	}
	return params;
}

export function hasAuditLogFilters(filters: AuditLogFilters): boolean {
	return Object.values(filters).some(Boolean);
}

export interface AuditLogCursor {
	timestamp: string;
	id: string;
}

const CURSOR_PATTERN = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2}))_([0-9a-f-]{36})$/i;

export function encodeAuditLogCursor(cursor: AuditLogCursor): string {
	return `${cursor.timestamp}_${cursor.id}`;
}

export function decodeAuditLogCursor(text: string): AuditLogCursor | null {
	const match = CURSOR_PATTERN.exec(text);
	if (!match || !uuidSchema.safeParse(match[2]).success) return null;
	return { timestamp: match[1], id: match[2] };
}

export const auditLogCursorSchema = z.string().refine((text) => decodeAuditLogCursor(text) !== null, 'Invalid cursor');
