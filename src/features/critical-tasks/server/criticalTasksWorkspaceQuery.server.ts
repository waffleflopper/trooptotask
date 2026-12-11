import type { OrganizationSettingsReader } from '$features/organization/contracts';
import type {
	CriticalTaskLibraryPersistence,
	CriticalTasksReadModelPort,
	CriticalTasksWorkspaceData
} from '../contracts';
import type {
	GroupPersistence,
	PersonnelRosterActor,
	PersonnelCriticalTasksRosterPort,
	SelfPinPersistence
} from '$features/personnel/contracts';
import { listReaderPinnedGroupIds } from '$features/personnel/index.server';
import { fetchCriticalTasksSettings } from './criticalTasksSettingsRead.server';
import { sanitizeErrorForLog } from '$lib/utils/logSanitize';

interface CriticalTasksWorkspaceQueryContext {
	auth: PersonnelRosterActor;
	organizationSettings: Pick<OrganizationSettingsReader, 'findCriticalTasksDefaults'>;
	groups: Pick<GroupPersistence, 'listCatalog'>;
	selfPins: Pick<SelfPinPersistence, 'listGroupIds'>;
	personnelCriticalTasksRoster?: Pick<PersonnelCriticalTasksRosterPort, 'listActiveForReadiness'>;
	criticalTasksReadModel: CriticalTasksReadModelPort;
	criticalTaskLibrary: Pick<CriticalTaskLibraryPersistence, 'listCatalog'>;
}

export interface CriticalTasksBootstrapOptions {
	includeArchivedTasks?: boolean;
}

function loadCriticalTasksItems<T>(orgId: string, label: string, load: Promise<T>): Promise<T> {
	return load.catch((error) => {
		console.error(`[critical-tasks-workspace] Failed to load ${label}`, {
			orgId,
			error: sanitizeErrorForLog(error)
		});
		throw error;
	});
}

export async function fetchCriticalTasksBootstrap(
	ctx: CriticalTasksWorkspaceQueryContext,
	options: CriticalTasksBootstrapOptions = {}
): Promise<CriticalTasksWorkspaceData> {
	const orgId = ctx.auth.orgId;
	if (!ctx.personnelCriticalTasksRoster) throw new Error('Personnel Critical Tasks roster provider unavailable');
	const settings = fetchCriticalTasksSettings(ctx);
	const personnel = ctx.personnelCriticalTasksRoster.listActiveForReadiness(ctx.auth).catch((error) => {
		console.error('[critical-tasks-workspace] Failed to load personnel', {
			orgId,
			error: sanitizeErrorForLog(error)
		});
		throw error;
	});
	const groups = loadCriticalTasksItems(orgId, 'groups', ctx.groups.listCatalog());
	const pinnedGroups = loadCriticalTasksItems(
		orgId,
		'pinned groups',
		listReaderPinnedGroupIds(ctx).catch((error) => {
			console.error('[critical-tasks-workspace] Failed to load pinned groups', {
				orgId,
				error: sanitizeErrorForLog(error)
			});
			return [];
		})
	);
	const ictTasks = loadCriticalTasksItems(
		orgId,
		'ICT tasks',
		ctx.criticalTaskLibrary.listCatalog({ includeArchived: options.includeArchivedTasks })
	);
	const personnelIctCompletions = Promise.all([personnel, ictTasks])
		.then(([loadedPersonnel, loadedTasks]) =>
			ctx.criticalTasksReadModel.findLatestCompletions(orgId, {
				personnelIds: loadedPersonnel.map((person) => person.id),
				taskIds: loadedTasks.map((task) => task.id)
			})
		)
		.catch((error) => {
			console.error('[critical-tasks-workspace] Failed to load personnel ICT completions', {
				orgId,
				error: sanitizeErrorForLog(error)
			});
			throw error;
		});

	const loadedSettings = await settings.catch((error) => {
		for (const started of [personnel, groups, pinnedGroups, ictTasks, personnelIctCompletions]) {
			void started.catch(() => undefined);
		}
		throw error;
	});

	return {
		settings: loadedSettings,
		personnel,
		groups,
		pinnedGroups,
		ictTasks,
		personnelIctCompletions
	};
}
