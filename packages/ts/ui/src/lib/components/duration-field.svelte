<script lang="ts">
	import { formatDuration } from '@pendi/types';
	import Stepper from './stepper.svelte';
	import { cn } from '$lib/utils.js';

	/**
	 * A duration in minutes as a Stepper — tap ± to nudge by `step`, type for an
	 * exact number — with the hours read back beside it once the raw minutes stop
	 * being legible ("90" quietly means "1h 30m"). The bound value is always plain
	 * minutes, so callers store exactly what they stored before.
	 */
	let {
		value = $bindable(undefined),
		onValueChange,
		min = 0,
		max = 480,
		step = 5,
		allowEmpty = false,
		disabled = false,
		id,
		name,
		'aria-label': ariaLabel,
		class: className
	}: {
		/** Minutes. */
		value?: number | undefined;
		onValueChange?: (v: number | undefined) => void;
		min?: number;
		max?: number;
		step?: number;
		allowEmpty?: boolean;
		disabled?: boolean;
		id?: string;
		name?: string;
		'aria-label'?: string;
		class?: string;
	} = $props();

	const hint = $derived(value != null && value >= 60 ? formatDuration(value) : null);
</script>

<div class={cn('flex items-center gap-2', className)}>
	<Stepper
		bind:value
		{onValueChange}
		{min}
		{max}
		{step}
		{allowEmpty}
		{disabled}
		{id}
		{name}
		suffix="min"
		aria-label={ariaLabel}
	/>
	{#if hint}
		<span class="text-muted-foreground text-xs whitespace-nowrap">{hint}</span>
	{/if}
</div>
