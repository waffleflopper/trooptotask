import type { DashboardPageUpdates } from '../dashboardPageUpdates';
import type { DashboardScreenModel } from '../read-model/dashboardScreenModel.svelte';
import type { DashboardAccess } from './dashboardAccess';

export interface NeedsYouPanelProps {
	model: DashboardScreenModel;
	access: DashboardAccess;
	updates: DashboardPageUpdates;
	save: (command: () => Promise<void>) => Promise<void>;
	saving: boolean;
	failure: string | null;
	close: () => void;
}
