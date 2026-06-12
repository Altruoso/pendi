<script lang="ts">
	import { onMount } from 'svelte';
	import type { BalanceDay, OnboardingProfile } from '@pendi/types';
	import { sleepNeedMin, QUOTA_TUNING } from '@pendi/engine';
	import CycleBandChart from '@pendi/ui/cycle-band-chart';
	import CadenceDots from '@pendi/ui/cadence-dots';
	import { Button } from '@pendi/ui/button';
	import { SlidersHorizontal } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { health } from '$lib/health.svelte.js';
	import QuotasForm from './quotas-form.svelte';

	// How the last ~two weeks of cycles landed against the quotas: sleep
	// (device-actual where synced), you-time, obligations, and workout cadence
	// vs the exercise hobby. Bands are soft homes; out-of-band renders hollow,
	// never red (docs/GOALS.md).
	let {
		profile,
		onProfileSaved
	}: {
		profile: OnboardingProfile;
		onProfileSaved: (p: OnboardingProfile) => void;
	} = $props();

	let history = $state<BalanceDay[] | null>(null);
	let quotasOpen = $state(false);

	const today = (): string => new Date().toISOString().slice(0, 10);
	const addDays = (iso: string, n: number): string =>
		new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

	onMount(async () => {
		try {
			history = await api.getBalanceHistory(addDays(today(), -13), today());
		} catch {
			history = [];
		}
	});

	const sleepTarget = $derived(profile.quotas?.sleepMin ?? sleepNeedMin(profile.age));
	const youTimeTarget = $derived(profile.quotas?.youTimeMin ?? QUOTA_TUNING.youTimeDefaultMin);

	// Sleep actuals come from the phone-synced health snapshot (≤14 nights).
	const sleepNights = $derived(
		(health.snapshot?.nights ?? []).map((n) => ({ date: n.date, value: n.asleepMin }))
	);
	const youTimeDays = $derived(
		(history ?? []).map((d) => ({
			date: d.date,
			value: d.quota?.youTime.plannedMin ?? Math.max(0, d.balance.freeMin + d.balance.personalMin)
		}))
	);
	const obligatedDays = $derived(
		(history ?? []).map((d) => ({ date: d.date, value: d.balance.obligatedMin }))
	);

	// Workouts per week vs the exercise hobby's cadence.
	const exerciseGoal = $derived(profile.goals.find((g) => g.category === 'exercise'));
	const workoutWeeks = $derived.by(() => {
		const days = health.snapshot?.workoutHistory ?? [];
		if (!days.length) return [];
		const weeks = new Map<string, number>();
		for (const d of days) {
			const t = Date.parse(`${d.date}T00:00:00Z`);
			const weekStart = new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86400000)
				.toISOString()
				.slice(0, 10);
			weeks.set(weekStart, (weeks.get(weekStart) ?? 0) + d.sessions);
		}
		return [...weeks.entries()]
			.sort(([a], [b]) => a.localeCompare(b))
			.slice(-3)
			.map(([start, count]) => ({ label: `wk ${start.slice(5).replace('-', '/')}`, count }));
	});

	const hoursish = (min: number): string => {
		const h = Math.round(min / 30) / 2;
		return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
	};
</script>

<div class="space-y-5">
	<div class="flex items-start justify-between gap-3">
		<div class="space-y-0.5">
			<p class="text-sm">
				Sleep <span class="font-medium">{hoursish(sleepTarget)}</span>
				· you-time <span class="font-medium">{hoursish(youTimeTarget)}</span>
				{#if profile.quotas?.obligatedMaxMin != null}
					· obligations ≤ <span class="font-medium">{hoursish(profile.quotas.obligatedMaxMin)}</span
					>
				{/if}
				<span class="text-muted-foreground"> per cycle</span>
			</p>
			<p class="text-xs text-muted-foreground">
				{profile.quotas
					? 'Soft targets — the bands below are a home, not a rule.'
					: 'Defaults from the research — adjust them to your life.'}
			</p>
		</div>
		<Button variant="outline" size="sm" onclick={() => (quotasOpen = true)}>
			<SlidersHorizontal class="size-3.5" /> Adjust
		</Button>
	</div>

	<!-- Sleep — device actuals, when the phone has synced them. -->
	<div class="space-y-1.5">
		<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Sleep</p>
		{#if sleepNights.length}
			<CycleBandChart
				data={sleepNights}
				band={{ min: sleepTarget - 60, max: sleepTarget + 60, target: sleepTarget }}
				color="var(--kind-rest)"
				ariaLabel="Sleep per night against your target band"
			/>
		{:else}
			<p class="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
				Sleep charts appear once your phone syncs health data.
			</p>
		{/if}
	</div>

	<!-- You-time + obligations, from the planned cycles. -->
	{#if history == null}
		<div class="h-28 animate-pulse rounded-xl bg-muted"></div>
	{:else if history.length}
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">You time</p>
			<CycleBandChart
				data={youTimeDays}
				band={{
					min: QUOTA_TUNING.youTimeFloorMin,
					max: QUOTA_TUNING.youTimeCeilMin,
					target: youTimeTarget
				}}
				color="var(--kind-personal)"
				ariaLabel="Discretionary you-time per cycle against the 2–5 hour band"
			/>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Obligations</p>
			<CycleBandChart
				data={obligatedDays}
				band={profile.quotas?.obligatedMaxMin != null
					? { min: 0, max: profile.quotas.obligatedMaxMin }
					: { min: 0 }}
				color="var(--kind-work)"
				ariaLabel="Obligated time per cycle"
			/>
		</div>
	{/if}

	<!-- Workouts vs the exercise hobby's cadence. -->
	{#if exerciseGoal && workoutWeeks.length}
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				{exerciseGoal.label} — {exerciseGoal.cadencePerWeek}×/week
			</p>
			<CadenceDots weeks={workoutWeeks} target={exerciseGoal.cadencePerWeek} />
		</div>
	{/if}
</div>

<QuotasForm bind:open={quotasOpen} {profile} onSaved={onProfileSaved} />
