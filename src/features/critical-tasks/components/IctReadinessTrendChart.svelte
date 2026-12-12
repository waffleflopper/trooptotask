<script lang="ts">
	import {
		REPORT_CHART_SERIES,
		ReportChartTable,
		ReportLineChart,
		readinessTrendDomain
	} from '$lib/components/patterns/report-chart';
	import * as ReportWorkspace from '$lib/components/patterns/report-workspace';
	import type { IctReadinessTrend, IctReadinessTrendMonth } from '$features/critical-tasks/utils/ictReports';

	interface Props {
		trend: IctReadinessTrend;
		loading?: boolean;
		heightClass?: string;
	}

	interface TrendDatum {
		label: string;
		unit: number;
		[key: string]: number | string;
	}

	let { trend, loading = false, heightClass = 'h-65' }: Props = $props();

	// ReportLineChart prints every x label it is given and keys points by label, so labels stay unique:
	// months we hide get a distinct run of zero-width spaces instead of text.
	const MIN_LABEL_SPACING = 64;
	const CHART_SIDE_PADDING = 68;
	let chartWidth = $state(0);
	const labelEvery = $derived.by(() => {
		const spacing = (chartWidth - CHART_SIDE_PADDING) / Math.max(trend.months.length - 1, 1);
		return Math.max(1, Math.ceil(MIN_LABEL_SPACING / Math.max(spacing, 1)));
	});

	const hasTrendData = $derived(
		trend.months.some(
			(month) => month.overallApplicableCount > 0 || month.mosReadiness.some((snapshot) => snapshot.applicableCount > 0)
		)
	);
	const chartValues = $derived.by(() => {
		if (!hasTrendData) return [];
		return trend.months.flatMap((month) => [
			month.overallReadinessPercent,
			...month.mosReadiness.map((snapshot) => snapshot.readinessPercent)
		]);
	});
	const yDomain = $derived<[number, number]>(readinessTrendDomain(chartValues) ?? [50, 100]);
	const usesFullScale = $derived(yDomain[0] === 0);
	const yTicks = $derived.by(() => (usesFullScale ? [0, 20, 40, 60, 80, 100] : [50, 60, 70, 80, 90, 100]));
	const chartData = $derived.by<TrendDatum[]>(() =>
		trend.months.map((month, index) => ({
			label: axisLabel(month, index),
			unit: month.overallReadinessPercent,
			...Object.fromEntries(
				trend.comparisonMos.map((mos) => [seriesKey(mos), mosSnapshot(month, mos)?.readinessPercent ?? 0])
			)
		}))
	);
	const chartSeries = $derived.by(() => [
		{
			key: 'unit',
			label: 'Unit',
			color: REPORT_CHART_SERIES[0].color,
			strokeWidth: 2.5
		},
		...trend.comparisonMos.map((mos, index) => {
			const convention = REPORT_CHART_SERIES[(index + 1) % REPORT_CHART_SERIES.length];
			return {
				key: seriesKey(mos),
				label: mos,
				color: convention.color,
				strokeWidth: 1.75
			};
		})
	]);

	const fallbackRows = $derived(
		trend.months.map((month) => ({
			key: month.month,
			cells: [
				month.label,
				formatPercent(month.overallReadinessPercent),
				...trend.comparisonMos.map((mos) => formatPercent(mosSnapshot(month, mos)?.readinessPercent ?? 0))
			]
		}))
	);

	// Labels count back from the latest month and skip the first, which would sit on the 0% y label.
	function axisLabel(month: IctReadinessTrendMonth, index: number): string {
		const fromEnd = trend.months.length - 1 - index;
		if (index === 0 || fromEnd % labelEvery !== 0) return '\u200B'.repeat(index + 1);
		const [name, year] = month.label.split(' ');
		return year ? `${name} ’${year.slice(-2)}` : month.label;
	}

	function seriesKey(mos: string): string {
		return `mos-${mos}`;
	}

	function mosSnapshot(month: IctReadinessTrendMonth, mos: string) {
		return month.mosReadiness.find((snapshot) => snapshot.mos === mos);
	}

	function formatPercent(value: number): string {
		return `${value}%`;
	}
</script>

<ReportWorkspace.Section
	title="Readiness Trend - 12 Months"
	description="Unit readiness over time with top MOS comparisons by filtered headcount."
	meta="% current"
	aria-busy={loading ? 'true' : 'false'}
	data-report-chart-section="true"
>
	{#if !hasTrendData}
		<ReportWorkspace.State
			state="no-data"
			title="No readiness trend data"
			description="No readiness trend data is available for the active filters."
		/>
	{:else}
		<div bind:clientWidth={chartWidth}>
			<ReportLineChart
				data={chartData}
				series={chartSeries}
				ariaLabel="12-month readiness trend chart"
				{yDomain}
				{yTicks}
				{heightClass}
			/>
		</div>
		{#if usesFullScale}
			<p class="mt-3 eyebrow font-semibold">Readiness fell below 50%, so this chart uses the full 0-100% scale.</p>
		{/if}

		<ReportChartTable
			label="12-month readiness trend data"
			columns={['Month', 'Unit-wide readiness', ...trend.comparisonMos.map((mos) => `${mos} readiness`)]}
			rows={fallbackRows}
		/>
	{/if}
</ReportWorkspace.Section>
