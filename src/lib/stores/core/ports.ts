import { classifyWrite, type SaveOutcome } from './saveOutcome';

export type DeleteResult = 'deleted' | 'approval_required' | Extract<SaveOutcome, 'not-saved' | 'unconfirmed'>;

export interface ApiAdapter<T extends { id: string }> {
	create(data: Omit<T, 'id'>): Promise<T>;
	update(id: string, data: Partial<Omit<T, 'id'>>): Promise<T>;
	remove(id: string): Promise<DeleteResult>;
}

export interface BatchApiAdapter<T extends { id: string }> extends ApiAdapter<T> {
	createBatch(items: Omit<T, 'id'>[]): Promise<T[]>;
	removeBatch?(ids: string[]): Promise<{ deleted: number; completedIds: string[] }>;
}

export class StoreRequestError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly fromServer = false
	) {
		super(message);
	}
}

export function rejectedRequestMessage(error: unknown, fallback: string): string {
	return error instanceof StoreRequestError && error.status < 500 && error.fromServer ? error.message : fallback;
}

export async function buildRequestError(res: Response, method: string, resource: string): Promise<Error> {
	let message = `${method} ${resource} failed (${res.status})`;
	let fromServer = false;

	let body: unknown;
	try {
		body = await res.json();
	} catch {
		return new StoreRequestError(message, res.status, fromServer);
	}

	if (typeof body === 'string' && body.trim()) {
		message = body.trim();
		fromServer = true;
	} else if (body && typeof body === 'object') {
		const record = body as Record<string, unknown>;
		const detail = [record.message, record.error, record.details, record.hint].find(
			(value) => typeof value === 'string' && value.trim().length > 0
		);
		if (typeof detail === 'string') {
			message = detail;
			fromServer = true;
		}
	}

	return new StoreRequestError(message, res.status, fromServer);
}

export function createRestAdapter<T extends { id: string }>(getOrgId: () => string, resource: string): ApiAdapter<T> {
	function url() {
		return `/org/${getOrgId()}/api/${resource}`;
	}

	const headers = { 'Content-Type': 'application/json' };

	return {
		async create(data) {
			const res = await fetch(url(), {
				method: 'POST',
				headers,
				body: JSON.stringify(data)
			});
			if (!res.ok) throw await buildRequestError(res, 'POST', resource);
			return res.json();
		},

		async update(id, data) {
			const res = await fetch(url(), {
				method: 'PUT',
				headers,
				body: JSON.stringify({ id, ...data })
			});
			if (!res.ok) throw await buildRequestError(res, 'PUT', resource);
			return res.json();
		},

		async remove(id) {
			let res: Response;
			try {
				res = await fetch(url(), {
					method: 'DELETE',
					headers,
					body: JSON.stringify({ id })
				});
			} catch {
				return 'unconfirmed';
			}
			if (res.status === 202) {
				const body = await res.json().catch(() => undefined);
				if (body === undefined) return 'unconfirmed';
				if (body?.requiresApproval) return 'approval_required';
			}
			const outcome = classifyWrite(res);
			return outcome === 'saved' ? 'deleted' : outcome;
		}
	};
}

export function createMockAdapter<T extends { id: string }>(overrides: Partial<ApiAdapter<T>>): ApiAdapter<T> {
	const notImpl = (method: string) => async () => {
		throw new Error(`${method} not implemented in mock adapter`);
	};

	return {
		create: overrides.create ?? notImpl('create'),
		update: overrides.update ?? notImpl('update'),
		remove: overrides.remove ?? notImpl('remove')
	};
}
