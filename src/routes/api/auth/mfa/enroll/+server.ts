import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { enrollIdentityMfa } from '$features/identity/index.server';

export const POST: RequestHandler = async ({ locals }) => {
	const result = await enrollIdentityMfa(locals);
	switch (result.status) {
		case 'ready':
			return json({ factorId: result.factorId, qrCode: result.qrCode, secret: result.secret });
		case 'enabled':
			return json({ error: 'Two-factor is already on for this account.' }, { status: 409 });
		case 'unauthorized':
			return json({ error: 'Please sign in before managing two-factor.' }, { status: 401 });
		case 'denied':
			return json({ error: 'Unable to start two-factor enrollment. Try again.' }, { status: 400 });
		case 'unavailable':
			return json({ error: 'Unable to start two-factor enrollment. Try again.' }, { status: 503 });
	}
};
