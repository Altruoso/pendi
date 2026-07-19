<script lang="ts">
	// Commute / buffer duration, stored as minutes. A single Slider replaces the
	// old number + min|hours unit control: the exact digit rarely matters, so an
	// anchored, draggable range with a formatted readout ("45 min" / "2h") is
	// friendlier than authoring a number and picking a unit. `value` (minutes)
	// stays the single source of truth and is bound the same way as before.
	import Slider from '@pendi/ui/slider';

	let {
		value = $bindable(0),
		id,
		max = 240
	}: { value?: number; id?: string; max?: number } = $props();

	function fmt(min: number): string {
		if (min < 60) return `${min} min`;
		const h = Math.floor(min / 60);
		const m = min % 60;
		return m ? `${h}h ${m}m` : `${h}h`;
	}
</script>

<Slider
	{id}
	min={0}
	{max}
	step={5}
	showValue
	formatValue={fmt}
	aria-label="Commute or buffer duration"
	bind:value
/>
