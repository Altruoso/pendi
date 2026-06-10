<script lang="ts">
	import type { GeneratedDayPlan, OnboardingProfile, PlanBlock } from '@pendi/types';
	import { onMount } from 'svelte';
	import {
		getLocalTimeZone,
		today,
		now as zonedNow,
		DateFormatter,
		type CalendarDate
	} from '@internationalized/date';
	import { ChevronLeft, ChevronRight, Plus } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import DayTimeline from '@pendi/ui/day-timeline';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api';
	import { auth } from '$lib/auth.svelte';
	import { loadProfile } from '$lib/profile';
	import EventEditor from '$lib/components/event-editor.svelte';
	import TodosCard from '$lib/components/todos-card.svelte';
	import { moveBlock, resizeBlock, removeThisDay, fieldsOf } from '$lib/events';
	import { planSignal } from '$lib/plan-signal.svelte';

	// 'auth' = checking session; 'guest' = logged out; then the logged-in states.
	type View = 'auth' | 'guest' | 'no-profile' | 'loading' | 'ready' | 'error' | 'offline';
	let view = $state<View>('auth');
	let plan = $state<GeneratedDayPlan | null>(null);
	let profile = $state<OnboardingProfile | null>(null);
	let started = false;

	const tz = getLocalTimeZone();
	const todayDate = today(tz);
	// The day whose schedule we're viewing — navigable into the past and future.
	let selectedDate = $state<CalendarDate>(todayDate);
	// The timeline scrolls inside its own container; center it on "now" when a
	// day first renders (only today has the now-line — other days start at top).
	let timelineScroller = $state<HTMLDivElement | null>(null);
	let centeredFor = '';
	$effect(() => {
		const d = dateStr;
		const el = timelineScroller;
		if (!plan || !el || centeredFor === d) return;
		centeredFor = d;
		requestAnimationFrame(() => {
			el.querySelector('[aria-label="Current time"]')?.scrollIntoView({ block: 'center' });
		});
	});
	const dateStr = $derived(selectedDate.toString());
	const isToday = $derived(selectedDate.compare(todayDate) === 0);

	const dayFmt = new DateFormatter('en', { weekday: 'long', month: 'short', day: 'numeric' });
	// "Today" / "Tomorrow" / "Yesterday", else the weekday name.
	const relLabel = $derived.by(() => {
		const diff = selectedDate.compare(todayDate);
		if (diff === 0) return 'Today';
		if (selectedDate.compare(todayDate.add({ days: 1 })) === 0) return 'Tomorrow';
		if (selectedDate.compare(todayDate.subtract({ days: 1 })) === 0) return 'Yesterday';
		return dayFmt.formatToParts(selectedDate.toDate(tz)).find((p) => p.type === 'weekday')!.value;
	});
	const fullDate = $derived(dayFmt.format(selectedDate.toDate(tz)));
	const greeting = (() => {
		const h = zonedNow(tz).hour;
		return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
	})();

	// The headline reframes by tense: a recap for past days, the personalized
	// greeting for today, a gentle "how to approach it" for upcoming days.
	const headline = $derived.by(() => {
		const diff = selectedDate.compare(todayDate);
		if (diff < 0) return "Here's how your day went.";
		if (diff > 0) return "Here's how you can go about this day.";
		return plan?.intro ?? "Let's shape a day worth living.";
	});

	// Weather phrased in the right tense for the day being viewed: it *was* X on a
	// past day, it *is* X today, it *will be* X on an upcoming day. Only shown once
	// the plan for the selected day has loaded, so it never lags behind the date.
	const weatherLine = $derived.by(() => {
		if (view !== 'ready' || !plan?.weather) return null;
		const { tempC, label } = plan.weather;
		const t = `${Math.round(tempC)}°C · ${label.toLowerCase()}`;
		const diff = selectedDate.compare(todayDate);
		if (diff < 0) return `It was ${t}`;
		if (diff > 0) return `It'll be ${t}`;
		return `It's ${t} right now`;
	});

	// Guards against out-of-order responses when the user navigates quickly: only
	// the most recent request is allowed to update the view.
	let reqId = 0;

	async function buildDay() {
		const mine = ++reqId;
		view = 'loading';
		let loaded;
		try {
			loaded = await loadProfile();
		} catch {
			if (mine === reqId) view = 'offline';
			return;
		}
		if (mine !== reqId) return;
		if (!loaded) {
			view = 'no-profile';
			return;
		}
		profile = loaded;
		try {
			const result = await api.generateDayPlan(loaded, dateStr);
			if (mine !== reqId) return;
			plan = result;
			view = 'ready';
		} catch {
			if (mine === reqId) view = 'error';
		}
	}

	// In-place refresh after an edit: deterministic plan only (fast, free) and
	// NO loading skeleton — the timeline just updates under the cursor.
	async function refreshQuiet(refine = false) {
		if (!profile) return buildDay();
		const mine = ++reqId;
		try {
			const result = await api.generateDayPlan(profile, dateStr, { refine });
			if (mine !== reqId) return;
			plan = result;
			view = 'ready';
		} catch {
			if (mine === reqId) toast.error("Couldn't refresh the day.");
		}
	}

	// After an edit settles, a cheap background judge decides whether the day
	// would benefit from a full AI re-tune — and only ASKS, never just does it.
	let assessSeq = 0;
	function assessInBackground(change: string) {
		const mine = ++assessSeq;
		void (async () => {
			try {
				const { recommend, reason } = await api.assessPlan(dateStr, change);
				if (!recommend || mine !== assessSeq) return;
				toast(reason || 'That change reshapes your day a little.', {
					description: 'Want Pendi to re-tune the plan around it?',
					duration: 10000,
					action: {
						label: 'Re-tune',
						onClick: () => {
							void (async () => {
								await refreshQuiet(true);
								toast.success('Day re-tuned.');
							})();
						}
					}
				});
			} catch {
				/* assess is best-effort */
			}
		})();
	}

	async function afterEdit(change: string) {
		await refreshQuiet(false);
		assessInBackground(change);
	}

	// ── Event CRUD ─────────────────────────────────────────────────────────────
	let editorOpen = $state(false);
	let editorBlock = $state<PlanBlock | null>(null);
	let editorStart = $state(540);

	const toMin = (hm?: string) => {
		const m = hm ? /^(\d{2}):(\d{2})$/.exec(hm) : null;
		return m ? Number(m[1]) * 60 + Number(m[2]) : null;
	};
	// Sensible default for "Add event": now (snapped) on today, mid-morning on
	// other days — clamped inside the waking window.
	function defaultAddMin(): number {
		const wake = toMin(profile?.wake) ?? 420;
		const sleep = toMin(profile?.sleep) ?? 1380;
		const base = isToday
			? Math.round((zonedNow(tz).hour * 60 + zonedNow(tz).minute) / 15) * 15
			: wake + 120;
		return Math.max(wake, Math.min(sleep - 45, base));
	}

	function openAdd(min?: number) {
		editorBlock = null;
		editorStart = min ?? defaultAddMin();
		editorOpen = true;
	}
	function openEdit(block: PlanBlock) {
		editorBlock = block;
		editorOpen = true;
	}
	const hhmmOf = (min: number) =>
		`${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

	async function commitMove(block: PlanBlock, start: number) {
		try {
			await moveBlock(dateStr, block, start);
			await afterEdit(`Moved "${block.title}" to ${hhmmOf(start)}`);
		} catch {
			toast.error("Couldn't move that event.");
		}
	}
	async function commitResize(block: PlanBlock, start: number, durationMin: number) {
		try {
			await resizeBlock(dateStr, block, start, durationMin);
			await afterEdit(`Resized "${block.title}" to ${durationMin} min at ${hhmmOf(start)}`);
		} catch {
			toast.error("Couldn't resize that event.");
		}
	}

	// Quick × on a block: remove from this day, with Undo. One-offs restore by
	// re-saving their add override; recurring blocks restore by deleting the
	// exclude override the removal created.
	async function commitRemove(block: PlanBlock) {
		const date = dateStr;
		const fields = fieldsOf(block);
		const wasRecurring = block.recurring;
		try {
			await removeThisDay(date, block);
			await refreshQuiet(false);
			assessInBackground(`Removed "${block.title}" from the day`);
			toast.success(`Removed "${block.title}" from this day`, {
				action: {
					label: 'Undo',
					onClick: () => {
						void (async () => {
							try {
								if (wasRecurring) {
									await api.deleteOverride(date, block.uid);
								} else {
									await api.saveOverride({
										date,
										uid: block.uid,
										op: 'add',
										patch: {
											title: fields.title,
											kind: fields.kind,
											activityType: fields.activityType,
											startLocal: fields.start,
											durationMin: fields.durationMin,
											goal: fields.goal,
											category: fields.category
										}
									});
								}
								await refreshQuiet(false);
							} catch {
								toast.error("Couldn't restore that event.");
							}
						})();
					}
				}
			});
		} catch {
			toast.error("Couldn't remove that event.");
		}
	}

	function goToDay(date: CalendarDate) {
		selectedDate = date;
		void buildDay();
	}
	const prevDay = () => goToDay(selectedDate.subtract({ days: 1 }));
	const nextDay = () => goToDay(selectedDate.add({ days: 1 }));
	const goToday = () => goToDay(todayDate);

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

	// The chat bumps this after a mutating tool runs — refresh the visible day
	// in place (no skeleton, no AI call; the chat already made the decisions).
	let handledPlanVersion = planSignal.version;
	$effect(() => {
		const v = planSignal.version;
		if (v !== handledPlanVersion) {
			handledPlanVersion = v;
			if (started) void refreshQuiet(false);
		}
	});
</script>

<main
	class={`mx-auto w-full max-w-2xl px-5 ${view === 'ready' && plan ? 'flex h-dvh min-h-0 flex-col pt-10 pb-24' : 'py-10 pb-28'}`}
>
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
		<header class="mb-7 shrink-0 space-y-4">
			<!-- Day navigation: step through past and upcoming schedules. -->
			<div class="flex items-center justify-between gap-2">
				<Button
					variant="ghost"
					size="icon"
					onclick={prevDay}
					aria-label="Previous day"
					title="Previous day"
				>
					<ChevronLeft class="size-5" />
				</Button>

				<div class="flex min-w-0 flex-col items-center text-center">
					<span class="font-display text-base font-semibold tracking-tight">{relLabel}</span>
					<span class="text-xs text-muted-foreground">{fullDate}</span>
				</div>

				<Button
					variant="ghost"
					size="icon"
					onclick={nextDay}
					aria-label="Next day"
					title="Next day"
				>
					<ChevronRight class="size-5" />
				</Button>
			</div>

			{#if !isToday}
				<div class="flex justify-center">
					<Button variant="outline" size="sm" onclick={goToday}>Back to today</Button>
				</div>
			{/if}

			<div class="space-y-1">
				{#if isToday}
					<p class="text-sm text-muted-foreground">{greeting}.</p>
				{/if}
				<h1 class="font-display text-3xl font-semibold tracking-tight">
					{headline}
				</h1>
				{#if weatherLine}
					<p class="text-sm text-muted-foreground">{weatherLine}.</p>
				{/if}
			</div>

			<!-- Day balance: where the 24h go — sleep / commitments / yours. -->
			{#if view === 'ready' && plan?.balance}
				{@const bal = plan.balance}
				{@const total = Math.max(1, bal.sleepMin + bal.obligatedMin + bal.personalMin + bal.freeMin)}
				{@const hrs = (m: number) => `${Math.round(m / 30) / 2}h`}
				<div class="space-y-1.5">
					<div class="flex h-1.5 overflow-hidden rounded-full" role="img" aria-label="Day balance">
						<div class="bg-kind-rest/70" style="width:{(bal.sleepMin / total) * 100}%"></div>
						<div class="bg-kind-work/70" style="width:{(bal.obligatedMin / total) * 100}%"></div>
						<div class="bg-kind-personal/70" style="width:{(bal.personalMin / total) * 100}%"></div>
						<div class="bg-muted" style="width:{(bal.freeMin / total) * 100}%"></div>
					</div>
					<p class="text-xs text-muted-foreground">
						{hrs(bal.sleepMin)} sleep · {hrs(bal.obligatedMin)} commitments · {hrs(
							bal.personalMin + bal.freeMin
						)} yours
					</p>
				</div>
			{/if}
			{#if view === 'ready' && plan?.conflictNotes?.length}
				<div class="space-y-0.5">
					{#each plan.conflictNotes as note (note)}
						<p class="text-xs text-muted-foreground/80 italic">{note}</p>
					{/each}
				</div>
			{/if}
		</header>

		{#if view === 'loading'}
			<div class="space-y-2.5">
				{#each Array(5) as _, i (i)}
					<div class="h-20 animate-pulse rounded-xl bg-muted"></div>
				{/each}
			</div>
		{:else if view === 'ready' && plan}
			{#if isToday}
				<div class="shrink-0"><TodosCard /></div>
			{/if}
			<div class="mb-3 flex shrink-0 justify-end">
				<Button size="sm" variant="outline" class="gap-1.5" onclick={() => openAdd()}>
					<Plus class="size-4" /> Add event
				</Button>
			</div>
			<!-- The day scrolls inside this container so the actions stay on screen;
			     content fades into the background near the end instead of clipping. -->
			<div class="relative min-h-0 flex-1">
				<div bind:this={timelineScroller} class="h-full overflow-y-auto pb-10">
					<DayTimeline
						blocks={plan.blocks}
						energyCurve={plan.energyCurve}
						date={dateStr}
						wake={profile?.wake}
						sleep={profile?.sleep}
						sunrise={plan.weather?.sunrise}
						sunset={plan.weather?.sunset}
						now
						onEdit={openEdit}
						onMove={commitMove}
						onResize={commitResize}
						onAdd={openAdd}
						onRemove={commitRemove}
					/>
				</div>
				<div
					class="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-background to-transparent"
				></div>
			</div>
			<EventEditor
				bind:open={editorOpen}
				date={dateStr}
				block={editorBlock}
				defaultStartMin={editorStart}
				onsaved={buildDay}
			/>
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
