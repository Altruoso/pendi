<script lang="ts">
	import type { BalanceDay, OnboardingProfile, PlanBlock } from '@pendi/types';
	import * as Dialog from '@pendi/ui/dialog';
	import { api } from '$lib/api.js';
	import { health } from '$lib/health.svelte.js';
	import { formatClock } from '$lib/time-format.js';

	// Tap a chart column → how that day holds (held / plans to hold) the
	// tapped quota: the headline number against its band, then the blocks
	// that actually feed it — so "achieved or not" is never a mystery.
	export type QuotaMetric =
		| 'sleep'
		| 'youTime'
		| 'social'
		| 'obligated'
		| 'leisure'
		| 'mind'
		| 'movement';

	let {
		open = $bindable(false),
		metric,
		date,
		day,
		profile,
		value,
		bandText,
		stateNote
	}: {
		open?: boolean;
		metric: QuotaMetric;
		date: string;
		/** The history row for the date (balance + quota + actuals), if loaded. */
		day: BalanceDay | null;
		profile: OnboardingProfile;
		/** The same effective value the chart drew (measured/logged-aware). */
		value: number;
		/** e.g. "band 1h–5h" / "target 8h" / "ceiling 9½h". */
		bandText: string;
		/** The tense-correct state line the page already speaks. */
		stateNote: string | null;
	} = $props();

	const METRIC_LABEL: Record<QuotaMetric, string> = {
		sleep: 'Sleep',
		youTime: 'You time',
		social: 'Social',
		obligated: 'Obligations',
		leisure: 'Leisure',
		mind: 'Mind engaged',
		movement: 'Movement'
	};

	const today = (): string => new Date().toISOString().slice(0, 10);
	const tense = $derived(date < today() ? 'past' : date > today() ? 'future' : 'today');
	const title = $derived(
		tense === 'today'
			? `How today is holding ${METRIC_LABEL[metric].toLowerCase()}`
			: tense === 'past'
				? `How ${dayLabel(date)} held ${METRIC_LABEL[metric].toLowerCase()}`
				: `How ${dayLabel(date)} plans to hold ${METRIC_LABEL[metric].toLowerCase()}`
	);

	function dayLabel(iso: string): string {
		return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en', {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
			timeZone: 'UTC'
		});
	}
	const hoursish = (min: number): string => {
		const h = Math.round(min / 30) / 2;
		return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
	};
	const hm = (iso: string): string => formatClock(iso.slice(11, 16));

	// The blocks that feed this metric — fetched lazily per open (the
	// deterministic plan, no AI spend), filtered by the same rules the
	// balance math uses.
	let blocks = $state<PlanBlock[] | null>(null);
	let loading = $state(false);
	const contributes = (b: PlanBlock): boolean => {
		switch (metric) {
			case 'sleep':
				return false; // sleep is the space between days, not a block
			case 'youTime':
				return b.kind === 'personal';
			case 'social':
				return b.kind === 'connection' || (b.natures?.includes('social') ?? false);
			case 'obligated':
				return b.kind === 'work';
			case 'leisure':
				return (b.natures?.includes('leisure') ?? false) || b.activityType === 'leisure';
			case 'mind':
				return b.activityType === 'focus';
			case 'movement':
				return b.kind === 'movement' || b.activityType === 'movement';
		}
	};
	const minutesOf = (b: PlanBlock): number => {
		const s = Number(b.start.slice(11, 13)) * 60 + Number(b.start.slice(14, 16));
		const e = Number(b.end.slice(11, 13)) * 60 + Number(b.end.slice(14, 16));
		return e >= s ? e - s : e + 1440 - s;
	};

	$effect(() => {
		if (!open) return;
		blocks = null;
		loading = true;
		void api
			.generateDayPlan(profile, date, { refine: false })
			.then((plan) => (blocks = plan.blocks.filter(contributes)))
			.catch(() => (blocks = []))
			.finally(() => (loading = false));
	});

	// Reality footnotes — where a measured/logged number overrode the plan.
	const measuredSleep = $derived(
		metric === 'sleep'
			? (health.snapshot?.nights.find((n) => n.date === date)?.asleepMin ?? null)
			: null
	);
	const measuredMove = $derived(
		metric === 'movement'
			? (health.snapshot?.workoutHistory?.find((w) => w.date === date)?.minutes ?? null)
			: null
	);
	const logged = $derived(
		metric === 'social'
			? (day?.actuals?.socialMin ?? null)
			: metric === 'youTime'
				? (day?.actuals?.youTimeMin ?? null)
				: null
	);
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{title}</Dialog.Title>
			<Dialog.Description>
				<span class="font-medium text-foreground tabular-nums">{hoursish(value)}</span>
				· {bandText}{stateNote ? ` — ${stateNote}` : ''}
			</Dialog.Description>
		</Dialog.Header>

		{#if metric === 'sleep'}
			<div class="space-y-1.5 text-sm">
				<p class="text-muted-foreground">
					Sleep is the space between days — planned
					<span class="tabular-nums">{hoursish(day?.balance.sleepMin ?? 0)}</span
					>{#if measuredSleep != null}, measured <span class="tabular-nums"
							>{hoursish(measuredSleep)}</span
						> by your device (the measured night is what counts){/if}.
				</p>
				{#if tense === 'future'}
					<p class="text-xs text-muted-foreground">
						A plan, not a fact — tonight decides, and the wind-down block is there to help.
					</p>
				{/if}
			</div>
		{:else if loading}
			<div class="space-y-2">
				<div class="h-9 animate-pulse rounded-lg bg-muted"></div>
				<div class="h-9 animate-pulse rounded-lg bg-muted"></div>
			</div>
		{:else if blocks?.length}
			<div class="space-y-1.5">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					{tense === 'future' ? 'Where the plan puts it' : 'Where it comes from'}
				</p>
				<ul class="max-h-56 space-y-1 overflow-y-auto">
					{#each blocks as b (b.id)}
						<li class="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm">
							<span
								class="size-2 shrink-0 rounded-full"
								style="background: var(--kind-{b.kind})"
								aria-hidden="true"
							></span>
							<span class="min-w-0 flex-1 truncate">{b.title}</span>
							<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
								{hm(b.start)}–{hm(b.end)} · {hoursish(minutesOf(b))}
							</span>
						</li>
					{/each}
				</ul>
				{#if metric === 'youTime'}
					<p class="text-xs text-muted-foreground">
						Plus whatever the day leaves unplanned — free time is yours by default.
					</p>
				{/if}
			</div>
		{:else}
			<p class="text-sm text-muted-foreground">
				{tense === 'future'
					? 'Nothing on the plan feeds this yet — there is still time to give it a block.'
					: tense === 'today'
						? 'Nothing on the plan feeds this today — it can still happen off-plan; log it if it does.'
						: 'Nothing on the plan fed this that day.'}
			</p>
		{/if}

		{#if measuredMove != null}
			<p class="text-xs text-muted-foreground">
				Your device measured <span class="tabular-nums">{hoursish(measuredMove)}</span> of workouts —
				the measured number is the one shown.
			</p>
		{/if}
		{#if logged != null}
			<p class="text-xs text-muted-foreground">
				You logged <span class="tabular-nums">{hoursish(logged)}</span> for this — reality over allotment;
				the logged number wins.
			</p>
		{/if}
	</Dialog.Content>
</Dialog.Root>
