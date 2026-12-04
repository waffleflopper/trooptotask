export type SaveOutcome = 'saved' | 'not-saved' | 'unconfirmed' | 'stale' | 'busy';

export type WriteOutcome = Extract<SaveOutcome, 'saved' | 'not-saved' | 'unconfirmed'>;

export function classifyWrite(reply: unknown): WriteOutcome {
	const status = statusOf(reply);
	if (status === null) return 'unconfirmed';
	if (status >= 200 && status < 400) return 'saved';
	if (status >= 400 && status < 500) return 'not-saved';
	return 'unconfirmed';
}

function statusOf(reply: unknown): number | null {
	if (typeof reply === 'number') return Number.isInteger(reply) ? reply : null;
	if (typeof reply !== 'object' || reply === null || !('status' in reply)) return null;
	const { status } = reply;
	return typeof status === 'number' && Number.isInteger(status) ? status : null;
}
