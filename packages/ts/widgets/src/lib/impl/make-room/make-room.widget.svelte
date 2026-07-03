<script lang="ts">
	// The Make-room widget — "round out your day", the keyless fulfillment
	// recommender, lifted off the page into its own board tile. It surfaces what the
	// scheduler already placed (keep rows) and the next unmet needs (reach rows);
	// "Plan it" opens the add-event editor prefilled (the user sets the real
	// when/where), "take it off" removes a placed block. Per-row snooze is
	// date-scoped localStorage that feeds the engine's suppression set. Rhythm reach
	// rows ride the same rhythmNudge opt-out. It reads/acts ONLY through ctx (plan,
	// profile, rhythms, planActivity, dismissBlock) — never the API client.
	//
	// Space-filling, driven by the MEASURED box (not a size token): a tiny square
	// shows a glanceable count; a genuinely short-wide strip shows one tappable
	// summary; ANY cell with real height shows the full, scrollable list of clickable
	// rows — so a roomy tile always lets you act, never a dead summary.
	import type { WidgetProps } from '../../types.js';
	import type { Reminder, Rhythm } from '@pendi/types';
	import { composeFulfillment, type FulfillmentRow } from '@pendi/engine';
	import { pixelDensity } from '../../sizes.js';
	import { CalendarPlus, RotateCw, Sparkles, X } from '@lucide/svelte';

	let { ctx, editing }: WidgetProps = $props();

	let cw = $state(0);
	let ch = $state(0);
	// Bumped by the reload control to re-fetch reminders/rhythms; the reminder &
	// rhythm effects read it so they re-run on demand (not just on date change).
	let reloadKey = $state(0);
	let refreshing = $state(false);
	const density = $derived(pixelDensity(cw, ch));
	const tiny = $derived(cw > 0 && cw < 150 && ch < 150);
	const shortStrip = $derived(cw > 0 && ch > 0 && ch < 132 && cw / ch > 1.6);

	const SNOOZE_KEY = 'pendi_make_room_snooze';
	let rhythms = $state<Rhythm[]>([]);
	let reminders = $state<Reminder[]>([]);
	let snoozed = $state<Record<string, boolean>>({});

	// Snooze is per-day: reload whenever the viewed date changes (the board persists
	// across day navigation, so the widget never remounts to reset it).
	$effect(() => {
		const d = ctx.date;
		let next: Record<string, boolean> = {};
		try {
			const raw = localStorage.getItem(SNOOZE_KEY);
			if (raw) {
				const parsed = JSON.parse(raw) as { date: string; ids: string[] };
				if (parsed.date === d) next = Object.fromEntries(parsed.ids.map((id) => [id, true]));
			}
		} catch {
			/* a broken snooze record just means a row may show */
		}
		snoozed = next;
	});

	// Rhythm reach rows ride the same opt-out the single nudge used.
	$effect(() => {
		void reloadKey; // re-fetch when the reload control is tapped
		if (!ctx.rhythmNudge || !ctx.getRhythms) {
			rhythms = [];
			return;
		}
		let alive = true;
		void ctx
			.getRhythms()
			.then((r) => {
				if (alive) rhythms = r;
			})
			.catch(() => {
				/* no rhythms → no rhythm rows */
			});
		return () => {
			alive = false;
		};
	});

	// Pending reminders feed the deadline-prioritized reach rows alongside to-dos.
	$effect(() => {
		void reloadKey; // re-fetch when the reload control is tapped
		if (!ctx.getReminders) {
			reminders = [];
			return;
		}
		let alive = true;
		void ctx
			.getReminders()
			.then((r) => {
				if (alive) reminders = r;
			})
			.catch(() => {
				/* no reminders → no reminder rows */
			});
		return () => {
			alive = false;
		};
	});

	// How many rows we render before the list scrolls — grows with measured height
	// and density, never a hard-coded count. The body scrolls past it, so this only
	// bounds what we paint (the body container is `overflow-auto`, so nothing clips).
	const rowPx = $derived(density === 'compact' ? 40 : density === 'expanded' ? 52 : 46);
	const maxRows = $derived(Math.max(3, Math.ceil((ch - 44) / rowPx) + 2));

	// Surface as many reach suggestions as the measured height can show. The engine
	// still only returns as many as there are real unmet needs (+ scored todos /
	// reminders), so this never invents filler — it just stops capping at 3 when tall.
	const reachCap = $derived(Math.max(3, maxRows));

	const rows = $derived.by((): FulfillmentRow[] => {
		if (!ctx.plan || !ctx.profile) return [];
		try {
			return composeFulfillment({
				plan: ctx.plan,
				profile: ctx.profile,
				date: ctx.date,
				rhythms: ctx.rhythmNudge ? rhythms : [],
				todos: ctx.todos.items,
				reminders,
				projects: ctx.projects?.list,
				projectSteps: ctx.projects?.steps,
				suppressed: Object.keys(snoozed),
				weather: ctx.plan.weather,
				maxReach: reachCap
			});
		} catch {
			return [];
		}
	});

	// The top suggestion's short title for the strip (its prefill title when it's a
	// reach row, else its warm one-liner) — truncated in the template.
	const topLabel = $derived(rows[0]?.prefill?.title ?? rows[0]?.reason ?? '');
	// The first actionable (reach) row — the strip taps this to plan it.
	const firstReach = $derived<FulfillmentRow | null>(rows.find((r) => r.kind === 'reach') ?? null);

	// Reload: bring back everything dismissed today, re-fetch reminders/rhythms, and
	// recompute the plan — for when the day got cleared out or needs fresh ideas.
	async function reload(e: MouseEvent) {
		e.stopPropagation();
		if (refreshing || editing) return;
		snoozed = {};
		try {
			localStorage.setItem(SNOOZE_KEY, JSON.stringify({ date: ctx.date, ids: [] }));
		} catch {
			/* clearing an unwritable store is a no-op */
		}
		reloadKey += 1;
		refreshing = true;
		try {
			await ctx.refreshPlan?.();
		} finally {
			refreshing = false;
		}
	}

	function snooze(id: string) {
		snoozed = { ...snoozed, [id]: true };
		try {
			localStorage.setItem(
				SNOOZE_KEY,
				JSON.stringify({ date: ctx.date, ids: Object.keys(snoozed) })
			);
		} catch {
			/* session-only snooze is fine */
		}
	}
	function planReach(r: FulfillmentRow) {
		if (r.prefill) ctx.planActivity?.(r.prefill);
		snooze(r.id);
	}
	function dismissKeep(r: FulfillmentRow) {
		if (r.blockUid) ctx.dismissBlock?.(r.blockUid);
		snooze(r.id);
	}
