import { auditKindOf } from '$lib/audit/catalog';
import type { AuditEvent, BatchAuditPort } from '$lib/audit/contracts';

export function createTestAuditPort(): BatchAuditPort & { events: AuditEvent[] } {
	const events: AuditEvent[] = [];
	return {
		events,
		async log(event: AuditEvent): Promise<void> {
			const kind = auditKindOf(event.action);
			if (kind && kind.writer !== 'app') throw new Error(`${event.action} is not written by the app`);
			const entry = {
				record: event.record ?? null,
				subject: event.subject ? (event.subject.label ?? 'A person') : null,
				details: event.details ?? {}
			};
			if (kind && !kind.accept(entry)) throw new Error(`${event.action} lacks what its kind requires`);
			events.push(event);
		},
		async logMany(batch: AuditEvent[]): Promise<void> {
			for (const event of batch) await this.log(event);
		}
	};
}
