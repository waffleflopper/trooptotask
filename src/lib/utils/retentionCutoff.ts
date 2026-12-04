export function retentionCutoff(now: Date, retentionMonths: number): string {
	const targetMonthStart = new Date(
		Date.UTC(
			now.getUTCFullYear(),
			now.getUTCMonth() - retentionMonths,
			1,
			now.getUTCHours(),
			now.getUTCMinutes(),
			now.getUTCSeconds(),
			now.getUTCMilliseconds()
		)
	);
	const lastTargetMonthDay = new Date(
		Date.UTC(targetMonthStart.getUTCFullYear(), targetMonthStart.getUTCMonth() + 1, 0)
	).getUTCDate();
	const cutoff = new Date(
		Date.UTC(
			targetMonthStart.getUTCFullYear(),
			targetMonthStart.getUTCMonth(),
			Math.min(now.getUTCDate(), lastTargetMonthDay),
			now.getUTCHours(),
			now.getUTCMinutes(),
			now.getUTCSeconds(),
			now.getUTCMilliseconds()
		)
	);
	return cutoff.toISOString();
}

export const CLEANUP_RUN_HOUR_UTC = 5;

export function nominalRetentionDeletionRun(archivedAt: Date | string, retentionMonths: number): Date {
	const archived = new Date(archivedAt);
	if (Number.isNaN(archived.getTime())) throw new RangeError('archivedAt must be a valid date');
	if (!Number.isInteger(retentionMonths) || retentionMonths < 1) {
		throw new RangeError('retentionMonths must be a positive whole number');
	}
	const run = new Date(
		Date.UTC(archived.getUTCFullYear(), archived.getUTCMonth() + retentionMonths, 1, CLEANUP_RUN_HOUR_UTC)
	);
	while (archived.getTime() > Date.parse(retentionCutoff(run, retentionMonths))) {
		run.setUTCDate(run.getUTCDate() + 1);
	}
	return run;
}

export function nextCleanupRun(now: Date): Date {
	const run = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), CLEANUP_RUN_HOUR_UTC));
	if (run.getTime() <= now.getTime()) run.setUTCDate(run.getUTCDate() + 1);
	return run;
}
