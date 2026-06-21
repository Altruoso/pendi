<script lang="ts">
	// Commute / buffer duration entered as a number + a min|hours unit, stored as
	// minutes. `value` (minutes) is the single source of truth; the unit is just a
	// display convenience and converting it preserves the real duration.
	import { Input } from '@pendi/ui/input';
	import * as Select from '@pendi/ui/select';

	let {
		value = $bindable(0),
		id,
		max = 240
	}: { value?: number; id?: string; max?: number } = $props();

	type Unit = 'min' | 'h';
	const UNIT_LABEL: Record<Unit, string> = { min: 'min', h: 'hours' };

	// Whole hours show as hours; everything else (incl. 0) shows as minutes.
	let unit = $state<Unit>(value > 0 && value % 60 === 0 ? 'h' : 'min');
	let amount = $state<number | undefined>(unit === 'h' ? value / 60 : value);

	$effect(() => {
		const mins = unit === 'h' ? Math.round((amount ?? 0) * 60) : Math.round(amount ?? 0);
		const clamped = Math.max(0, Math.min(max, mins));
		// Only write on a real change. Writing unconditionally re-runs this effect
		// via the bound `value` (especially when it's a store-backed field like a
		// goal/commitment's commuteMin), looping until `effect_update_depth_exceeded`.
		if (clamped !== value) value = clamped;
	});

	function setUnit(u: string) {
		if ((u !== 'min' && u !== 'h') || u === unit) return;
		const mins = unit === 'h' ? (amount ?? 0) * 60 : (amount ?? 0);
		amount = u === 'h' ? Math.round((mins / 60) * 100) / 100 : Math.round(mins);
		unit = u;
	}
</script>

<div class="flex gap-2">
	<Input
		{id}
		type="number"
		min="0"
		max={unit === 'h' ? max / 60 : max}
		step={unit === 'h' ? '0.5' : '5'}
		bind:value={amount}
		class="flex-1"
	/>
	<Select.Root type="single" value={unit} onValueChange={setUnit}>
		<Select.Trigger class="w-24 shrink-0">{UNIT_LABEL[unit]}</Select.Trigger>
		<Select.Content>
			<Select.Item value="min" label="min" />
			<Select.Item value="h" label="hours" />
		</Select.Content>
	</Select.Root>
</div>
