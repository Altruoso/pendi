<script lang="ts">
	import { toast } from 'svelte-sonner';
	import {
		formatCalendarDate,
		formatDuration,
		localDayISO,
		type Pursuit,
		type TrackedMedia
	} from '@pendi/types';
	import {
		goalDistanceOf,
		isComfortGame,
		paceNeededMinPerWeek,
		projectedFinishDate,
		pursuitFinishTotal,
		pursuitRemainingMin,
		recentPaceMinPerWeek,
		seriesCanAutoComplete,
		PURSUIT_TUNING
	} from '@pendi/engine';
	import * as Popover from '@pendi/ui/popover';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import Sparkline from '@pendi/ui/sparkline';
	import PursuitPace from '@pendi/ui/pursuit-pace';
	import { media } from '$lib/media-store.svelte.js';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import Stepper from '@pendi/ui/stepper';
	import {
		Archive,
		Armchair,
		Flag,
		GripVertical,
		MoreHorizontal,
		Pencil,
		Plus,
		Trash2,
		Zap
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { loadProfile, saveProfile } from '$lib/profile.js';
	import { trackerState } from '$lib/tracker-state.svelte.js';

	// One pursuit: progress, pace feedback (Locke & Latham — trajectory AND
	// required pace), and the explicit one-tap log (Harkin — recording beats
	// acknowledging). The finish-push CTA arms on the home stretch only.
	let {
		pursuit,
		linkedMedia = null,
		pushActive = false,
		onChanged,
		onEdit,
		onFinishPush,
		onCancelPush,
		onGrip,
		onNudge,
		onReload
	}: {
		pursuit: Pursuit;
		/** The tracked media row this pursuit was promoted from, if any. */
		linkedMedia?: TrackedMedia | null;
		/** True when a finish-push schedule layer is currently live for this pursuit. */
		pushActive?: boolean;
		onChanged: (p: Pursuit) => void;
		onEdit: (p: Pursuit) => void;
		onFinishPush: (p: Pursuit) => void;
		/** Tear down the live finish push (paused blocks return immediately). The
		 *  manual counterpart to the chat tool — never AI-gated. */
		onCancelPush?: (p: Pursuit) => void;
		/** Reorder grip: pointerdown starts the list drag (section owns it).
		 *  Absent → no grip renders (shelved/done cards, single-card shelves). */
		onGrip?: (e: PointerEvent) => void;
		/** Keyboard fallback for the same affordance: move one slot up/down. */
		onNudge?: (dir: -1 | 1) => void;
		/** Refetch after a shared media write (episode mark) so this row reflects it. */
		onReload?: () => void;
	} = $props();

	// The user's LOCAL day — the pace/trajectory math must reckon "today" by the
	// user's calendar, not UTC (toISOString would roll a day early west of UTC).
	const today = (): string => localDayISO();

	const d = $derived(goalDistanceOf(pursuit));

	// A structural show's real finish line: the pursuit's own total, or — for a
	// media-linked show whose episode count wasn't captured at promote time (TMDB
	// shows) — the linked media's count. This caps "+1 ep" so you can't log past
	// the show's length, the way the library shows tab tracks explicit episodes.
	const structuralCount = $derived(
		pursuit.progress.unit === 'episodes' || pursuit.progress.unit === 'chapters'
	);
	// The listed episode/chapter count bounds what can be MARKED, but while the
	// linked series' run is still open it is not a finish line: reaching it is
	// being caught up, never finishing. Only a settled run's count (or the
	// user's own total) may complete anything — and a STORED total that merely
	// mirrors an open run's listed count is machine-aimed (legacy promotes
	// wrote it before the run status existed), so pursuitFinishTotal sets it
	// aside; a total that differs from the listed count is the user's own and
	// always wins.
	const knownCount = $derived(
		structuralCount ? (linkedMedia?.meta?.episodes ?? undefined) : undefined
	);
	const linkedSettled = $derived(!linkedMedia || seriesCanAutoComplete(linkedMedia.meta));
	const effectiveTotal = $derived(
		pursuitFinishTotal(pursuit, linkedMedia?.meta) ?? (linkedSettled ? knownCount : undefined)
	);
	// Only clamp episode/chapter shows — hour-based pursuits (comfort games)
	// intentionally run past their estimate, so they're never capped.
	// A media-linked episode/chapter pursuit shares the watchlist's watched-episode
	// set as its source of truth: the count derives from it, and marking flows the
	// same way, so a mark in either surface shows here without a separate credit.
	const isEpisodeMedia = $derived(pursuit.mediaId != null && structuralCount && !!linkedMedia);
	const watchedFromMedia = $derived(isEpisodeMedia ? linkedMedia!.watchedEpisodes.length : null);
	const currentValue = $derived(watchedFromMedia ?? pursuit.progress.current);
	const shownCurrent = $derived(
		structuralCount && effectiveTotal != null
			? Math.min(currentValue, effectiveTotal)
			: currentValue
	);
	const atFinish = $derived(
		structuralCount && effectiveTotal != null && currentValue >= effectiveTotal
	);
	// Everything listed so far is watched but the series is still running: a
	// resting state, not a finish. The card waits with the show.
	const caughtUpOpenRun = $derived(
		isEpisodeMedia && !linkedSettled && knownCount != null && (watchedFromMedia ?? 0) >= knownCount
	);
	// The lowest episode number not yet watched (1..count) — the one a mark
	// records next. Bounded by the LISTED count regardless of run status: an
	// airing show has no finish line, but episode 13 of a 12-listed run still
	// isn't a thing to mark.
	const nextUnwatched = $derived.by(() => {
		if (!linkedMedia) return null;
		const watched = new Set(linkedMedia.watchedEpisodes);
		const cap = effectiveTotal ?? knownCount ?? watched.size + 1;
		for (let n = 1; n <= cap; n++) if (!watched.has(n)) return n;
		return null;
	});

	// A fully-watched FINISHED show reads as done, not a lingering "Caught up"
	// active card: mirror the auto-completion the minute-log path already does at
	// the total. Fires once; the server bridge handles this too the moment the
	// last episode is marked, so this is the safety net for shows already at
	// 100%. Never fires for a still-running series (effectiveTotal stays open
	// there) — being caught up with an airing show is not finishing it.
	let reconciledDone = $state(false);
	$effect(() => {
		if (
			!reconciledDone &&
			isEpisodeMedia &&
			pursuit.status === 'active' &&
			effectiveTotal != null &&
			effectiveTotal > 0 &&
			watchedFromMedia != null &&
			watchedFromMedia >= effectiveTotal
		) {
			reconciledDone = true;
			api
				.updatePursuit(pursuit.id, { status: 'done' })
				.then(onChanged)
				.catch(() => (reconciledDone = false));
		}
	});

	const pct = $derived.by(() => {
		if (effectiveTotal == null || effectiveTotal <= 0) return null;
		return Math.round((shownCurrent / effectiveTotal) * 100);
	});
	const remainingMin = $derived(pursuitRemainingMin(pursuit));
	const pace = $derived(recentPaceMinPerWeek(pursuit, today()));
	const needed = $derived(paceNeededMinPerWeek(pursuit, today()));
	const projected = $derived(projectedFinishDate(pursuit, today()));
	const comfort = $derived(isComfortGame(pursuit));
	const pushReady = $derived(
		pursuit.status === 'active' && !comfort && d != null && d <= PURSUIT_TUNING.pushMaxDistance
	);

	// Open-finish-line tag. "Ongoing" is a serialized-media state — a show or
	// comic still publishing. A game (or plain book) without a total is never
	// "ongoing"; it just doesn't have an estimate yet.
	// Nature tag: which time budget the sessions draw from (silent for
	// personal — it's the default and the common case).
	const natureTag = $derived.by(() => {
		const bits = [
			pursuit.nature.includes('obligation') ? 'obligation' : null,
			pursuit.nature.includes('social') ? 'with people' : null
		].filter(Boolean);
		return bits.length ? ` · ${bits.join(' · ')}` : '';
	});
	const openTag = $derived.by(() => {
		if (pursuit.kind === 'eternal') return ' · eternal'; // no finish line, by design
		if (effectiveTotal != null || !pursuit.mediaId) return '';
		if (pursuit.kind === 'finish-game') return ' · no estimate yet';
		if (pursuit.kind === 'finish-show') return ' · ongoing';
		const k = linkedMedia?.kind;
		return k === 'manga' || k === 'webtoon' || k === 'fiction' ? ' · ongoing' : '';
	});

	// HLTB ambitions for game pursuits — tap to re-aim the finish line.
	const hltbChips = $derived.by(() => {
		if (pursuit.kind !== 'finish-game' || pursuit.progress.unit !== 'hours') return [];
		const m = linkedMedia?.meta;
		if (!m) return [];
		return [
			{ label: 'Main', hours: m.hltbMainHours },
			{ label: 'Extras', hours: m.hltbMainExtraHours },
			{ label: '100%', hours: m.hltbCompletionistHours }
		].filter((c): c is { label: string; hours: number } => c.hours != null);
	});
	const aimIs = (hours: number): boolean =>
		pursuit.progress.total != null && Math.abs(pursuit.progress.total - hours) < 0.75;
	async function reaim(hours: number) {
		if (busy || aimIs(hours)) return;
		busy = true;
		try {
			onChanged(
				await api.updatePursuit(pursuit.id, {
					progress: { ...pursuit.progress, total: hours }
				})
			);
		} catch {
			toast.error("Couldn't move the finish line.");
		} finally {
			busy = false;
		}
	}

	// Comfort-game nudge: dismissable per pursuit, warmly worded — the reasons
	// are theirs and all of them are fine.
	const COMFORT_KEY = 'pendi_comfort_dismissed';
	let comfortDismissed = $state<string[]>([]);
	$effect(() => {
		try {
			comfortDismissed = JSON.parse(localStorage.getItem(COMFORT_KEY) ?? '[]') as string[];
		} catch {
			comfortDismissed = [];
		}
	});
	function dismissComfort() {
		comfortDismissed = [...comfortDismissed, pursuit.id];
		try {
			localStorage.setItem(COMFORT_KEY, JSON.stringify(comfortDismissed));
		} catch {
			/* session-only dismissal is fine */
		}
	}
	async function makeComfortGame() {
		if (busy) return;
		busy = true;
		try {
			const profile = await loadProfile();
			if (profile) {
				const has = profile.amenities.some(
					(a) => a.label.toLowerCase().trim() === pursuit.title.toLowerCase().trim()
				);
				if (!has) {
					await saveProfile({
						...profile,
						amenities: [
							...profile.amenities,
							{
								label: pursuit.title,
								category: 'game',
								tags: ['gaming'],
								// A custom cover's wire url is derived (presigned/inline) and
								// would rot on the amenity row; only durable provider art
								// carries over.
								...(pursuit.coverItemId || !pursuit.imageUrl ? {} : { imageUrl: pursuit.imageUrl }),
								openEnded: true
							}
						]
					});
				}
			}
			onChanged(await api.updatePursuit(pursuit.id, { status: 'shelved' }));
			toast.success(`${pursuit.title} lives with your amenities now. Sessions, not a finish line.`);
		} catch {
			toast.error("Couldn't reframe that just now.");
		} finally {
			busy = false;
		}
	}

	const dayLabel = (iso: string): string => formatCalendarDate(iso);
	const hoursish = (min: number): string => formatDuration(min, { roundHalfHour: true });

	const UNIT_STEP: Record<Pursuit['progress']['unit'], { delta: number; label: string }> = {
		hours: { delta: 0.5, label: '+30 min' },
		percent: { delta: 5, label: '+5%' },
		episodes: { delta: 1, label: '+1 ep' },
		chapters: { delta: 1, label: '+1 ch' },
		pages: { delta: 10, label: '+10 pages' },
		sessions: { delta: 1, label: '+1 session' }
	};
	const step = $derived(UNIT_STEP[pursuit.progress.unit]);

	let logOpen = $state(false);
	let customAmount = $state<number | undefined>();
	let customNote = $state('');
	let busy = $state(false);

	async function log(delta: number, note?: string) {
		if (busy) return;
		busy = true;
		try {
			const updated = await api.logPursuitProgress(pursuit.id, {
				delta,
				note,
				// Re-aim the finish line to the show's real length the first time we
				// know it (TMDB shows had no total), so the server clamps the count and
				// auto-completes at the finale instead of letting +1 run forever.
				...(pursuit.progress.total == null && effectiveTotal != null
					? { total: effectiveTotal }
					: {})
			});
			onChanged(updated);
			// The logged session is a point on this pursuit's ambient signal; drop its
			// cached series so the recent-activity mini shows it right away.
			trackerState.invalidateSignal('pursuit', pursuit.id);
			if (updated.status === 'done') {
				toast.success(`"${updated.title}". Finished. Savor it.`);
			}
			logOpen = false;
			customAmount = undefined;
			customNote = '';
		} catch {
			toast.error("Couldn't log that.");
		} finally {
			busy = false;
		}
	}

	// Mark the next episode watched on the SHARED watchlist record (the same op the
	// library's episode toggle calls); the server mirrors it back onto this pursuit.
	async function markEpisode() {
		if (busy || !pursuit.mediaId || !linkedMedia || nextUnwatched == null) return;
		busy = true;
		try {
			await media.patch(pursuit.mediaId, {
				watchedEpisodes: [...linkedMedia.watchedEpisodes, nextUnwatched]
			});
			trackerState.invalidateSignal('pursuit', pursuit.id);
			onReload?.();
		} catch {
			toast.error("Couldn't mark that episode.");
		} finally {
			busy = false;
		}
	}

	async function setStatus(status: Pursuit['status']) {
		try {
			onChanged(await api.updatePursuit(pursuit.id, { status }));
		} catch {
			toast.error("Couldn't update that.");
		}
	}

	async function remove() {
		try {
			await api.deletePursuit(pursuit.id);
			onChanged({ ...pursuit, status: 'done', id: `deleted-${pursuit.id}` });
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	// When time was logged, bucketed by LOCAL day over a fixed recent window. Every
	// pursuit shows this same deterministic shape — derived straight from the log,
	// so there is no async signal to wait on and no loading skeleton. The finish
	// projection (below) rides on top only when the pursuit has a finish line.
	const ACTIVITY_DAYS = 30;
	const localDayNum = (d: Date) =>
		Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86_400_000);
	const activity = $derived.by(() => {
		const out = new Array<number>(ACTIVITY_DAYS).fill(0);
		const todayNum = localDayNum(new Date());
		for (const e of pursuit.log) {
			if (!(e.delta > 0)) continue;
			const idx = ACTIVITY_DAYS - 1 - (todayNum - localDayNum(new Date(e.at)));
			if (idx >= 0 && idx < ACTIVITY_DAYS) out[idx] += e.delta;
		}
		return out;
	});
	const hasActivity = $derived(activity.some((v) => v > 0));

	// Cumulative progress from the log, for the finish-line projection that layers
	// under the activity bars when the pursuit is finishable (and a date is projectable).
	const pacePoints = $derived.by(() => {
		let v = 0;
		const out: { at: string; value: number }[] = [];
		for (const e of pursuit.log) {
			v = Math.max(0, v + e.delta);
			out.push({ at: e.at, value: v });
		}
		return out;
	});
</script>

<div class="space-y-2.5 rounded-xl border p-3">
	<div class="flex items-start gap-2.5">
		{#if pursuit.imageUrl}
			<img
				src={pursuit.imageUrl}
				alt=""
				class="h-14 w-10 shrink-0 rounded-md object-cover"
				loading="lazy"
			/>
		{:else}
			<span class="flex h-14 w-10 shrink-0 items-center justify-center rounded-md bg-muted">
				<Flag class="size-4" />
			</span>
		{/if}
		<div class="min-w-0 flex-1">
			<p class="truncate text-sm font-medium">{pursuit.title}</p>
			<p class="text-xs text-muted-foreground">
				{#if effectiveTotal != null}
					{shownCurrent}/{effectiveTotal}
					{pursuit.progress.unit}{pct != null ? ` · ${pct}%` : ''}{natureTag}
				{:else}
					<!-- Open finish line (an airing show, an unsized game/book) — the
					     journey logs all the same; edit to set a target anytime. The
					     shared watchlist count leads for media-linked shows. -->
					{shownCurrent}
					{pursuit.progress.unit} so far{natureTag}{openTag}
				{/if}
				{#if pursuit.status === 'shelved'}&nbsp;· shelved{/if}
			</p>
		</div>
		{#if onGrip}
			<!-- Reorder handle: drag (any pointer — it's a dedicated target, so no
			     hold-to-disambiguate needed), or focus + arrow keys. -->
			<button
				type="button"
				class="shrink-0 cursor-grab touch-none rounded-md p-1.5 text-muted-foreground/60 transition-colors select-none [-webkit-touch-callout:none] hover:bg-muted hover:text-muted-foreground active:cursor-grabbing"
				aria-label="Reorder: drag, or move with the arrow keys"
				onpointerdown={onGrip}
				onkeydown={(e) => {
					if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
					e.preventDefault();
					onNudge?.(e.key === 'ArrowUp' ? -1 : 1);
				}}
			>
				<GripVertical class="size-4" />
			</button>
		{/if}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger
				class="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted"
				aria-label="Pursuit options"
			>
				<MoreHorizontal class="size-4" />
			</DropdownMenu.Trigger>
			<DropdownMenu.Content align="end">
				<DropdownMenu.Item onclick={() => onEdit(pursuit)}>
					<Pencil class="size-4" /> Edit
				</DropdownMenu.Item>
				{#if pursuit.status === 'active'}
					<DropdownMenu.Item onclick={() => setStatus('shelved')}>
						<Archive class="size-4" /> Shelve for now
					</DropdownMenu.Item>
				{:else if pursuit.status === 'shelved'}
					<DropdownMenu.Item onclick={() => setStatus('active')}>
						<Flag class="size-4" /> Pick it back up
					</DropdownMenu.Item>
				{/if}
				<DropdownMenu.Item class="text-destructive" onclick={remove}>
					<Trash2 class="size-4" /> Remove
				</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</div>

	<!-- Keyed on the HONEST finish line: a machine-aimed open-run total would
	     read as a full bar over a finish line that doesn't exist. -->
	{#if effectiveTotal != null}
		<div class="flex h-1.5 overflow-hidden rounded-full bg-muted">
			<div class="bg-primary transition-all" style="width:{Math.min(100, pct ?? 0)}%"></div>
		</div>
	{/if}

	{#if pursuit.status === 'active'}
		{#if hltbChips.length}
			<!-- The HLTB pace map: pick the ambition; the finish line follows. -->
			<div class="flex flex-wrap items-center gap-1.5">
				<span class="text-[10px] tracking-wide text-muted-foreground uppercase">HLTB</span>
				{#each hltbChips as chip (chip.label)}
					<button
						type="button"
						class={`rounded-full border px-2 py-0.5 text-xs tabular-nums transition-colors ${
							aimIs(chip.hours)
								? 'border-primary/40 bg-primary/10 font-medium text-primary'
								: 'text-muted-foreground hover:bg-muted'
						}`}
						title={aimIs(chip.hours)
							? `Your finish line: ${chip.label.toLowerCase()} (~${chip.hours}h)`
							: `Re-aim the finish line to ${chip.label.toLowerCase()} (~${chip.hours}h)`}
						disabled={busy}
						onclick={() => reaim(chip.hours)}
					>
						{chip.label}
						{chip.hours}h
					</button>
				{/each}
			</div>
		{/if}

		{#if comfort && !comfortDismissed.includes(pursuit.id)}
			<!-- Well past the estimate, no credits yet — gently offer the kinder
			     frame. Their reasons are theirs; all of them are fine. -->
			<div class="space-y-2 rounded-lg border border-dashed p-2.5">
				<p class="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
					<Armchair class="mt-0.5 size-3.5 shrink-0" />
					<span>
						{pursuit.progress.current}h in, against an estimated ~{pursuit.progress.total}h to the
						credits. If {pursuit.title} has become a place you return to rather than a road to an ending,
						that's a comfort game, and that's lovely.
					</span>
				</p>
				<div class="flex gap-1.5">
					<button
						type="button"
						class="rounded-md border px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
						disabled={busy}
						onclick={makeComfortGame}
					>
						It's a comfort game
					</button>
					<button
						type="button"
						class="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted"
						onclick={dismissComfort}
					>
						Still chasing the ending
					</button>
				</div>
			</div>
		{/if}

		<!-- One consistent representation for every pursuit: when time was logged.
		     Empty reads as a calm flat line, never a loading skeleton. -->
		<div class="relative">
			<Sparkline
				data={activity}
				variant="bars"
				height={36}
				ariaLabel={`Time logged in the last ${ACTIVITY_DAYS} days`}
				class={hasActivity ? '' : 'opacity-40'}
			/>
			{#if !hasActivity}
				<span
					class="text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center text-xs"
				>
					{pursuit.log.length ? 'No time logged lately' : 'No time logged yet'}
				</span>
			{/if}
		</div>

		<!-- Finish-line projection, layered under the activity base only when the
		     pursuit is finishable and a date can be projected from the pace. -->
		{#if pacePoints.length > 1 && effectiveTotal != null && projected}
			<PursuitPace
				points={pacePoints}
				total={effectiveTotal}
				targetDate={pursuit.targetDate}
				projectedDate={projected}
			/>
		{/if}

		<!-- Pace feedback: trajectory, then (only when a date asks) the required
		     pace — informational, never red. -->
		{#if pace > 0 && projected}
			<p class="text-xs text-muted-foreground">
				At about {hoursish(pace)} a week you'll finish around {dayLabel(projected)}.
				{#if needed != null && needed > pace}
					Your target wants about {hoursish(needed)} a week.
				{/if}
			</p>
		{:else if remainingMin != null && remainingMin > 0}
			<p class="text-xs text-muted-foreground">
				About {hoursish(remainingMin)} to the ending.
			</p>
		{/if}

		<div class="flex flex-wrap items-center gap-1.5">
			{#if atFinish || caughtUpOpenRun}
				<span
					class="rounded-md border border-primary/40 bg-primary/5 px-2.5 py-1.5 text-xs text-primary"
				>
					{caughtUpOpenRun ? 'Caught up, more on the way' : 'Caught up'}
				</span>
			{:else if isEpisodeMedia}
				<Button
					variant="outline"
					size="sm"
					disabled={busy || nextUnwatched == null}
					onclick={markEpisode}
				>
					<Plus class="size-3.5" />
					Watch ep {nextUnwatched}
				</Button>
			{:else}
				<Button variant="outline" size="sm" disabled={busy} onclick={() => log(step.delta)}>
					<Plus class="size-3.5" />
					{step.label}
				</Button>
			{/if}
			{#if !isEpisodeMedia}
				<Popover.Root bind:open={logOpen}>
					<Popover.Trigger
						class="rounded-md border px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
					>
						Log…
					</Popover.Trigger>
					<Popover.Content class="w-64 space-y-2" align="start">
						<p class="text-xs font-medium">Log progress ({pursuit.progress.unit})</p>
						<Stepper
							min={0}
							bind:value={customAmount}
							suffix={pursuit.progress.unit}
							aria-label={`Amount to log in ${pursuit.progress.unit}`}
						/>
						<Input bind:value={customNote} placeholder="Note (optional)" />
						<Button
							size="sm"
							class="w-full"
							disabled={busy || !customAmount}
							onclick={() => log(customAmount ?? 0, customNote.trim() || undefined)}
						>
							Record it
						</Button>
					</Popover.Content>
				</Popover.Root>
			{/if}

			{#if pushActive}
				<Button
					variant="ghost"
					size="sm"
					class="ml-auto gap-1.5 text-muted-foreground"
					onclick={() => onCancelPush?.(pursuit)}
				>
					<Zap class="size-3.5" /> Cancel finish push
				</Button>
			{:else if pushReady}
				<Button
					variant="ghost"
					size="sm"
					class="ml-auto gap-1.5 text-primary"
					onclick={() => onFinishPush(pursuit)}
				>
					<Zap class="size-3.5" /> Plan a finish push
				</Button>
			{/if}
		</div>
	{/if}
</div>
