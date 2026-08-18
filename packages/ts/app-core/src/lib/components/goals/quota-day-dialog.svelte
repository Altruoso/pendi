<script lang="ts">
	import type { BalanceDay, OnboardingProfile, PlanBlock } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import Stepper from '@pendi/ui/stepper';
	import { Button } from '@pendi/ui/button';
	import { toast } from 'svelte-sonner';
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
		stateNote,
		onLogged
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
		/** Called after the user logs a social/you-time actual, so the parent
		 *  can refetch the history (the manual counterpart to the chat tool). */
		onLogged?: () => void;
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

	// ── Log what actually happened (you-time / social) ──────────────────────
	// The plan can't see solo or social hours; the user tells Pendi, and that
	// reality overrides the plan for both the donut and unmet-need detection
	// (docs/GOALS.md). The manual door for the chat tool — never AI-gated.
	const loggable = $derived((metric === 'social' || metric === 'youTime') && date <= today());
	let logHours = $state<number | undefined>();
	let logging = $state(false);
	$effect(() => {
		// Prefill from any existing log each time the dialog opens on a loggable metric.
		if (open && loggable) logHours = logged != null ? Math.round(logged / 30) / 2 : undefined;
	});
	async function logActual() {
		const h = Number(logHours);
		if (!Number.isFinite(h) || h < 0 || h > 24) return;
		logging = true;
		const min = Math.round(h * 60);
		// Send the OTHER logged value too, so logging one never wipes the other.
		const payload: { date: string; socialMin?: number; youTimeMin?: number } = { date };
		if (metric === 'social') {
			payload.socialMin = min;
			if (day?.actuals?.youTimeMin != null) payload.youTimeMin = day.actuals.youTimeMin;
		} else {
			payload.youTimeMin = min;
			if (day?.actuals?.socialMin != null) payload.socialMin = day.actuals.socialMin;
		}
		try {
			await api.logCycleActuals(payload);
			onLogged?.();
			open = false;
			toast.success('Logged. Reality over the plan.');
		} catch {
			toast.error("Couldn't log that just now.");
		} finally {
			logging = false;
		}
	}
</script>

<!-- Mostly a detail popup — but on you-time and social it also carries the log
     control, the manual door for what the chat tool writes. That makes it an
     input surface, so it takes the platform-aware shell rather than a bare
     Dialog (AI.md), which also caps a long block list on a short screen.
     The headline stat leads the body rather than riding in `description`:
     ResponsiveModal takes a plain string there, and the number's emphasis is
     the whole point of the line. -->
<ResponsiveModal bind:open {title} class="sm:max-w-md">
	<div class="space-y-4">
		<p class="text-sm text-muted-foreground">
			<span class="font-medium text-foreground tabular-nums">{hoursish(value)}</span>
			· {bandText}{stateNote ? `, ${stateNote}` : ''}
		</p>

		{#if metric === 'sleep'}
			<div class="space-y-1.5 text-sm">
				<p class="text-muted-foreground">
					Sleep is the space between days. Planned
					<span class="tabular-nums">{hoursish(day?.balance.sleepMin ?? 0)}</span
					>{#if measuredSleep != null}, measured <span class="tabular-nums"
							>{hoursish(measuredSleep)}</span
						> by your device (the measured night is what counts){/if}.
				</p>
				{#if tense === 'future'}
					<p class="text-xs text-muted-foreground">
						A plan, not a fact: tonight decides, and the wind-down block is there to help.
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
								style="background: var(--kind-{b.kind}-mark)"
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
						Plus whatever the day leaves unplanned. Free time is yours by default.
					</p>
				{/if}
			</div>
		{:else}
			<p class="text-sm text-muted-foreground">
				{tense === 'future'
					? 'Nothing on the plan feeds this yet; there is still time to give it a block.'
					: tense === 'today'
						? 'Nothing on the plan feeds this today; it can still happen off-plan, log it if it does.'
						: 'Nothing on the plan fed this that day.'}
			</p>
		{/if}

		{#if loggable}
			<div class="space-y-1.5 border-t pt-3">
				<label
					for="log-actual"
					class="text-xs font-medium tracking-wide text-muted-foreground uppercase"
				>
					{tense === 'past' ? 'Log what happened' : 'Log what happens'}
				</label>
				<div class="flex items-center gap-2">
					<Stepper
						id="log-actual"
						min={0}
						max={24}
						step={0.5}
						suffix="hours"
						bind:value={logHours}
						aria-label="Hours"
					/>
					<Button
						size="sm"
						class="ml-auto"
						disabled={logging || logHours == null}
						onclick={logActual}
					>
						{logging ? 'Saving…' : 'Log'}
					</Button>
				</div>
				<p class="text-xs text-muted-foreground">
					{metric === 'social' ? 'Real time with people.' : 'Real time that was yours alone.'} This overrides
					the plan here.
				</p>
			</div>
		{/if}

		{#if measuredMove != null}
			<p class="text-xs text-muted-foreground">
				Your device measured <span class="tabular-nums">{hoursish(measuredMove)}</span> of workouts. The
				measured number is the one shown.
			</p>
		{/if}
		{#if logged != null}
			<p class="text-xs text-muted-foreground">
				You logged <span class="tabular-nums">{hoursish(logged)}</span> for this. Reality over allotment;
				the logged number wins.
			</p>
		{/if}
	</div>
</ResponsiveModal>
