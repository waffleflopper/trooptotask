<script lang="ts">
	import CalendarIcon from '@lucide/svelte/icons/calendar';
	import { parseDate } from '@internationalized/date';
	import { Button } from '$lib/components/ui/button';
	import { getFieldContext } from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import * as Popover from '$lib/components/ui/popover';
	import { RangeCalendar, type DateRange } from '$lib/components/ui/range-calendar';
	import * as Sheet from '$lib/components/ui/sheet';
	import { formatDayMonth, formatWeekdayDay } from '$lib/utils/dates';

	interface Props {
		id: string;
		startsOn: string;
		endsOn: string;
		reportTime: string;
		onChange: (next: { startsOn: string; endsOn: string; reportTime: string }) => void;
	}

	let { id, startsOn, endsOn, reportTime, onChange }: Props = $props();

	let open = $state(false);
	let trigger = $state<HTMLElement | null>(null);
	const phone = new Sheet.PhoneAtOpen(() => open);
	const field = getFieldContext();
	const fieldAria = $derived(field?.controlAria(undefined, undefined) ?? {});

	const month = (date: string) => formatDayMonth(date).split(' ')[1];
	const dates = $derived.by(() => {
		if (!startsOn || !endsOn) return '';
		if (startsOn === endsOn) return `${formatWeekdayDay(startsOn)} ${month(startsOn)}`;
		const start =
			startsOn.slice(0, 7) === endsOn.slice(0, 7)
				? formatWeekdayDay(startsOn)
				: `${formatWeekdayDay(startsOn)} ${month(startsOn)}`;
		return `${start} – ${formatWeekdayDay(endsOn)} ${month(endsOn)}`;
	});
	const range = $derived<DateRange>({
		start: startsOn ? safeParse(startsOn) : undefined,
		end: endsOn ? safeParse(endsOn) : undefined
	});

	function safeParse(value: string) {
		try {
			return parseDate(value);
		} catch {
			return undefined;
		}
	}

	function chooseRange(next: DateRange | undefined) {
		if (!next?.start || !next.end) return;
		onChange({ startsOn: next.start.toString(), endsOn: next.end.toString(), reportTime });
	}
</script>

{#snippet calendar(inSheet: boolean)}
	<RangeCalendar
		class={inSheet ? '' : 'pointer-coarse:min-h-56 pointer-coarse:overflow-y-auto'}
		value={range}
		captionLayout="dropdown"
		onValueChange={chooseRange}
	/>
{/snippet}

{#snippet controls(rowClass: string)}
	<div class={['flex flex-wrap items-end gap-2 border-t', rowClass]}>
		<label class="grid gap-1 text-xs font-medium">
			Report time
			<Input
				type="time"
				class="w-28"
				disabled={!dates}
				value={reportTime}
				oninput={(input) => onChange({ startsOn, endsOn, reportTime: input.currentTarget.value })}
			/>
		</label>
		<span class="flex-1"></span>
		{#if dates}
			<Button
				variant="ghost"
				size="sm"
				onclick={() => {
					onChange({ startsOn: '', endsOn: '', reportTime: '' });
					open = false;
				}}
			>
				Clear
			</Button>
		{/if}
		<Button size="sm" onclick={() => (open = false)}>Done</Button>
	</div>
{/snippet}

<Popover.Root bind:open>
	<Popover.Trigger bind:ref={trigger} {id} {...fieldAria}>
		{#snippet child({ props })}
			<Button {...props} variant="outline" class="w-full justify-start text-left">
				<CalendarIcon />
				{#if dates}
					<span class="truncate font-mono text-xs">{dates}</span>
					{#if reportTime}
						<span class="shrink-0 font-mono text-xs text-muted-foreground">· report {reportTime.replace(':', '')}</span>
					{/if}
				{:else}
					<span class="truncate">Choose dates</span>
				{/if}
			</Button>
		{/snippet}
	</Popover.Trigger>
	{#if !phone.current}
		<Popover.Content
			class="w-auto overflow-hidden pointer-coarse:max-h-(--bits-popover-content-available-height) pointer-coarse:overflow-y-auto"
			align="start"
		>
			{@render calendar(false)}
			{@render controls('p-2')}
		</Popover.Content>
	{/if}
</Popover.Root>

{#if phone.current}
	<Sheet.Root bind:open>
		<Sheet.PickerContent
			title={Sheet.controlName(trigger, 'Choose dates')}
			ownsDone
			onCloseAutoFocus={(event) => {
				event.preventDefault();
				trigger?.focus({ preventScroll: true });
			}}
		>
			<div class="flex min-h-0 justify-center overflow-y-auto">
				{@render calendar(true)}
			</div>
			{@render controls('shrink-0 px-4 py-3')}
		</Sheet.PickerContent>
	</Sheet.Root>
{/if}
