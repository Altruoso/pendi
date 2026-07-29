<script lang="ts">
	// The Weather widget — the day's conditions in its own dashboard tile. Reads
	// ctx.plan.weather (the SAME consensus-corrected summary the timeline uses; no
	// fetch of its own), phrased in the right tense for the viewed day.
	//
	// REFERENCE for the space-filling model: every size is driven by the MEASURED box,
	// not a token. A tiny square shows glyph + temp; a wide-short cell is one row; any
	// larger cell fills — a hero (icon + temp, scaled to the box) that GROWS when there
	// are no notable stretches, the day's stretches as a list that fills when there
	// are, and sunrise/sunset anchored as a footer. Nothing floats in dead center.
	import type { WidgetProps } from '../../types.js';
	import type { WeatherSummary, WeatherEvent } from '@pendi/types';
	import {
		Sun,
		Moon,
		CloudSun,
		CloudMoon,
		Cloud,
		CloudFog,
		CloudDrizzle,
		CloudRain,
		CloudRainWind,
		CloudSnow,
		CloudLightning,
		Sunrise,
		Sunset,
		RotateCw
	} from '@lucide/svelte';

	let { ctx, editing }: WidgetProps = $props();

	// Reload: re-poll the weather (force, bypassing the server's cache) for when the
	// last poll is too old — the app rebuilds the plan and ctx.plan.weather updates.
	let refreshing = $state(false);
	async function reload(e: MouseEvent) {
		e.stopPropagation();
		if (refreshing || editing || !ctx.refreshPlan) return;
		refreshing = true;
		try {
			await ctx.refreshPlan({ force: true });
		} finally {
			refreshing = false;
		}
	}

	let cw = $state(0);
	let ch = $state(0);
	const tiny = $derived(cw > 0 && cw < 150 && ch < 150);
	const wideShort = $derived(cw > 0 && ch > 0 && cw / ch > 1.9 && ch < 170);

	const weather = $derived(ctx.plan?.weather ?? null);
	const todayStr = new Date().toISOString().slice(0, 10);
	const when = $derived(ctx.isToday ? 'Right now' : ctx.date < todayStr ? 'That day' : 'Forecast');

	function iconFor(w: WeatherSummary) {
		const c = w.code;
		const day = w.isDaylight !== false;
		if (c >= 95) return CloudLightning;
		if (c === 85 || c === 86) return CloudSnow;
		if (c >= 80) return CloudRainWind;
		if (c >= 71) return CloudSnow;
		if (c >= 61) return CloudRain;
		if (c >= 51) return CloudDrizzle;
		if (c === 45 || c === 48) return CloudFog;
		if (c === 3) return Cloud;
		if (c === 1 || c === 2) return day ? CloudSun : CloudMoon;
		return day ? Sun : Moon; // 0 — clear
	}
	function accentFor(c: number): string {
		if (c >= 95) return 'text-kind-rest';
		if (c >= 51) return 'text-sky-500';
		if (c === 45 || c === 48 || c === 3) return 'text-muted-foreground';
		return 'text-primary';
	}

	const Icon = $derived(weather ? iconFor(weather) : Cloud);
	const accent = $derived(weather ? accentFor(weather.code) : 'text-muted-foreground');
	const notable = $derived<WeatherEvent[]>(
		(weather?.events ?? []).filter((e) => e.kind !== 'breezy' && e.kind !== 'gusty')
	);
	const hasSun = $derived(!!(weather && (weather.sunrise || weather.sunset)));

	// The hero grows (and the temperature scales up) when there's no event list to
	// fill the body; otherwise it stays compact and the list does the filling.
	const bigHero = $derived(notable.length === 0);
	const heroTempPx = $derived(
		Math.max(30, Math.min(76, Math.round(Math.min(cw, ch) / (bigHero ? 3.4 : 6.5))))
	);
	const heroIconPx = $derived(Math.round(heroTempPx * 0.95));

	function clock(hhmm: string): string {
		if (!ctx.hour12) return hhmm;
		const [h, m] = hhmm.split(':').map(Number);
		const ap = h < 12 ? 'am' : 'pm';
		return `${h % 12 || 12}:${String(m).padStart(2, '0')}${ap}`;
	}
</script>

