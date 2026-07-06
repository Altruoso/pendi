<script lang="ts">
	// The one chip-row vocabulary: list filters (Users), status tabs
	// (Moderation), and the user-360 data-table switcher all render this.
	export interface Chip {
		value: string;
		label: string;
		/** Shown as a tabular count after the label (user-360 table chips). */
		count?: number;
		/** Muted styling for chips with nothing behind them (count 0). */
		dim?: boolean;
	}

	let {
		chips,
		active,
		onSelect,
		label,
		capitalize = false
	}: {
		chips: Chip[];
		active: string;
		onSelect: (value: string) => void;
		/** Accessible name for the group. */
		label: string;
		capitalize?: boolean;
	} = $props();
</script>

<div class="flex flex-wrap gap-1.5" role="group" aria-label={label}>
	{#each chips as c (c.value)}
		<button
			type="button"
			aria-pressed={active === c.value}
			onclick={() => onSelect(c.value)}
			class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs ring-1 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none {active ===
			c.value
				? 'bg-primary/10 text-primary ring-primary/30'
				: c.dim
					? 'text-muted-foreground ring-border hover:bg-muted hover:text-foreground'
					: 'ring-border hover:bg-muted'}"
		>
			<span class={capitalize ? 'capitalize' : ''}>{c.label}</span>
			{#if c.count !== undefined}
				<span
					class="tabular-nums {active === c.value ? '' : 'text-muted-foreground'} {c.count === 0
						? 'opacity-70'
						: 'font-semibold'}">{c.count}</span
				>
			{/if}
		</button>
	{/each}
</div>
