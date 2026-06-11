<script lang="ts">
	// The day view. The profile comes from the active backend (server profile
	// on remote modes, the embedded database on local) — the SAME @pendi/engine
	// then plans the day on-device either way.
	import type { GeneratedDayPlan, OnboardingProfile } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import { generateDayPlan } from '@pendi/engine';
	import DayTimeline from '@pendi/ui/day-timeline';
	import { Button } from '@pendi/ui/button';
	import { ScanLine, LogOut } from '@lucide/svelte';
	import { conn } from '$lib/conn.svelte';
	import { getBackend } from '$lib/backend';
	import { IS_MOBILE } from '$lib/platform';

	const date = today(getLocalTimeZone()).toString();
	let plan = $state<GeneratedDayPlan | null>(null);
	let profile = $state<OnboardingProfile | null>(null);
	let loadError = $state('');

	const subtitle = $derived.by(() => {
		if (conn.mode === 'local') return 'On-device · local profile';
		try {
			return `Connected · ${new URL(conn.apiUrl).host}`;
		} catch {
			return 'Connected';
		}
	});

	onMount(async () => {
		try {
			const backend = await getBackend();
			profile = await backend.getProfile();
			if (!profile) {
				// Logged in (or local) but no profile yet → finish setup.
				await goto('/welcome/profile', { replaceState: true });
				return;
			}
			plan = generateDayPlan(profile, date);
		} catch {
			loadError =
				conn.mode === 'local'
					? "Couldn't open the local database."
					: "Couldn't reach your server. Check the connection and try again.";
		}
	});

	async function signOut() {
		await conn.reset();
		await goto('/welcome', { replaceState: true });
	}
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	<header class="mb-7 flex items-start justify-between gap-3">
		<div class="space-y-1">
			<p class="text-sm text-muted-foreground">{subtitle}</p>
			{#if plan}
				<h1 class="font-display text-3xl font-semibold tracking-tight">{plan.intro}</h1>
			{/if}
		</div>
		<div class="flex shrink-0 items-center gap-1">
			{#if IS_MOBILE && conn.mode !== 'local'}
				<Button
					type="button"
					variant="ghost"
					size="icon"
					title="Link a device"
					onclick={() => goto('/link')}
				>
					<ScanLine class="size-4" />
				</Button>
			{/if}
			<Button
				type="button"
				variant="ghost"
				size="icon"
				title={conn.mode === 'local' ? 'Leave this profile' : 'Sign out'}
				onclick={signOut}
			>
				<LogOut class="size-4" />
			</Button>
		</div>
	</header>

	{#if plan}
		<DayTimeline blocks={plan.blocks} energyCurve={plan.energyCurve} {date} now />
	{:else if loadError}
		<div class="space-y-4 rounded-2xl border p-5">
			<p class="text-sm text-destructive">{loadError}</p>
			<Button type="button" variant="outline" onclick={() => location.reload()}>Retry</Button>
		</div>
	{:else}
		<p class="text-sm text-muted-foreground">Loading your day…</p>
	{/if}
</main>
