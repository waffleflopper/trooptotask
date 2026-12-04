<script lang="ts">
	import { getCalendarRangeCoordinator } from '../calendarWorkspaceLane';
	import type { CalendarCoverage } from '../utils/calendarRange';

	let { coverage }: { coverage: CalendarCoverage } = $props();
	const need = getCalendarRangeCoordinator().need(() => coverage);
</script>

<p data-testid="calendar-need">{need.matrixStatus}</p>
