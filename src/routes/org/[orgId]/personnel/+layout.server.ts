import type { LayoutServerLoad } from './$types';
import { streamReadyFeatureLaneWorkspace } from '$lib/server/adapters/featureLaneWorkspaceLoad';
import { streamPersonnelWorkspace } from './personnelWorkspaceStream.server';

export function _createPersonnelLayoutLoad(): LayoutServerLoad {
	return async (event) =>
		streamReadyFeatureLaneWorkspace(event, {
			dependencies: ['app:org-core', 'app:personnel-data'],
			streamWorkspace: streamPersonnelWorkspace
		});
}

export const load: LayoutServerLoad = _createPersonnelLayoutLoad();
