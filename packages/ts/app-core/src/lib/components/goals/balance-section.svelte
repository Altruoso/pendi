<script lang="ts">
	import { onMount } from 'svelte';
	import type { BalanceDay, OnboardingProfile, QuotaReport } from '@pendi/types';
	import { obligatedCeilingFor, sleepNeedMin, QUOTA_TUNING } from '@pendi/engine';
	import CycleBandChart from '@pendi/ui/cycle-band-chart';
	import CycleDonut from '@pendi/ui/cycle-donut';
	import CadenceDots from '@pendi/ui/cadence-dots';
	import { Button } from '@pendi/ui/button';
	import { ChevronLeft, ChevronRight, Sparkles, SlidersHorizontal } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { health } from '$lib/health.svelte.js';
	import QuotasForm from './quotas-form.svelte';

	// Today as a donut (where the 24h go, against the targets), then the last
	// ~two weeks of cycles as band charts: sleep (device-actual where synced),
	// you-time, obligations, and workout cadence vs the exercise hobby. Bands
	// are soft homes; out-of-band renders hollow, never red. Targets come from
	// the research until the user sets their own — theirs are canon, ours are
	// suggestions (docs/GOALS.md).
	let {
		profile,
		onProfileSaved
	}: {
		profile: OnboardingProfile;
		onProfileSaved: (p: OnboardingProfile) => void;
	} = $props();

	let history = $state<BalanceDay[] | null>(null);
	let quotasOpen = $state(false);

	const today = new Date().toISOString().slice(0, 10);
	const addDays = (iso: string, n: number): string =>
		new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

	onMount(async () => {
		try {
			history = await api.getBalanceHistory(addDays(today, -13), today);
		} catch {
			history = [];
		}
	});

	const sleepTarget = $derived(profile.quotas?.sleepMin ?? sleepNeedMin(profile.age));
	const youTimeTarget = $derived(profile.quotas?.youTimeMin ?? QUOTA_TUNING.youTimeDefaultMin);
	// The user's ceiling when set; otherwise the suggested one the engine
	// derives from the day's own arithmetic (waking − you-time − upkeep).
	const obligatedCeiling = $derived(obligatedCeilingFor(profile));

	/** "yours" = the user set it (canonical); "suggested" = research default. */
	const source = (set: boolean): string => (set ? 'yours' : 'suggested');

	// ── The cycle up close — today by default, the donut walks back too ─────
	let viewIdx = $state<number | null>(null);
	const selected = $derived.by(() => {
		if (!history?.length) return null;
		const idx = Math.max(0, Math.min(viewIdx ?? history.length - 1, history.length - 1));
		return { ...history[idx], idx };
	});
	const isViewingToday = $derived(selected?.date === today);
	const viewQuota = $derived<QuotaReport | null>(selected?.quota ?? null);
	const donutSegments = $derived.by(() => {
		if (!selected) return [];
		const sleep = selected.balance.sleepMin;
		const obligated = selected.balance.obligatedMin;
		const youTimeAll =
			viewQuota?.youTime.plannedMin ??
			Math.max(0, selected.balance.freeMin + selected.balance.personalMin);
		// Social is carved out of you-time for the wheel — humans need both
		// the company and the quiet; the donut shows each getting its share.
		const social = Math.min(selected.balance.connectionMin ?? 0, youTimeAll);
		const youTime = Math.max(0, youTimeAll - social);
		const upkeep = Math.max(0, 1440 - sleep - obligated - youTimeAll);
		return [
			{ label: 'Sleep', minutes: sleep, color: 'var(--kind-rest)' },
			{ label: 'Obligations', minutes: obligated, color: 'var(--kind-work)' },
			{ label: 'You time', minutes: youTime, color: 'var(--kind-personal)' },
			{ label: 'Social', minutes: social, color: 'var(--kind-connection)' },
			{ label: 'Meals & easing', minutes: upkeep, color: 'var(--kind-meal)' }
		];
	});

	const dayFmt = new Intl.DateTimeFormat(
		typeof navigator !== 'undefined' ? navigator.language : 'en-US',
		{ month: 'short', day: 'numeric', timeZone: 'UTC' }
	);
	const weekdayFmt = new Intl.DateTimeFormat(
		typeof navigator !== 'undefined' ? navigator.language : 'en-US',
		{ weekday: 'short', timeZone: 'UTC' }
	);
	const centerTitle = $derived(
		!selected
			? ''
			: isViewingToday
				? 'Today'
				: weekdayFmt.format(new Date(`${selected.date}T00:00:00Z`))
	);
	const centerSub = $derived(selected ? dayFmt.format(new Date(`${selected.date}T00:00:00Z`)) : '');

	// One warm sentence per viewed cycle — AI when the server has a key,
	// the engine's state line otherwise. Cached per date for the session.
	let reflections = $state<Record<string, { text: string; aiAvailable: boolean }>>({});
	$effect(() => {
		const date = selected?.date;
		if (!date || reflections[date] !== undefined) return;
		void api
			.getBalanceReflection(date)
			.then((r) => (reflections[date] = { text: r.text, aiAvailable: r.aiAvailable }))
			.catch(() => (reflections[date] = { text: '', aiAvailable: false }));
	});
	const reflection = $derived(selected ? reflections[selected.date] : undefined);

	// Suggest-tone readings per requirement — never red, never a verdict.
	const sleepLine = $derived.by(() => {
		if (!viewQuota) return null;
		const q = viewQuota.sleep;
		return {
			label: 'Sleep',
			color: 'var(--kind-rest)',
			amount: `${hoursish(q.plannedMin)} of ${hoursish(q.targetMin)}`,
			note: q.state === 'under' ? 'a touch under — tonight can give it back' : 'on track',
			src: source(profile.quotas?.sleepMin != null)
		};
	});
	const youTimeLine = $derived.by(() => {
		if (!viewQuota) return null;
		const q = viewQuota.youTime;
		return {
			label: 'You time',
			color: 'var(--kind-personal)',
			amount: `${hoursish(q.plannedMin)} of ${hoursish(q.targetMin)}`,
			note:
				q.state === 'under'
					? 'squeezed today — guard a gap if you can'
					: q.state === 'high'
						? 'plenty — spend some on something alive'
						: 'in the good band',
			src: source(profile.quotas?.youTimeMin != null)
		};
	});
	const obligatedLine = $derived.by(() => {
		if (!viewQuota?.obligated) return null;
		const q = viewQuota.obligated;
		return {
			label: 'Obligations',
			color: 'var(--kind-work)',
			amount: `${hoursish(q.plannedMin)} under ${hoursish(q.maxMin)}`,
			note:
				q.state === 'over' ? 'past the ceiling — an honest day, not a failing one' : 'fits the day',
			src: source(profile.quotas?.obligatedMaxMin != null)
		};
	});
	const todayLines = $derived(
		[sleepLine, youTimeLine, obligatedLine].filter((l): l is NonNullable<typeof l> => l != null)
	);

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
				· obligations ≤ <span class="font-medium">{hoursish(obligatedCeiling)}</span>
				<span class="text-muted-foreground"> per cycle</span>
			</p>
			<p class="text-xs text-muted-foreground">
				{profile.quotas
					? 'Your targets are canon — the suggested ones fill any you leave blank.'
					: 'Suggestions from the research — set your own and they become canon.'}
			</p>
		</div>
		<Button variant="outline" size="sm" onclick={() => (quotasOpen = true)}>
			<SlidersHorizontal class="size-3.5" /> Adjust
		</Button>
	</div>

	<!-- ── The cycle, up close — today by default; the arrows walk back ─────── -->
	{#if history == null}
		<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
	{:else if selected}
		<div class="rounded-xl border p-4">
			<div class="mb-2 flex items-center justify-between">
				<button
					type="button"
					class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
					aria-label="Earlier cycle"
					disabled={selected.idx === 0}
					onclick={() => (viewIdx = selected!.idx - 1)}
				>
					<ChevronLeft class="size-4" />
				</button>
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					{isViewingToday ? 'Today, up close' : 'A cycle, revisited'}
				</p>
				<button
					type="button"
					class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
					aria-label="Later cycle"
					disabled={selected.idx >= (history?.length ?? 1) - 1}
					onclick={() => (viewIdx = selected!.idx + 1)}
				>
					<ChevronRight class="size-4" />
				</button>
			</div>
			<div class="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
				<CycleDonut
					segments={donutSegments}
					{centerTitle}
					{centerSub}
					ariaLabel="How this cycle's 24 hours are shaped: sleep, obligations, you-time, social, and upkeep"
					class="shrink-0"
				/>
				<div class="w-full min-w-0 flex-1 space-y-2">
					{#each todayLines as line (line.label)}
						<div class="flex items-baseline gap-2 text-sm">
							<span
								class="size-2 shrink-0 translate-y-px rounded-full"
								style="background: {line.color}"
								aria-hidden="true"
							></span>
							<span class="font-medium">{line.label}</span>
							<span class="text-muted-foreground tabular-nums">{line.amount}</span>
							<span
								class="ml-auto shrink-0 rounded-full border px-1.5 text-[10px] text-muted-foreground"
								title={line.src === 'yours'
									? 'A target you set — canonical.'
									: 'A research suggestion — set your own to make it canon.'}>{line.src}</span
							>
						</div>
						{#if isViewingToday}
							<p class="-mt-1.5 pl-4 text-xs text-muted-foreground">{line.note}</p>
						{/if}
					{/each}
					<div class="flex items-baseline gap-2 text-sm">
						<span
							class="size-2 shrink-0 translate-y-px rounded-full"
							style="background: var(--kind-connection)"
							aria-hidden="true"
						></span>
						<span class="text-muted-foreground">Social</span>
						<span class="text-muted-foreground tabular-nums">
							{hoursish(donutSegments.find((s) => s.label === 'Social')?.minutes ?? 0)}
						</span>
						<span class="ml-auto shrink-0 text-[10px] text-muted-foreground"
							>counts toward you-time</span
						>
					</div>
					<div class="flex items-baseline gap-2 text-sm">
						<span
							class="size-2 shrink-0 translate-y-px rounded-full"
							style="background: var(--kind-meal)"
							aria-hidden="true"
						></span>
						<span class="text-muted-foreground">Meals & easing</span>
						<span class="text-muted-foreground tabular-nums">
							{hoursish(donutSegments.find((s) => s.label === 'Meals & easing')?.minutes ?? 0)}
						</span>
					</div>
				</div>
			</div>
			{#if reflection?.text}
				<!-- The sparkle marks AI-written words; the plain line is the engine's. -->
				<p
					class="mt-3 flex items-start gap-1.5 border-t pt-3 text-xs leading-relaxed text-muted-foreground"
				>
					{#if reflection.aiAvailable}
						<Sparkles class="mt-0.5 size-3 shrink-0" />
					{/if}
					<span>{reflection.text}</span>
				</p>
			{/if}
		</div>
	{/if}

	<!-- ── The last two weeks ──────────────────────────────────────────────── -->
	{#if history?.length || sleepNights.length}
		<p class="text-xs text-muted-foreground">
			Below: the last ~14 cycles. Solid bars sit inside the comfort band, hollow ones drifted out —
			context, not judgment. The dotted line is the target; the dot marks today.
		</p>
	{/if}

	<!-- Sleep — device actuals, when the phone has synced them. -->
	<div class="space-y-1.5">
		<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Sleep</p>
		{#if sleepNights.length}
			<CycleBandChart
				data={sleepNights}
				band={{ min: sleepTarget - 60, max: sleepTarget + 60, target: sleepTarget }}
				color="var(--kind-rest)"
				{today}
				ariaLabel="Sleep per night against your target band"
			/>
			<p class="text-xs text-muted-foreground">
				Nights from your phone, against the {hoursish(sleepTarget)} target ({source(
					profile.quotas?.sleepMin != null
				)}) ± an hour of grace.
			</p>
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
				{today}
				ariaLabel="Discretionary you-time per cycle against the 2–5 hour band"
			/>
			<p class="text-xs text-muted-foreground">
				Free + personal time each cycle. Most people thrive between 2–5h; your target is
				{hoursish(youTimeTarget)} ({source(profile.quotas?.youTimeMin != null)}). Above the band is
				never a problem — just an invitation.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Obligations</p>
			<CycleBandChart
				data={obligatedDays}
				band={{ min: 0, max: obligatedCeiling }}
				color="var(--kind-work)"
				{today}
				ariaLabel="Obligated time per cycle against the ceiling"
			/>
			<p class="text-xs text-muted-foreground">
				Work, classes and fixed commitments per cycle. The {hoursish(obligatedCeiling)} ceiling ({source(
					profile.quotas?.obligatedMaxMin != null
				)}) is what the day can hold and still fit your you-time and meals — a suggestion line, not
				a verdict.
			</p>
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