</script>

<section
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="flex h-full w-full flex-col overflow-hidden rounded-xl border"
	class:pointer-events-none={editing}
>
	{#if tiny}
		<!-- tile: a glanceable count of ways to round out the day. -->
		<div class="flex h-full flex-col items-center justify-center gap-0.5 px-2 text-center">
			<Sparkles class={`size-7 ${rows.length ? 'text-primary' : 'text-primary/60'}`} />
			{#if rows.length}
				<span class="font-display text-2xl leading-none font-semibold tabular-nums"
					>{rows.length}</span
				>
				<span class="w-full truncate text-[11px] text-muted-foreground"
					>{rows.length === 1 ? 'idea' : 'ideas'}</span
				>
			{:else if ctx.planLoading}
				<div class="h-3 w-12 animate-pulse rounded bg-muted/60"></div>
			{:else}
				<span class="w-full truncate text-[11px] text-muted-foreground">Rounded out</span>
			{/if}
		</div>
	{:else if shortStrip}
		<!-- one grid row tall + wide: a tappable summary — tapping plans the top idea. -->
		<button
			type="button"
			class="flex h-full w-full items-center gap-3 px-4 text-left transition-colors hover:bg-muted/40 disabled:hover:bg-transparent"
			disabled={editing || !firstReach}
			title={firstReach ? 'Plan it on your day' : undefined}
			onclick={() => firstReach && planReach(firstReach)}
		>
			<Sparkles class={`size-6 shrink-0 ${rows.length ? 'text-primary' : 'text-primary/60'}`} />
			{#if rows.length}
				<div class="min-w-0 flex-1">
					<div class="truncate text-sm font-medium">
						{rows.length}
						{rows.length === 1 ? 'way' : 'ways'} to round out your day
					</div>
					{#if cw >= 260 && topLabel}
						<div class="truncate text-xs text-muted-foreground">{topLabel}</div>
					{/if}
				</div>
				{#if firstReach}
					<CalendarPlus class="size-4 shrink-0 text-primary" />
				{/if}
			{:else if ctx.planLoading}
				<span class="h-4 w-2/3 animate-pulse rounded bg-muted/60"></span>
			{:else}
				<span class="min-w-0 flex-1 truncate text-sm text-muted-foreground"
					>Your day looks well rounded out.</span
				>
			{/if}
		</button>
	{:else}
		<!-- rail / card / rich: the scrollable rows + their actions. -->
		<div class="flex items-center gap-2 px-4 py-3">
			<Sparkles class="size-4 text-primary" />
			<span class="text-sm font-medium">Make room</span>
			{#if rows.length}
				<span class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
					>{rows.length}</span
				>
			{/if}
			{#if ctx.refreshPlan}
				<button
					type="button"
					class="ml-auto flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60"
					title="Refresh ideas (brings back dismissed ones)"
					aria-label="Refresh ideas"
					disabled={refreshing || editing}
					onclick={reload}
				>
					<RotateCw class="size-4 {refreshing ? 'animate-spin' : ''}" />
				</button>
			{/if}
		</div>

		<div class="min-h-0 flex-1 overflow-auto border-t px-4 py-3">
			{#if rows.length}
				<ul class="space-y-1.5">
					{#each rows.slice(0, maxRows) as r (r.id)}
						<li
							class="flex items-center gap-1 rounded-lg border border-dashed pr-2 transition-colors hover:bg-muted/40"
						>
							{#if r.kind === 'keep'}
								<span class="min-w-0 flex-1 px-3 py-2 text-sm text-muted-foreground"
									>{r.reason}</span
								>
								<button
									type="button"
									class="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-primary hover:underline"
									disabled={editing}
									onclick={() => snooze(r.id)}
								>
									Keep
								</button>
								<button
									type="button"
									class="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-destructive"
									aria-label="Take it off today"
									disabled={editing}
									onclick={() => dismissKeep(r)}
								>
									<X class="size-3.5" />
								</button>
							{:else}
								<!-- The whole row schedules it (opens the editor prefilled) — tapping
								     anywhere "plans it"; the X snoozes the suggestion for today. -->
								<button
									type="button"
									class="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left"
									disabled={editing}
									title="Plan it on your day"
									onclick={() => planReach(r)}
								>
									<span class="min-w-0 flex-1 text-sm text-foreground">{r.reason}</span>
									<span class="flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
										<CalendarPlus class="size-3.5" /> Plan it
									</span>
								</button>
								<button
									type="button"
									class="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
									aria-label="Not today"
									disabled={editing}
									onclick={() => snooze(r.id)}
								>
									<X class="size-3.5" />
								</button>
							{/if}
						</li>
					{/each}
				</ul>
			{:else if ctx.planLoading}
				<div class="space-y-2 pt-1">
					<div class="h-4 w-2/3 animate-pulse rounded bg-muted/60"></div>
					<div class="h-4 w-1/2 animate-pulse rounded bg-muted/60"></div>
				</div>
			{:else}
				<div
					class="flex h-full flex-col items-center justify-center gap-1.5 text-center text-muted-foreground"
				>
					<Sparkles class="size-5 text-primary/60" />
					<span class="text-xs">Your day looks well rounded out.</span>
				</div>
			{/if}
		</div>
	{/if}
</section>
