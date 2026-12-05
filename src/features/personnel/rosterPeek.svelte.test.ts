import { describe, expect, it, vi } from 'vitest';
import type { RosterPeekRead, RosterPeekSection } from './rosterPeek';
import { RosterPeek } from './rosterPeek.svelte';

const OKAFOR = 'okafor';
const BANKS = 'banks';

interface Call {
	personnelId: string;
	section: RosterPeekSection;
	signal: AbortSignal;
	reply: PromiseWithResolvers<RosterPeekRead>;
}

function setup() {
	const calls: Call[] = [];
	const readSection = vi.fn((_orgId: string, personnelId: string, section: RosterPeekSection, signal: AbortSignal) => {
		const reply = Promise.withResolvers<RosterPeekRead>();
		calls.push({ personnelId, section, signal, reply });
		return reply.promise;
	});
	const peek = new RosterPeek('org-1', { readSection });
	const answer = async (personnelId: string, section: RosterPeekSection, read: RosterPeekRead | Error) => {
		const call = calls.findLast((entry) => entry.personnelId === personnelId && entry.section === section);
		if (!call) throw new Error(`no read of ${personnelId} ${section}`);
		if (read instanceof Error) call.reply.reject(read);
		else call.reply.resolve(read);
		await Promise.resolve();
		await Promise.resolve();
	};
	const reads = () => calls.map((call) => `${call.personnelId}:${call.section}`);
	return { peek, calls, answer, reads };
}

const note = (text: string): RosterPeekRead => ({
	state: 'ready',
	value: { id: text, text, author: 'SFC Whitaker', createdAt: '2026-09-30T10:00:00Z' } as never
});
describe('RosterPeek', () => {
	it("aborts the previous Person's reads and never shows their late replies", async () => {
		const { peek, calls, answer } = setup();
		peek.show(OKAFOR);
		const okaforSignals = calls.map((call) => call.signal);

		peek.show(BANKS);
		await answer('okafor', 'note', note('Late'));

		expect(okaforSignals.every((signal) => signal.aborted)).toBe(true);
		expect(peek.sections('okafor').note.state).toBe('loading');

		peek.show(OKAFOR);
		expect(calls.filter((call) => call.personnelId === 'okafor')).toHaveLength(10);
	});
});
