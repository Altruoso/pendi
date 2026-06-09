<script lang="ts">
	import type { GeneratedDayPlan } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { getLocalTimeZone, today, now as zonedNow } from '@internationalized/date';
	import DayTimeline from '@pendi/ui/day-timeline';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api';
	import { loadProfile } from '$lib/profile';

	type View = 'loading' | 'ready' | 'error' | 'offline';
	let view = $state<View>('loading');
	let plan = $state<GeneratedDayPlan | null>(null);

	const tz = getLocalTimeZone();
	const date = today(tz).toString();
	const greeting = (() => {
		const h = zonedNow(tz).hour;
		return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
	})();

	async function load() {
		view = 'loading';
		let profile;
		try {
			profile = await loadProfile();
		} catch {
			view = 'offline';
			return;
		}
		if (!profile) {
			await goto('/onboarding');
			return;
		}
		try {
			plan = await api.generateDayPlan(profile, date);
			view = 'ready';
		} catch {
			view = 'error';
		}
	}

	onMount(load);
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	<header class="mb-7 space-y-1">
		<p class="text-sm text-muted-foreground">{greeting}.</p>
		<h1 class="font-display text-3xl font-semibold tracking-tight">
			{#if plan}{plan.intro}{:else}Let's shape a day worth living.{/if}
		</h1>
	</header>

	{#if view === 'loading'}
		<div class="space-y-2.5">
			{#each Array(5) as _, i (i)}
				<div class="h-20 animate-pulse rounded-xl bg-muted"></div>
			{/each}
		</div>
	{:else if view === 'ready' && plan}
		{#if plan.weather}
			<p class="mb-4 text-sm text-muted-foreground">
				{Math.round(plan.weather.tempC)}°C · {plan.weather.label}
			</p>
		{/if}
		<DayTimeline blocks={plan.blocks} energyCurve={plan.energyCurve} {date} now />
	{:else if view === 'offline'}
		<div class="rounded-xl border border-dashed p-8 text-center">
			<p class="font-medium">Can't reach Pendi right now.</p>
			<p class="mt-1 text-sm text-muted-foreground">Pendi needs a connection on the web.</p>
			<Button class="mt-4" onclick={load}>Try again</Button>
		</div>
	{:else}
		<div class="rounded-xl border border-dashed p-8 text-center">
			<p class="font-medium">We couldn't build your day just now.</p>
			<Button class="mt-4" onclick={load}>Try again</Button>
		</div>
	{/if}
</main>
