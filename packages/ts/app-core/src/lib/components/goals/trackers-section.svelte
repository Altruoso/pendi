<script lang="ts">
	// Life › You "Trackers" — the one place to manage every tracker (and the reusable
	// groups that aggregated trackers fold over). A tracker is a surface over a signal
	// (self-logged, drawn from your activity, or ingested); here you create, edit and
	// delete them without needing a dashboard placement. Editing reuses the widget's
	// own tracker editor in `manage` mode (no view/span chrome) and the group manager,
	// both fed a small ctx wired straight to the shared tracker store.
	import { Button } from '@pendi/ui/button';
	import EmptyState from '@pendi/ui/empty-state';
	import { BarChart3, ChevronDown, Plus, Pencil, Users } from '@lucide/svelte';
	import {
		TrackerConfig,
		TrackerMini,
		TrackerTrend,
		GroupManager,
		type TrackerCtx
	} from '@pendi/widgets';
	import { trackerWithSignal, type Tracker, type TrackerSystem } from '@pendi/types';
	import { trackerState } from '$lib/tracker-state.svelte.js';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { auth } from '$lib/auth.svelte.js';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { boundTrackerCounts } from '$lib/comparison-view.js';
	import LifeSection from '$lib/components/life-section.svelte';
	import StartComparisonModal from '$lib/components/comparisons/start-comparison-modal.svelte';

	let sectionOpen = $state(false);
	let editorOpen = $state(false);
	let editingId = $state<string | undefined>(undefined);
	let groupsOpen = $state(false);
	// Which row is expanded into its fuller trend chart (one at a time).
	let expandedId = $state<string | undefined>(undefined);

	// The reactive list of the user's trackers (undefined while first loading).
	const trackers = $derived(trackerState.list());

	// A minimal WidgetContext exposing only the tracker ports the editor + group
	// manager read — wired to the same singletons today.svelte uses for the board.
	const ctx: TrackerCtx = {
		resolveTracker: (id) => trackerState.resolve(id),
		listTrackers: () => trackerState.list(),
		createTracker: (input) => trackerState.create(input),
		updateTracker: (id, patch) => trackerState.updateMeta(id, patch),
		deleteTracker: (id) => trackerState.remove(id),
		getTrackerSeries: (id, from, to) => trackerState.series(id, from, to),
		listTrackerSignals: () => api.listTrackerSignals(),
		listSignalRefs: (system) => trackerState.signalRefs(system),
		listTrackerGroups: () => trackerState.groups(),
		createTrackerGroup: (input) => trackerState.createGroup(input),
		updateTrackerGroup: (id, patch) => trackerState.updateGroup(id, patch),
		deleteTrackerGroup: (id) => trackerState.removeGroup(id),
		// The row below already says which trackers a goal travels out of; the editor
		// this row opens is where the goal is actually changed, so it gets the same
		// count and says the same thing beside the field. `sharedIn` is declared
		// further down (it needs `canShare`) and is only ever READ from here, when the
		// editor renders — never while this object is being built.
		countTrackerComparisons: (id) => sharedIn.get(id) ?? 0
	};

	function sourceLabel(t: Tracker): string {
		const unit = t.unit ? ` · ${t.unit}` : '';
		if (t.source === 'manual') return `You log it${unit}`;
		if (t.source === 'external') return `Fed externally${unit}`;
		// derived — note when it folds many sources / a group (an "aggregated" tracker).
		const spec = t.signal;
		const many = spec?.groupId || (spec?.sources?.length ?? 0) > 1;
		return `From your activity${many ? ' · combined' : ''}${unit}`;
	}

	// ── The row minis: each tracker shows its own last-30-days shape ─────────
	const WINDOW_DAYS = 30;
	const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
	// LOCAL calendar day (never toISOString — that's UTC and rolls a day early),
	// the tracker-wide day convention.
	function localToday(): string {
		const d = new Date();
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
	}
	function shiftDay(iso: string, n: number): string {
		const [y, m, d] = iso.split('-').map(Number);
		const dt = new Date(y, m - 1, d + n);
		return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
	}
	const end = localToday();
	const from = shiftDay(end, -(WINDOW_DAYS - 1));

	/** A derived tracker whose spec is one plain signal (no group, no filter,
	 *  at most one source, folded by plain `sum`) — servable from the SAME
	 *  signal-series cache the reverse mini-views (rhythm rows, pursuit cards)
	 *  already share. Any other fold (`any`/`distinct` clamp even a single
	 *  source to presence) must go through the server-computed derived series
	 *  so the row always matches the tracker's canonical fold rule. */
	function simpleSignal(
		t: Tracker
	): { system: TrackerSystem; metric: string; ref?: string } | null {
		const spec = t.signal;
		if (!spec || spec.groupId) return null;
		if ((spec.aggregate ?? 'sum') !== 'sum') return null;
		const srcs = spec.sources ?? [];
		if (srcs.length === 0) return { system: spec.system, metric: spec.metric };
		if (srcs.length === 1 && !srcs[0].filter)
			return { system: srcs[0].system, metric: srcs[0].metric, ref: srcs[0].ref };
		return null;
	}

	/** The row's day→count series over the window, straight from the shared
	 *  trackerState caches — no new fetch plumbing. Manual/external trackers
	 *  carry their counts on the row itself; a simple derived signal reads the
	 *  shared signal cache; an aggregated/grouped one reads the per-tracker
	 *  derived-series cache, whose fold the server computes from the spec.
	 *  `undefined` = still loading (a server-only signal on device folds to an
	 *  empty series in the store — a calm empty track, never an error). */
	function rowSeries(raw: Tracker): Record<string, number> | undefined {
		// Read through the per-id cache: optimistic day logs (the dashboard
		// widget's tap-to-log in this same session) land there first, so the
		// row can never show an older number than the widget. list() primes
		// the cache, so resolve() costs no extra fetch here.
		const t = trackerWithSignal(trackerState.resolve(raw.id) ?? raw);
		if (t.source !== 'derived') return t.data.counts;
		const s = simpleSignal(t);
		if (s) return trackerState.signalSeries(s.system, s.metric, s.ref, from, end);
		return trackerState.series(t.id, from, end);
	}

	function toggleExpand(id: string) {
		expandedId = expandedId === id ? undefined : id;
	}

	function openCreate() {
		editingId = undefined;
		editorOpen = true;
	}
	function openEdit(id: string) {
		editingId = id;
		editorOpen = true;
	}

	// The door out to "track this with someone" — the moment you want it is the
	// moment you're already looking at your own count. Only where there is
	// someone to track it with: a single-device profile has no friends or
	// circles, so the affordance simply isn't there rather than opening onto an
	// empty picker.
	const canShare = $derived(runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted');
	let shareOpen = $state(false);
	let shareTrackerId = $state<string | undefined>(undefined);

	/**
	 * Which of these trackers are already in a comparison, and in how many.
	 *
	 * This listing is where a tracker's UNIT and daily GOAL are edited, and both
	 * of those now travel to everybody in any comparison the tracker is bound to —
	 * they resolve that member's completion criterion, so a row over there reads
	 * "8 of 12 cups" (see `Tracker.target` in `@pendi/types`). Editing a number
	 * here is therefore sometimes editing what a group sees, and a surface with no
	 * comparison anywhere in it will surprise somebody with that. The row says so
	 * beside the tracker it is true of, and the same count rides into the editor
	 * (`countTrackerComparisons` on the ctx above) so the goal FIELD says it too —
	 * the row is where you notice, the field is where you change it.
	 *
	 * Read only where comparisons can exist at all: a single-device profile has no
	 * friends, circles or comparisons, and asking for a list would be a request
	 * made to answer a question nobody can have. Same gate as `canShare` above,
	 * for the same reason.
	 */
	const sharedIn = $derived(
		canShare
			? boundTrackerCounts(comparisons.list(), auth.user?.id ?? '')
			: new Map<string, number>()
	);
</script>

<LifeSection
	icon={BarChart3}
	title="Trackers"
	subtitle="Surfaces over what you do — logged by hand or drawn from your activity. Fold several together with a group."
	count={trackers?.length}
	bind:open={sectionOpen}
>
	{#snippet actions()}
		<div class="flex items-center gap-1.5">
			<Button variant="ghost" size="sm" onclick={() => (groupsOpen = true)}>
				<Users class="size-4" /> Groups
			</Button>
			<Button variant="outline" size="sm" onclick={openCreate}>
				<Plus class="size-4" /> Add
			</Button>
		</div>
	{/snippet}

	{#if trackers === undefined}
		<div class="space-y-2">
			<div class="h-14 animate-pulse rounded-xl bg-muted"></div>
			<div class="h-14 animate-pulse rounded-xl bg-muted"></div>
		</div>
	{:else if trackers.length}
		<div class="space-y-2">
			{#each trackers as t (t.id)}
				{@const counts = rowSeries(t)}
				{@const expanded = expandedId === t.id}
				{@const shared = sharedIn.get(t.id) ?? 0}
				<div class="rounded-xl border">
					<div class="flex items-center gap-1 p-3">
						<!-- The row itself is the expand affordance: tap for the fuller trend.
						     Named by its own content (name, source, mini) — aria-expanded
						     carries the open/closed state. -->
						<button
							type="button"
							class="-m-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5 text-left transition hover:bg-accent/40 active:bg-accent/60"
							aria-expanded={expanded}
							onclick={() => toggleExpand(t.id)}
						>
							<span class="text-lg leading-none">{t.emoji ?? '📊'}</span>
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">{t.name}</p>
								<p class="truncate text-xs text-muted-foreground">{sourceLabel(t)}</p>
								{#if shared > 0}
									<!-- Said in the same words the tracker picker uses when somebody
									     first agrees to it, because it is the same fact met later:
									     the numbers, the unit and the goal cross, and the name never
									     does. Stated plainly and without alarm — this is an
									     arrangement they chose, not a leak — and it is here so that
									     changing the goal below is never a surprise to a group. -->
									<p class="text-xs text-muted-foreground">
										In {shared === 1 ? 'a comparison' : `${shared} comparisons`}: its daily numbers,
										unit and goal are shared — never its name.
									</p>
								{/if}
								<div class="mt-1.5 max-w-[12rem]">
									<TrackerMini
										counts={counts ?? {}}
										colorKey={t.color}
										unit={t.unit}
										windowDays={WINDOW_DAYS}
										{end}
										loading={counts === undefined}
									/>
								</div>
							</div>
							<ChevronDown
								class="size-4 shrink-0 text-muted-foreground transition-transform {expanded
									? 'rotate-180'
									: ''}"
							/>
						</button>
						{#if canShare}
							<Button
								type="button"
								variant="ghost"
								size="icon"
								class="shrink-0 text-muted-foreground hover:text-foreground"
								aria-label="Track {t.name} with someone"
								title="Track this with someone"
								onclick={() => {
									shareTrackerId = t.id;
									shareOpen = true;
								}}
							>
								<Users class="size-4" />
							</Button>
						{/if}
						<Button
							type="button"
							variant="ghost"
							size="icon"
							class="shrink-0 text-muted-foreground hover:text-foreground"
							aria-label="Edit {t.name}"
							onclick={() => openEdit(t.id)}
						>
							<Pencil class="size-4" />
						</Button>
					</div>
					{#if expanded}
						<div class="border-t px-3 pt-2.5 pb-3">
							<TrackerTrend
								counts={counts ?? {}}
								colorKey={t.color}
								unit={t.unit}
								target={t.target}
								windowDays={WINDOW_DAYS}
								{end}
								loading={counts === undefined}
							/>
						</div>
					{/if}
				</div>
			{/each}
		</div>
	{:else}
		<EmptyState
			icon={BarChart3}
			title="No trackers yet"
			description="Add one to watch something each day: a habit you log, episodes you watch, time on a project. Or fold a few together into one."
		/>
	{/if}
</LifeSection>

<TrackerConfig bind:open={editorOpen} {ctx} trackerId={editingId} manage />
<GroupManager bind:open={groupsOpen} {ctx} />
<StartComparisonModal bind:open={shareOpen} trackerId={shareTrackerId} />
