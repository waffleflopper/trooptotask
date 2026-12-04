import type { DashboardTaskings } from './contracts';
import { DashboardSource } from './dashboardSource.svelte';

export class DashboardTaskingsSource extends DashboardSource<DashboardTaskings> {
	constructor() {
		super((orgId, asOf) => `/org/${orgId}/api/dashboard/taskings?asOf=${asOf}`, 'Failed to load Taskings');
	}
}
