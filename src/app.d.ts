import type { Session } from '@supabase/supabase-js';
import type { SupabaseClient } from '$lib/server/database';
import type { AdmittedActor, IdentityViewer, PendingAuthFlow } from '$features/identity/contracts';
import type { MembershipRequestCache } from '$lib/access/requestMembershipCache.server';
import type { OrganizationAdmissionRequest } from '$features/organization/index.server';
import type { FeatureKey } from '$lib/access/featureSwitches';

declare global {
	const __APP_ROUTE_IDS__: readonly string[];
	namespace App {
		interface Error {
			message: string;
			featureOff?: FeatureKey;
			errorReference?: string;
		}
		interface Locals extends MembershipRequestCache, OrganizationAdmissionRequest {
			actor: AdmittedActor | null;
			supabase: SupabaseClient;
			session: Session | null;
			user: import('@supabase/supabase-js').User | null;
			mfaPending: boolean;
			hasTwoFactor: boolean | null;
			authFlow: PendingAuthFlow;
		}
		interface PageData {
			viewer?: IdentityViewer | null;
		}
		interface PageState {
			importStep?: 'columns' | 'review' | 'done';
			trainingRecord?: boolean;
			help?: { guide: string | null; depth: number } | null;
			calendarEditor?: true;
			personSearch?: true;
			eventDateReview?: { before: { startsOn: string; endsOn: string }; after: { startsOn: string; endsOn: string } };
		}
	}
}

export {};
