import { parseDate } from '$lib/utils/dates';

export type CurrencyState = 'not-recorded' | 'current' | 'expiring' | 'expired';

export interface CurrencyWarnBand {
	id: string;
	withinDays: number;
}

export interface CurrencyConfig {
	expirationDateOnly?: boolean;
	warnBands: CurrencyWarnBand[];
}

export interface CurrencyRecord {
	completionDate: string | null;
	expirationDate: string | null;
}

export interface CurrencyStatusResult {
	state: CurrencyState;
	band: string | null;
	expirationDate: string | null;
	daysUntilExpiration: number | null;
}

const DAY_MS = 1000 * 60 * 60 * 24;

function resolveAsOfDate(asOf: string | Date | undefined): Date {
	if (!asOf) return new Date();
	return typeof asOf === 'string' ? parseDate(asOf) : asOf;
}

/**
 * The local calendar day reprojected onto a UTC midnight epoch. Differencing two of
 * these counts whole calendar days regardless of timezone OR daylight-saving: a naive
 * `(localMidnight − localMidnight) / DAY_MS` would see a 23h/25h day across a DST
 * transition and `Math.floor` to an off-by-one.
 */
function toCalendarDayMs(date: Date): number {
	return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function classify(
	expirationDate: string,
	warnBands: CurrencyWarnBand[],
	asOf: string | Date | undefined
): CurrencyStatusResult {
	const days = Math.floor(
		(toCalendarDayMs(parseDate(expirationDate)) - toCalendarDayMs(resolveAsOfDate(asOf))) / DAY_MS
	);

	if (days < 0) {
		return { state: 'expired', band: null, expirationDate, daysUntilExpiration: days };
	}

	const orderedBands = [...warnBands].sort((a, b) => a.withinDays - b.withinDays);
	for (const band of orderedBands) {
		if (days <= band.withinDays) {
			return { state: 'expiring', band: band.id, expirationDate, daysUntilExpiration: days };
		}
	}

	return { state: 'current', band: null, expirationDate, daysUntilExpiration: days };
}

const NOT_RECORDED: CurrencyStatusResult = {
	state: 'not-recorded',
	band: null,
	expirationDate: null,
	daysUntilExpiration: null
};

export function currencyStatus(
	record: CurrencyRecord | null,
	config: CurrencyConfig,
	asOf?: string | Date
): CurrencyStatusResult {
	if (record == null) return NOT_RECORDED;

	if (config.expirationDateOnly) {
		if (record.expirationDate == null) return NOT_RECORDED;
		return classify(record.expirationDate, config.warnBands, asOf);
	}

	if (record.completionDate == null) return NOT_RECORDED;

	if (record.expirationDate == null) {
		return { state: 'current', band: null, expirationDate: null, daysUntilExpiration: null };
	}

	return classify(record.expirationDate, config.warnBands, asOf);
}
