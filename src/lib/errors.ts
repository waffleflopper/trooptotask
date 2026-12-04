export interface RequestFailureDetails {
	reason?: string;
	requiresStepUp?: boolean;
	stepUpPath?: string | null;
	publicMessage?: boolean;
}

export class RequestFailure extends Error implements RequestFailureDetails {
	override readonly name = 'RequestFailure';
	readonly reason?: string;
	readonly requiresStepUp?: boolean;
	readonly stepUpPath?: string | null;
	readonly publicMessage?: boolean;

	constructor(
		readonly status: number,
		message: string,
		details: RequestFailureDetails = {}
	) {
		super(message);
		this.reason = details.reason;
		this.requiresStepUp = details.requiresStepUp;
		this.stepUpPath = details.stepUpPath;
		this.publicMessage = details.publicMessage;
	}
}

export function fail(status: number, message: string, details?: RequestFailureDetails): never {
	throw new RequestFailure(status, message, details);
}

export const ERROR_REFERENCE_HEADER = 'x-error-reference';