<div
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="group relative flex h-full w-full flex-col overflow-hidden rounded-xl border p-3"
>
	{#if ctx.refreshPlan && weather && !tiny}
		<button
			type="button"
			class="absolute top-1.5 right-1.5 z-10 flex size-7 items-center justify-center rounded-lg text-muted-foreground opacity-0 transition-opacity pointer-coarse:size-9 pointer-coarse:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-100"
			title="Refresh the weather"
			aria-label="Refresh the weather"
			disabled={refreshing || editing}
			onclick={reload}
		>
			<RotateCw class="size-3.5 {refreshing ? 'animate-spin' : ''}" />
		</button>
	{/if}
	{#if weather}
		{#if tiny}
			<!-- tiny square: glyph + temperature, centered. -->
			<div class="flex h-full flex-col items-center justify-center gap-0.5 text-center">
				<Icon size={Math.min(36, Math.round(Math.min(cw, ch) / 3))} class={accent} />
				<span class="font-display text-2xl leading-none font-semibold tabular-nums"
					>{Math.round(weather.tempC)}°</span
				>
				<span class="w-full truncate text-[11px] text-muted-foreground">{weather.label}</span>
			</div>
		{:else if wideShort}
			<!-- wide + short: one row. -->
			<div class="flex h-full items-center gap-3">
				<Icon size={Math.min(48, Math.round(ch * 0.55))} class="shrink-0 {accent}" />
				<div class="min-w-0 flex-1">
					<div class="flex items-baseline gap-1.5">
						<span class="font-display text-2xl font-semibold tracking-tight tabular-nums"
							>{Math.round(weather.tempC)}°</span
						>
						<span class="truncate text-sm text-muted-foreground">{weather.label}</span>
					</div>
					<span class="block text-xs text-muted-foreground">{when}</span>
				</div>
				{#if hasSun && cw >= 280}
					<div class="flex shrink-0 flex-col items-end gap-0.5 text-xs text-muted-foreground">
						{#if weather.sunrise}
							<span class="flex items-center gap-1"
								><Sunrise class="size-3.5" />{clock(weather.sunrise)}</span
							>
						{/if}
						{#if weather.sunset}
							<span class="flex items-center gap-1"
								><Sunset class="size-3.5" />{clock(weather.sunset)}</span
							>
						{/if}
					</div>
				{/if}
			</div>
		{:else}
			<!-- larger: a hero that grows when empty, the stretches when present, and
			     sunrise/sunset anchored as a footer — the whole cell is used. -->
			<div
				class="flex w-full items-center gap-3 {bigHero
					? 'min-h-0 flex-1 justify-center'
					: 'shrink-0'}"
			>
				<Icon size={heroIconPx} class="shrink-0 {accent}" />
				<div class="min-w-0">
					<div class="flex items-baseline gap-1.5">
						<span
							class="font-display font-semibold tracking-tight tabular-nums"
							style="font-size: {heroTempPx}px; line-height: 1">{Math.round(weather.tempC)}°</span
						>
						<span class="truncate text-sm text-muted-foreground">{weather.label}</span>
					</div>
					<span class="block text-xs text-muted-foreground">{when}</span>
				</div>
			</div>

			{#if notable.length}
				<ul class="mt-2 min-h-0 flex-1 space-y-1 overflow-auto border-t pt-2">
					{#each notable as e (e.startLocal + e.kind)}
						<li class="flex items-center justify-between gap-2 text-sm">
							<span class="truncate text-foreground">{e.label}</span>
							<span class="shrink-0 text-xs tabular-nums text-muted-foreground"
								>{clock(e.startLocal)}–{clock(e.endLocal)}</span
							>
						</li>
					{/each}
				</ul>
			{/if}

			{#if hasSun}
				<div class="mt-2 grid shrink-0 grid-cols-2 gap-2 border-t pt-2">
					{#if weather.sunrise}
						<div
							data-slot="surface"
							class="flex items-center gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5"
						>
							<Sunrise class="size-4 shrink-0 text-amber-500" />
							<span class="min-w-0">
								<span class="block text-[10px] tracking-wide text-muted-foreground uppercase"
									>Sunrise</span
								>
								<span class="block text-sm font-medium tabular-nums">{clock(weather.sunrise)}</span>
							</span>
						</div>
					{/if}
					{#if weather.sunset}
						<div
							data-slot="surface"
							class="flex items-center gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5"
						>
							<Sunset class="size-4 shrink-0 text-orange-500" />
							<span class="min-w-0">
								<span class="block text-[10px] tracking-wide text-muted-foreground uppercase"
									>Sunset</span
								>
								<span class="block text-sm font-medium tabular-nums">{clock(weather.sunset)}</span>
							</span>
						</div>
					{/if}
				</div>
			{/if}
		{/if}
	{:else if ctx.planLoading}
		<div class="flex h-full items-center justify-center gap-3">
			<div class="size-9 shrink-0 animate-pulse rounded-full bg-muted/60"></div>
			<div class="h-6 w-16 animate-pulse rounded bg-muted/60"></div>
		</div>
	{:else}
		<div
			class="flex h-full flex-col items-center justify-center gap-1.5 text-center text-muted-foreground"
		>
			<CloudFog class="size-6" />
			{#if !tiny}<span class="text-xs">Weather is unavailable for this day.</span>{/if}
		</div>
	{/if}
</div>
