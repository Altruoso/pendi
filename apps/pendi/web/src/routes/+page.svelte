<script lang="ts">
	import type { GeneratedDayPlan } from '@pendi/types';
	import { onMount } from 'svelte';
	import { getLocalTimeZone, today, now as zonedNow } from '@internationalized/date';
	import DayTimeline from '@pendi/ui/day-timeline';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api';
	import { auth } from '$lib/auth.svelte';
	import { loadProfile } from '$lib/profile';

	// 'auth' = checking session; 'guest' = logged out; then the logged-in states.
	type View = 'auth' | 'guest' | 'no-profile' | 'loading' | 'ready' | 'error' | 'offline';
	let view = $state<View>('auth');
	let plan = $state<GeneratedDayPlan | null>(null);
	let started = false;

	const tz = getLocalTimeZone();
	const date = today(tz).toString();
	const greeting = (() => {
		const h = zonedNow(tz).hour;
		return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
	})();

	async function buildDay() {
		view = 'loading';
		let profile;
		try {
			profile = await loadProfile();
		} catch {
			view = 'offline';
			return;
		}
		if (!profile) {
			view = 'no-profile';
			return;
		}
		try {
			plan = await api.generateDayPlan(profile, date);
			view = 'ready';
		} catch {
			view = 'error';
		}
	}

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		if (!started) {
			started = true;
			await buildDay();
		}
	});
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	{#if view === 'guest'}
		<!-- Logged-out landing — explicit actions, no auto-redirect. -->
		<div class="flex min-h-[70vh] flex-col items-center justify-center text-center">
			<h1 class="font-display text-4xl font-semibold tracking-tight">Your day, tuned to you.</h1>
			<p class="mt-3 max-w-md text-muted-foreground">
				Pendi learns your energy and rhythms and builds a day actually worth living.
			</p>
			<div class="mt-8 flex flex-col gap-3 sm:flex-row">
				<Button href="/login" variant="outline">Log in</Button>
				<Button href="/onboarding">Get started</Button>
			</div>
		</div>
	{:else if view === 'auth'}
		<div class="flex min-h-[60vh] items-center justify-center">
			<div class="size-8 animate-pulse rounded-full bg-muted"></div>
		</div>
	{:else}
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
		{:else if view === 'no-profile'}
			<div class="rounded-xl border border-dashed p-8 text-center">
				<p class="font-medium">Let's finish setting up your days.</p>
				<p class="mt-1 text-sm text-muted-foreground">
					Tell Pendi a little about you and it'll shape your first day.
				</p>
				<Button class="mt-4" href="/onboarding">Set up my profile</Button>
			</div>
		{:else if view === 'offline'}
			<div class="rounded-xl border border-dashed p-8 text-center">
				<p class="font-medium">Can't reach Pendi right now.</p>
				<p class="mt-1 text-sm text-muted-foreground">Pendi needs a connection on the web.</p>
				<Button class="mt-4" onclick={buildDay}>Try again</Button>
			</div>
		{:else}
			<div class="rounded-xl border border-dashed p-8 text-center">
				<p class="font-medium">We couldn't build your day just now.</p>
				<Button class="mt-4" onclick={buildDay}>Try again</Button>
			</div>
		{/if}
	{/if}
</main>
