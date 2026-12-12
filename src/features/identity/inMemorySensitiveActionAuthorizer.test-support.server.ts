import type { SensitiveActionAuthorizeInput, SensitiveActionAuthorizer, SensitiveActionDecision } from './contracts';

export function createTestSensitiveActionAuthorizer(
	decisionOverrides: Partial<SensitiveActionDecision> = {}
): SensitiveActionAuthorizer & { requests: SensitiveActionAuthorizeInput[] } {
	const requests: SensitiveActionAuthorizeInput[] = [];
	return {
		requests,
		async authorize(input) {
			requests.push(input);
			return {
				allowed: true,
				action: input.action,
				reason: 'allowed.recentSession',
				actorUserId: input.actorUserId,
				target: input.target,
				currentAssuranceLevel: 'aal1',
				nextAssuranceLevel: 'aal1',
				sessionAgeMs: 60_000,
				recentSessionWindowMs: 15 * 60 * 1000,
				requiresStepUp: false,
				...decisionOverrides
			};
		}
	};
}
