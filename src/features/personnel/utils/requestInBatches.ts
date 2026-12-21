/**
 * The most People one write request names. The server accepts up to 500, but it puts the ids in the
 * address of its database request, and an address of more than about 8 KB (200 ids) is refused with a
 * 500. 100 ids stay near 4 KB, well inside that.
 */
export const PEOPLE_PER_REQUEST = 100;

export interface BatchInterruption {
	message: string;
	/** People in the request that failed and in every request after it. None of them is known to be done. */
	notDoneIds: string[];
}

export interface BatchedAnswers<Answer> {
	answers: Answer[];
	interrupted: BatchInterruption | null;
}

/**
 * Sends `ids` in requests of at most `limit` People, one after another, because the server refuses more
 * than that at once. A failure in the first request throws, as an unbatched request would. A failure
 * after earlier requests were answered stops there and reports who was left, so the caller can say so
 * instead of repeating work that was already done. `send` throws errors whose message is fit to show.
 */
export async function requestInBatches<Answer>(
	ids: readonly string[],
	limit: number,
	send: (batch: string[]) => Promise<Answer>,
	fallback: string
): Promise<BatchedAnswers<Answer>> {
	const answers: Answer[] = [];
	for (let start = 0; start < ids.length; start += limit) {
		try {
			answers.push(await send(ids.slice(start, start + limit)));
		} catch (caught) {
			if (answers.length === 0) throw caught;
			return {
				answers,
				interrupted: {
					message: caught instanceof Error && caught.message ? caught.message : fallback,
					notDoneIds: ids.slice(start)
				}
			};
		}
	}
	return { answers, interrupted: null };
}
