import type {
	FeedbackOrganizationContext,
	FeedbackSubmissionRecord,
	FeedbackSubmissionStore
} from './feedbackPorts.server';

interface FeedbackOrganizationLookup {
	resolveOrganizationContext(input: {
		userId: string;
		organizationId: string;
	}): Promise<FeedbackOrganizationContext | null>;
}

interface InMemoryFeedbackOptions {
	organizationContexts?: Array<
		FeedbackOrganizationContext & {
			userId: string;
		}
	>;
	resolveOrganizationError?: Error;
	insertError?: Error;
}

export interface InMemoryFeedbackStore extends FeedbackOrganizationLookup, FeedbackSubmissionStore {
	readonly submittedFeedback: FeedbackSubmissionRecord[];
}

export function createInMemoryFeedbackStore(options: InMemoryFeedbackOptions = {}): InMemoryFeedbackStore {
	const submittedFeedback: FeedbackSubmissionRecord[] = [];

	return {
		submittedFeedback,

		async resolveOrganizationContext(input) {
			if (options.resolveOrganizationError) throw options.resolveOrganizationError;
			const context = options.organizationContexts?.find(
				(candidate) => candidate.userId === input.userId && candidate.organizationId === input.organizationId
			);
			if (!context) return null;
			return {
				organizationId: context.organizationId,
				organizationName: context.organizationName,
				organizationUrlSlug: context.organizationUrlSlug
			};
		},

		async insertFeedbackSubmission(input) {
			if (options.insertError) throw options.insertError;
			submittedFeedback.push({ ...input });
		}
	};
}
