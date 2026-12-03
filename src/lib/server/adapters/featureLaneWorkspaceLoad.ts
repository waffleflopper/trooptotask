import type { Cookies } from '@sveltejs/kit';
import { buildLayoutRequest, type AdmittedOrganizationRequest } from './requestContexts.server';

export interface FeatureLaneWorkspaceRequestContext {
	request: AdmittedOrganizationRequest;
	cookies: Cookies;
}

export interface FeatureLaneWorkspaceLoadEvent {
	locals: App.Locals;
	cookies: Cookies;
	params: { orgId: string };
	depends: (...deps: string[]) => void;
}

export interface StreamReadyFeatureLaneWorkspaceOptions<TResult> {
	dependencies: string[];
	streamWorkspace(context: FeatureLaneWorkspaceRequestContext): Promise<TResult>;
}

export async function streamReadyFeatureLaneWorkspace<TResult>(
	event: FeatureLaneWorkspaceLoadEvent,
	options: StreamReadyFeatureLaneWorkspaceOptions<TResult>
): Promise<TResult> {
	event.depends(...options.dependencies);
	const request = await buildLayoutRequest(event.locals, event.params.orgId);
	return options.streamWorkspace({ request, cookies: event.cookies });
}
