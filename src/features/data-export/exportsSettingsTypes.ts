import type { FeatureKey } from '$lib/access/featureSwitches';
import type { UnitCounts } from '$features/organization/contracts';

export type OrganizationExportFormat = 'json' | 'excel';

export const EXPORT_SCOPE_COUNT_KEYS = ['activePersonnel', 'trainingRecords'] as const;

export type ExportScopeCounts = UnitCounts<(typeof EXPORT_SCOPE_COUNT_KEYS)[number]>;

export interface LastExport {
	format: OrganizationExportFormat;
	at: string;
	actor: string | null;
}

export interface ExportsSettingsData {
	disabledFeatures: readonly FeatureKey[];
	scopeCounts: Promise<ExportScopeCounts>;
}

export const LAST_EXPORT_DEPENDENCY = 'app:settings-last-export';

export type LastExportData = Promise<LastExport | null> | null;
