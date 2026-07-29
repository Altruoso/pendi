<script lang="ts">
	// Needs-fulfillment bars — the overlap-honest companion to the cycle
	// donut. The donut shares each minute exactly once (budgets); these bars
	// let one minute feed several needs at once (a meal while watching anime
	// fills upkeep, you-time, AND leisure). One row per need: value against a
	// soft band (floor→ceiling, optional target tick), or against a ceiling
	// (obligations). In-band fills solid; the stretch past the band renders
	// hollow — never red, never a verdict.
	export interface NeedRow {
		label: string;
		/** CSS color (var(--kind-…)). */
		color: string;
		/** Minutes the day holds for this need. */
		value: number;
		/** Soft band, in minutes. Omit both for a plain bar. */
		floor?: number;
		ceil?: number;
		/** Optional target tick inside the band. */
		target?: number;
		/** Ceiling mode (obligations): under `ceil` is the good place. */
		ceilingMode?: boolean;
		/** Right-hand reading, e.g. "1½h actually · target 1h". */
		amount: string;
		/** One quiet line under the bar, already tense-correct. */
		note?: string | null;
		/** Provenance chip: "yours" | "suggested" | "logged" | null. */
		src?: string | null;
		srcTitle?: string;
	}

	let {
		rows,
		class: className = ''
	}: {
		rows: NeedRow[];
		class?: string;
	} = $props();

	/** Each need has its own scale: the band plus headroom, or the value. */
	const scaleOf = (r: NeedRow): number =>
		Math.max(r.value, r.ceil ?? 0, r.target ?? 0, r.floor ?? 0, 30) * 1.15;
	const pct = (v: number, r: NeedRow): number => Math.max(0, Math.min(100, (v / scaleOf(r)) * 100));
</script>

<div class="space-y-2.5 {className}">
	{#each rows as r (r.label)}
		{@const bandLo = r.ceilingMode ? 0 : (r.floor ?? 0)}
		{@const bandHi = r.ceil ?? 0}
		{@const inBandTop = bandHi > 0 ? Math.min(r.value, bandHi) : r.value}
		<div>
			<div class="flex items-baseline gap-2 text-sm">
				<span
					class="size-2 shrink-0 translate-y-px rounded-full"
					style="background: {r.color}"
					aria-hidden="true"
				></span>
				<span class="font-medium">{r.label}</span>
				<span class="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums">
					{r.amount}
				</span>
				{#if r.src}
					<span
						class="shrink-0 rounded-full border px-1.5 text-[10px] text-muted-foreground"
						title={r.srcTitle}>{r.src}</span
					>
				{/if}
			</div>
			<div
				data-slot="meter-track"
				class="relative mt-1 h-1.5 overflow-hidden rounded-full bg-muted"
				role="img"
				aria-label="{r.label}: {r.amount}"
			>
				{#if bandHi > 0}
					<!-- the comfortable band -->
					<div
						class="absolute inset-y-0 rounded-full opacity-20"
						style="background: {r.color}; left: {pct(bandLo, r)}%; width: {pct(bandHi, r) -
							pct(bandLo, r)}%"
					></div>
				{/if}
				<!-- the in-band (or unbanded) share: solid -->
				<div
					class="absolute inset-y-0 left-0 rounded-full"
					style="background: {r.color}; width: {pct(inBandTop, r)}%"
				></div>
				{#if bandHi > 0 && r.value > bandHi}
					<!-- past the band: hollow, never red — an observation, not an alarm -->
					<div
						class="absolute inset-y-0 rounded-full border"
						style="border-color: {r.color}; left: {pct(bandHi, r)}%; width: {pct(r.value, r) -
							pct(bandHi, r)}%"
					></div>
				{/if}
				{#if r.target != null}
					<div
						class="absolute inset-y-0 w-px opacity-70"
						style="background: {r.color}; left: {pct(r.target, r)}%"
						aria-hidden="true"
					></div>
				{/if}
			</div>
			{#if r.note}
				<p class="mt-0.5 pl-4 text-xs text-muted-foreground">{r.note}</p>
			{/if}
		</div>
	{/each}
</div>
