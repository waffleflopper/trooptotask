import { confirmedSequence, nextConfirmedSequence, stillInOrganizationLifetime } from '$lib/stores/core';
import { getCalendarRangeGaps, type CalendarBufferedRange as Range } from '../utils/calendarRange';

type Reread = (days: Range) => Promise<unknown>;
type Conflict = Range & { revision: number };

function overlaps(a: Range, b: Range) {
	return a.rangeStart <= b.rangeEnd && b.rangeStart <= a.rangeEnd;
}

export class RosterRecovery {
	readonly inLifetime = stillInOrganizationLifetime();
	#pending = $state.raw<Conflict[]>([]);
	#reading = $state.raw<Range[]>([]);

	blocked(days: Range) {
		return this.inLifetime() && this.#pending.some((span) => overlaps(span, days));
	}

	reading(days: Range) {
		return this.#reading.some((span) => overlaps(span, days));
	}

	beginRead(revision = confirmedSequence()) {
		return (days: Range) => {
			if (this.blocked(days)) this.#pending = this.#remaining(days, revision);
		};
	}

	#remaining(days: Range, revision: number) {
		return this.#pending.flatMap((span) =>
			span.revision > revision
				? [span]
				: getCalendarRangeGaps(days, span).map((gap) => ({ ...gap, revision: span.revision }))
		);
	}

	async refused(days: Range, reread: Reread) {
		if (!this.inLifetime()) return;
		const revision = nextConfirmedSequence();
		this.#pending = [...this.#remaining(days, revision), { ...days, revision }];
		await this.#read(days, reread);
	}

	async retry(days: Range, reread: Reread) {
		if (!this.blocked(days) || this.reading(days)) return;
		await this.#read(days, reread);
	}

	async #read(days: Range, reread: Reread) {
		const request = { ...days };
		this.#reading = [...this.#reading, request];
		try {
			await reread(request);
		} finally {
			this.#reading = this.#reading.filter((active) => active !== request);
		}
	}
}
