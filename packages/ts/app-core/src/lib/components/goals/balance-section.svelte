<script lang="ts">
	import { SvelteMap } from 'svelte/reactivity';
	import type { BalanceDay, OnboardingProfile } from '@pendi/types';
	import { obligatedCeilingFor, sleepNeedMin, socialTargetFor, QUOTA_TUNING } from '@pendi/engine';
	import CycleBandChart from '@pendi/ui/cycle-band-chart';
	import SleepStagesChart from '@pendi/ui/sleep-stages-chart';
	import CadenceDots from '@pendi/ui/cadence-dots';
	import { Button } from '@pendi/ui/button';
	import * as Tabs from '@pendi/ui/tabs';
	import { SlidersHorizontal } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { health } from '$lib/health.svelte.js';
	import QuotasForm from './quotas-form.svelte';
	import QuotaDayDialog, { type QuotaMetric } from './quota-day-dialog.svelte';

	// The targets header, then a span of past cycles as charts over a range you
	// pick. Two principles run through everything here:
	// 1. Reality over allotment — where the device measured something (sleep),
	//    the measured number speaks, not the plan.
	// 2. The user's definitions are canonical — their targets widen the bands,
	//    their schedule defines what a "free day" is (never the calendar), and
	//    social is its own category, never folded into you-time.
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

	// The selected cycle to highlight across the charts. The date-nav lives on
	// the home page now, so here it's simply today.
	const todayMarked = today;

	// How far back the charts reach. Year buckets the cycles into months (the API
	// serves up to ~366 days).
	type Range = 'week' | 'month' | 'year';
	let range = $state<Range>('month');
	const rangeStart = (r: Range): string =>
		r === 'week' ? addDays(today, -6) : r === 'year' ? addDays(today, -364) : addDays(today, -29);

	$effect(() => {
		// Past cycles carry overrides (what actually happened). Refetch whenever
		// the chosen range changes (Year pulls ~a year, bucketed into months below).
		const from = rangeStart(range);
		let cancelled = false;
		void api
			.getBalanceHistory(from, today)
			.then((h) => {
				if (!cancelled) history = h;
			})
			.catch(() => {
				if (!cancelled) history = [];
			});
		return () => {
			cancelled = true;
		};
	});

	const sleepTarget = $derived(profile.quotas?.sleepMin ?? sleepNeedMin(profile.age));
	const youTimeTarget = $derived(profile.quotas?.youTimeMin ?? QUOTA_TUNING.youTimeDefaultMin);
	const socialTarget = $derived(socialTargetFor(profile));
	// The user's ceiling when set; otherwise the suggested one the engine
	// derives from the day's own arithmetic (waking − you-time − upkeep).
	const obligatedCeiling = $derived(obligatedCeilingFor(profile));

	/** "yours" = the user set it (canonical); "suggested" = research default. */
	const source = (set: boolean): string => (set ? 'yours' : 'suggested');

	/** Device-measured sleep for a date, when the phone has synced it. */
	const sleptFor = (date: string): number | null =>
		health.snapshot?.nights.find((n) => n.date === date)?.asleepMin ?? null;

	const hoursish = (min: number): string => {
		const h = Math.round(min / 30) / 2;
		return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
	};

	// ── Tap a column → how that day holds the quota ──────────────────────────
	let quotaDialog = $state<{ metric: QuotaMetric; date: string } | null>(null);
	const openQuota = (metric: QuotaMetric) => (date: string) => {
		quotaDialog = { metric, date };
	};
	const quotaDay = $derived(
		quotaDialog ? (history?.find((d) => d.date === quotaDialog!.date) ?? null) : null
	);
	/** The same effective value + band text the page already shows. */
	const quotaSummary = $derived.by(() => {
		const q = quotaDialog;
		if (!q) return null;
		const d = quotaDay;
		const bal = d?.balance;
		switch (q.metric) {
			case 'sleep': {
				const measured = sleptFor(q.date);
				return {
					value: measured ?? bal?.sleepMin ?? 0,
					bandText: `target ${hoursish(sleepTarget)}`,
					stateNote: measured != null ? 'measured by your device' : null
				};
			}
			case 'youTime':
				return {
					value: d?.actuals?.youTimeMin ?? d?.quota?.youTime.plannedMin ?? 0,
					bandText: `band ${hoursish(youBand.min)}–${hoursish(youBand.max)} · target ${hoursish(youBand.target)}`,
					stateNote: null
				};
			case 'social':
				return {
					value: d?.actuals?.socialMin ?? d?.quota?.social.plannedMin ?? 0,
					bandText: `band ${hoursish(socialBand.min)}–${hoursish(socialBand.max)} · target ${hoursish(socialBand.target)}`,
					stateNote: null
				};
			case 'obligated':
				return {
					value: bal?.obligatedMin ?? 0,
					bandText: `ceiling ${hoursish(obligatedCeiling)}`,
					stateNote:
						d?.quota?.obligated?.loaded === false ? 'a free day, by your own schedule' : null
				};
			case 'leisure':
				return {
					value: bal?.leisureMin ?? 0,
					bandText: `band ${hoursish(leisureBand.min)}–${hoursish(leisureBand.max)}`,
					stateNote: null
				};
			case 'mind':
				return {
					value: bal?.focusMin ?? 0,
					bandText: 'descriptive — no band, by design',
					stateNote: null
				};
			case 'movement':
				return {
					value: workedOutFor(q.date) ?? bal?.movementMin ?? 0,
					bandText: `band ${hoursish(movementBand.min)}–${hoursish(movementBand.max)}`,
					stateNote: workedOutFor(q.date) != null ? 'measured by your device' : null
				};
		}
	});

	// ── The range charts ─────────────────────────────────────────────────────
	// Sleep actuals come from the phone-synced health snapshot (≤14 nights).
	// Full night objects — the stage breakdown rides along where the device
	// recorded stages (deep/core/REM + the awake cap).
	const sleepNights = $derived(health.snapshot?.nights ?? []);
	const pastAndToday = $derived((history ?? []).filter((d) => d.date <= today));

	// Year view: bucket daily rows into monthly averages so a long span stays
	// readable (≤~12 bars instead of 365). Other ranges pass through unchanged.
	function bucketMonthly(
		rows: { date: string; value: number }[]
	): { date: string; value: number }[] {
		const m = new SvelteMap<string, { sum: number; n: number }>();
		for (const r of rows) {
			const ym = r.date.slice(0, 7);
			const cur = m.get(ym) ?? { sum: 0, n: 0 };
			cur.sum += r.value;
			cur.n += 1;
			m.set(ym, cur);
		}
		return [...m.entries()]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([ym, { sum, n }]) => ({ date: `${ym}-01`, value: Math.round(sum / n) }));
	}
	const byRange = (rows: { date: string; value: number }[]) =>
		range === 'year' ? bucketMonthly(rows) : rows;
	const youTimeDays = $derived(
		pastAndToday.map((d) => ({
			date: d.date,
			value:
				d.actuals?.youTimeMin ??
				d.quota?.youTime.plannedMin ??
				Math.max(0, d.balance.freeMin + d.balance.personalMin - (d.balance.connectionMin ?? 0))
		}))
	);
	const socialDays = $derived(
		pastAndToday.map((d) => ({
			date: d.date,
			value: d.actuals?.socialMin ?? d.quota?.social.plannedMin ?? d.balance.connectionMin ?? 0
		}))
	);
	const obligatedDays = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: d.balance.obligatedMin }))
	);

	// User-canonical bands: a target outside the suggested band widens it.
	const youBand = $derived({
		min: Math.min(QUOTA_TUNING.youTimeFloorMin, youTimeTarget),
		max: Math.max(QUOTA_TUNING.youTimeCeilMin, youTimeTarget),
		target: youTimeTarget
	});
	const socialBand = $derived({
		min: Math.min(QUOTA_TUNING.socialFloorMin, socialTarget),
		max: Math.max(QUOTA_TUNING.socialCeilMin, socialTarget),
		target: socialTarget
	});

	// Body movement: the device's measured workout minutes beat the plan
	// (reality over allotment), same as measured sleep.
	const workedOutFor = (date: string): number | null =>
		health.snapshot?.workoutHistory?.find((w) => w.date === date)?.minutes ?? null;
	// Movement is the two-source chart: bars carry what the device RECORDED
	// (nothing recorded → the resting dash), dots carry what the plan
	// COMMITTED — each at its own height, no verdict drawn between them.
	const movementRecorded = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: workedOutFor(d.date) ?? 0 }))
	);
	const movementCommitted = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: d.balance.movementMin ?? 0 }))
	);
	const movementBand = { min: QUOTA_TUNING.movementFloorMin, max: QUOTA_TUNING.movementCeilMin };
	const leisureDays = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: d.balance.leisureMin ?? 0 }))
	);
	const leisureBand = { min: QUOTA_TUNING.leisureFloorMin, max: QUOTA_TUNING.leisureCeilMin };
	const mindDays = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: d.balance.focusMin ?? 0 }))
	);

	// Workouts per week vs the exercise hobby's cadence.
	const exerciseGoal = $derived(profile.goals.find((g) => g.category === 'exercise'));
	const workoutWeeks = $derived.by(() => {
		const days = health.snapshot?.workoutHistory ?? [];
		if (!days.length) return [];
		const weeks = new SvelteMap<string, number>();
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
</script>

<div class="space-y-5">
	<div class="flex items-start justify-between gap-3">
		<div class="space-y-0.5">
			<p class="text-sm">
				Sleep <span class="font-medium">{hoursish(sleepTarget)}</span>
				· you-time <span class="font-medium">{hoursish(youTimeTarget)}</span>
				· social <span class="font-medium">{hoursish(socialTarget)}</span>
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

	<!-- ── How far back the charts reach ───────────────────────────────────── -->
	<div class="flex items-center justify-between gap-3">
		<p class="text-xs text-muted-foreground">Looking back over the last…</p>
		<Tabs.Root bind:value={range} class="w-auto">
			<Tabs.List>
				<Tabs.Trigger value="week" class="px-3">Week</Tabs.Trigger>
				<Tabs.Trigger value="month" class="px-3">Month</Tabs.Trigger>
				<Tabs.Trigger value="year" class="px-3">Year</Tabs.Trigger>
			</Tabs.List>
		</Tabs.Root>
	</div>

	<!-- ── The cycles over the chosen range ────────────────────────────────── -->
	{#if history?.length || sleepNights.length}
		<p class="text-xs text-muted-foreground">
			Below: the cycles over the last {range}{range === 'year' ? ', by month' : ''}. Solid bars sit
			inside a comfort band, hollow ones drifted out — context, not judgment. Dotted lines are
			targets, the dot follows today, and a thin dash at the floor is a free day by your own
			schedule.
		</p>
	{/if}

	<!-- Sleep — device actuals, when the phone has synced them. -->
	<div class="space-y-1.5">
		<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Sleep</p>
		{#if sleepNights.length}
			<SleepStagesChart
				data={sleepNights}
				band={{ min: sleepTarget - 60, max: sleepTarget + 60, target: sleepTarget }}
				{today}
				marked={todayMarked}
				onSelect={openQuota('sleep')}
				ariaLabel="Sleep per night against your target band, stage-detailed where the device recorded stages"
			/>
			<p class="text-xs text-muted-foreground">
				Nights measured by your device against the {hoursish(sleepTarget)} target ({source(
					profile.quotas?.sleepMin != null
				)}) ± an hour of grace — deep grounds the bar, core carries it, REM crowns it, and the
				hollow cap is the night's awake time. Phone-only nights know the total, not the shape.
			</p>
		{:else}
			<p class="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
				Sleep charts appear once your phone syncs health data.
			</p>
		{/if}
	</div>

	<!-- You-time, social & obligations, from the planned cycles. -->
	{#if history == null}
		<div class="h-28 animate-pulse rounded-xl bg-muted"></div>
	{:else if history.length}
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">You time</p>
			<CycleBandChart
				data={byRange(youTimeDays)}
				band={youBand}
				color="var(--kind-personal)"
				{today}
				marked={todayMarked}
				aboveOk
				onSelect={openQuota('youTime')}
				ariaLabel="Solo you-time per cycle against the comfort band"
			/>
			<p class="text-xs text-muted-foreground">
				Time that's yours alone — social lives on its own chart below. Your target is
				{hoursish(youTimeTarget)} ({source(profile.quotas?.youTimeMin != null)}); above the band is
				never a problem, so tall days stay solid.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Social</p>
			<CycleBandChart
				data={byRange(socialDays)}
				band={socialBand}
				color="var(--kind-connection)"
				{today}
				marked={todayMarked}
				onSelect={openQuota('social')}
				ariaLabel="Social time per cycle against the comfort band"
			/>
			<p class="text-xs text-muted-foreground">
				Connection each cycle — its own thing, not a slice of you-time. Target
				{hoursish(socialTarget)} ({source(profile.quotas?.socialMin != null)}): too little isolates,
				too much crowds out the quiet — both just context.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Obligations</p>
			<CycleBandChart
				data={byRange(obligatedDays)}
				band={{ min: 0, max: obligatedCeiling }}
				color="var(--kind-work)"
				{today}
				marked={todayMarked}
				mode="ceiling"
				onSelect={openQuota('obligated')}
				ariaLabel="Obligated time per cycle against the ceiling"
			/>
			<p class="text-xs text-muted-foreground">
				Work, classes and fixed commitments — loaded days measure against the
				{hoursish(obligatedCeiling)} ceiling ({source(profile.quotas?.obligatedMaxMin != null)});
				free days rest as a dash. Your schedule decides which is which — not the calendar.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Leisure</p>
			<CycleBandChart
				data={byRange(leisureDays)}
				band={leisureBand}
				color="var(--leisure)"
				{today}
				marked={todayMarked}
				onSelect={openQuota('leisure')}
				ariaLabel="Leisure-character minutes per cycle against the soft band"
			/>
			<p class="text-xs text-muted-foreground">
				Restorative play wherever it lives — a leisure work dinner counts. Thin on loaded days is
				circumstance, never a failing; far past the band, day after day, quietly crowds out the rest
				— both just context.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Mind engaged</p>
			<CycleBandChart
				data={byRange(mindDays)}
				band={{ min: 0 }}
				color="var(--mind)"
				{today}
				marked={todayMarked}
				aboveOk
				onSelect={openQuota('mind')}
				ariaLabel="Mental-engagement minutes per cycle — descriptive, no band"
			/>
			<p class="text-xs text-muted-foreground">
				Every focus-character minute, the workday included — purely descriptive, no band by design:
				how much is right depends on the day you're living. Practice envelopes (per skill) live up
				in the day view.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				Movement — body
			</p>
			<CycleBandChart
				data={byRange(movementRecorded)}
				dots={byRange(movementCommitted)}
				dotLabel="committed"
				band={movementBand}
				color="var(--kind-movement)"
				{today}
				marked={todayMarked}
				aboveOk
				onSelect={openQuota('movement')}
				ariaLabel="Body movement per cycle: recorded activity as bars, the plan's committed minutes as dots, against the WHO-derived band"
			/>
			<p class="text-xs text-muted-foreground">
				Two sources, no verdict: bars are what your device recorded; each hollow dot is what the
				plan committed that day — above, under, or inside the WHO zone. How they meet is yours to
				read.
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

{#if quotaDialog && quotaSummary}
	<QuotaDayDialog
		bind:open={() => quotaDialog !== null, (v) => !v && (quotaDialog = null)}
		metric={quotaDialog.metric}
		date={quotaDialog.date}
		day={quotaDay}
		{profile}
		value={quotaSummary.value}
		bandText={quotaSummary.bandText}
		stateNote={quotaSummary.stateNote}
	/>
{/if}
