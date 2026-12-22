import { recoveryPasswordPageState } from '$features/identity/index.server';
import { passkeysEnabled } from '$lib/server/env';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, cookies }) => {
	return { ...(await recoveryPasswordPageState(locals, cookies)), removesPasskeys: passkeysEnabled() };
};
