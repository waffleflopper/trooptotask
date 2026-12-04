import type { Group, Personnel, RankCatalogEntry } from '$features/personnel/contracts';
import type { StatusType } from '$features/calendar/contracts';
import type { ToolbarAction, ToolbarItem } from '$lib/components/patterns/workspace-toolbar';
import type { CalendarReportFeedState } from './calendarReportFeed.svelte';
import type { ReportRange } from './reportQuery';

export interface ReportFilters {
	personnel: Personnel[];
	selectedRootIds: ReadonlySet<string>;
	allGroupsSelected: boolean;
	awayStatusTypeIds: ReadonlySet<string>;
}

export interface LensProps {
	orgId: string;
	personnel: Personnel[];
	statusTypes: StatusType[];
	groups: Group[];
	rankCatalog: readonly RankCatalogEntry[];
	filters: ReportFilters;
	range: ReportRange | null;
	feedKey: string | null;
	today: string | null;
	feed: CalendarReportFeedState;
	onRetry: () => void;
}

export interface LensHandle {
	controls?(): ToolbarItem[];
	exportActions(): ToolbarAction[];
}
