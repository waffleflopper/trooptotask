export type PendingErrorReference = string | Promise<string | null>;

export const FRESH_ERROR_REFERENCE_MS = 3000;

interface LedgerEntry {
	reference: PendingErrorReference;
	org: string | null;
	at: number;
}

let newest: LedgerEntry | null = null;

export function recordErrorReference(reference: PendingErrorReference, org: string | null, now = Date.now()): void {
	newest = { reference, org, at: now };
}

export function takeFreshErrorReference(org: string | null, now = Date.now()): PendingErrorReference | null {
	if (!newest || newest.org !== org || now - newest.at > FRESH_ERROR_REFERENCE_MS) return null;
	const { reference } = newest;
	newest = null;
	return reference;
}

export function clearErrorReferences(): void {
	newest = null;
}

type ClientFailureSink = (failure: unknown) => void;

let clientFailureSink: ClientFailureSink | null = null;

export function setClientFailureSink(sink: ClientFailureSink | null): void {
	clientFailureSink = sink;
}

export function reportClientFailure(failure: unknown): void {
	clientFailureSink?.(failure);
}
