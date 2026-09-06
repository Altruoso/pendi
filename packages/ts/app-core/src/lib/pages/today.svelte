<script lang="ts">
	import type {
		ActivityType,
		FeedItem,
		GeneratedDayPlan,
		OnboardingProfile,
		PlanBlock,
		PlanConflict,
		PlanConflictResolution,
		NatureTag,
		TimeKind,
		Todo
	} from '@pendi/types';
	import {
		cycleDonutModel,
		groggyWindows,
		isExternalEventUid,
		projectedSleepCycle,
		projectRefOfUid,
		sleepGuidance
	} from '@pendi/engine';
	import { onMount, tick } from 'svelte';
	import {
		getLocalTimeZone,
		today,
		now as zonedNow,
		parseDate,
		DateFormatter,
		type CalendarDate,
		type DateValue
	} from '@internationalized/date';
	import { ChevronLeft, ChevronRight, Layers, X } from '@lucide/svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import Loader from '@pendi/ui/loader';
	import Notice from '@pendi/ui/notice';
	import { Calendar } from '@pendi/ui/calendar';
	import * as Popover from '@pendi/ui/popover';
	import { resolvePrecision, windowFor, windowLabel } from '@pendi/ui/precision';
	import { api } from '$lib/api.js';
	import { subscription } from '$lib/subscription.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { health } from '$lib/health.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import { formatClock, formatClockRange, formatDuration } from '$lib/time-format.js';
	import EventEditor from '$lib/components/event-editor.svelte';
	import EventDetails from '$lib/components/event-details.svelte';
	import ConflictResolutionSheet from '$lib/components/conflict-resolution-sheet.svelte';
	import OfferAvailabilityDialog from '$lib/components/circles/offer-availability-dialog.svelte';
	import PursuitNudge from '$lib/components/pursuit-nudge.svelte';
	import Pomodoro from '$lib/components/pomodoro.svelte';
	import { WidgetBoard, YourDayTimeline, dashboards, widgetType } from '@pendi/widgets';
	import type { WidgetContext, DashboardState } from '@pendi/widgets';
	import { journalState } from '../journal-state.svelte.js';
	import JournalCompose from '../components/journal/journal-compose.svelte';
	import FeedArticleSheet from '../components/feed-article-sheet.svelte';
	import { mediaLibrary } from '$lib/media-library.svelte.js';
	import { saveLibraryMediaItem } from '$lib/message-attachments.js';
	import { treeLibrary } from '$lib/tree-library.svelte.js';
	import { treeState } from '$lib/tree-state.svelte.js';
	import { trackerState } from '$lib/tracker-state.svelte.js';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { boundTrackerCounts } from '$lib/comparison-view.js';
	import {
		consumePendingGrowFallback,
		consumePendingTree,
		consumeStashedTreePlacement,
		openTreeStudio,
		placeSavedTree,
		takeTreeReturnOffer,
		takeTreeStudioSourceWidget,
		treeReturnHref
	} from '$lib/tree-studio.js';
	import { todosData } from '$lib/todos-data.svelte.js';
	import { projectsData } from '$lib/projects-data.svelte.js';
	import { MediaQuery } from 'svelte/reactivity';
	import {
		moveBlock,
		resizeBlock,
		removeThisDay,
		addOneTime,
		hhmm,
		fieldsOf,
		ENGINE_SUGGESTED,
		setWakeForDay,
		clearWakeForDay
	} from '$lib/events.js';
	import { planSignal } from '$lib/plan-signal.svelte.js';

	// 'auth' is the session CHECK, not a signed-in state.
	type View = 'auth' | 'no-profile' | 'loading' | 'ready' | 'error' | 'offline';
	let view = $state<View>('auth');
	let plan = $state<GeneratedDayPlan | null>(null);
	let profile = $state<OnboardingProfile | null>(null);
	/** The plate's own load, kept so the auto-clear sweep can wait for it — the
	 *  profile that says what to clear arrives on a different await than the list. */
	let plateLoad: Promise<void> | null = null;
	let platePruned = false;
	let started = false;

	const tz = getLocalTimeZone();
	const todayDate = today(tz);
	let selectedDate = $state<CalendarDate>(todayDate);
	const dateStr = $derived(selectedDate.toString());
	let offerOpen = $state(false);
	let calOpen = $state(false);
	const isToday = $derived(selectedDate.compare(todayDate) === 0);
	const clockOf = (iso: string) => formatClock(iso.slice(11, 16));
	// Blocks carry wall-clock-on-the-day times (the app reads `iso.slice(11,16)`,
	// not the instant), so compare minutes-of-day against the current wall clock,
	// NEVER Date.now() instants.
	const blockMin = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
	const nowMin = $derived.by(() => {
		void minuteTick;
		const n = zonedNow(tz);
		return n.hour * 60 + n.minute;
	});
	const upNextBlock = $derived.by(() => {
		if (!isToday || view !== 'ready' || !plan?.blocks?.length) return null;
		return (
			plan.blocks
				.filter((b) => blockMin(b.start) > nowMin)
				.sort((a, b) => blockMin(a.start) - blockMin(b.start))[0] ?? null
		);
	});
	// Null under a minute out: the absolute clock alone beats "in 0 min".
	const upNextIn = $derived.by(() => {
		if (!upNextBlock) return null;
		const d = blockMin(upNextBlock.start) - nowMin;
		if (d < 1) return null;
		return d < 60 ? `in ${d} min` : `in ${formatDuration(d)}`;
	});
	/**
	 * The "Up next" card's copy, RESOLVED BY REGISTER here rather than left for
	 * each consumer to defend against.
	 *
	 * A `window` block wears no clock, and "in 40 min" is a start time in relative
	 * clothing, so it goes with it — a start time ALONE costs real enjoyment
	 * (docs/WELLBEING_EVIDENCE.md §4.2). Fixed at the source because `startLabel`
	 * is typed `string`: a consumer that rendered it without checking the register
	 * would print a clock time for a leisure block.
	 */
	const upNextLabels = $derived.by(() => {
		const b = upNextBlock;
		if (!b) return null;
		if (resolvePrecision(b) !== 'window') {
			return { startLabel: clockOf(b.start), inLabel: upNextIn };
		}
		const start = blockMin(b.start);
		// A block unfolded past midnight ends at a SMALLER minute-of-day than it
		// starts; without this the window is zero-length and the duration a lie.
		let end = blockMin(b.end);
		if (end < start) end += 1440;
		const nominal = { start, end };
		// No `bounds`: this is a phrase, not geometry, and a hardcoded 0..1440 ceiling
		// is exactly what would clip an unfolded late-night window.
		return { startLabel: windowLabel(nominal, windowFor(nominal)), inLabel: null };
	});

	// Read live off prefs rather than captured once, so flipping the setting takes
	// effect on return to this tab. The saved board is untouched either way.
	const simple = $derived(prefs.current.todayView === 'simple');

	// A `?w=<type>` query param, so the board↔detail swap is a real navigation:
	// URL-addressable, back-button friendly, and the layout's onNavigate can wrap
	// it in a View Transition.
	const activeDetailType = $derived(page.url.searchParams.get('w'));
	/**
	 * `?w=` addresses a WIDGET's detail, so it means nothing where the board is not.
	 * In Simple Today a stale or shared one would open a surface with no way back —
	 * the board it closes to is not being rendered — so it falls through to the
	 * timeline, which is already the page.
	 */
	const ActiveDetail = $derived(
		!simple && activeDetailType ? (widgetType(activeDetailType)?.detail ?? null) : null
	);
	function openWidgetDetail(type: string) {
		const u = new URL(page.url);
		u.searchParams.set('w', type);
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- same-page query-string nav, no route to resolve()
		void goto(`${u.pathname}${u.search}`, { keepFocus: true, noScroll: true });
	}
	function closeWidgetDetail() {
		const u = new URL(page.url);
		u.searchParams.delete('w');
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- same-page query-string nav, no route to resolve()
		void goto(`${u.pathname}${u.search}`, { keepFocus: true, noScroll: true });
	}

	// Another URL-addressable state, rendered over the hidden board exactly like a
	// widget detail.
	const activeJournalDate = $derived(page.url.searchParams.get('journal'));
	function openJournal(date: string) {
		const u = new URL(page.url);
		u.searchParams.set('journal', date);
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- same-page query-string nav, no route to resolve()
		void goto(`${u.pathname}${u.search}`, { keepFocus: true, noScroll: true });
	}
	function closeJournal() {
		const u = new URL(page.url);
		u.searchParams.delete('journal');
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- same-page query-string nav, no route to resolve()
		void goto(`${u.pathname}${u.search}`, { keepFocus: true, noScroll: true });
	}

	let articleItem = $state<FeedItem | null>(null);

	// A tree grown in THIS browser FOR the native app: saved to the library, but its
	// widget belongs on the phone's board, so this id drives the return card.
	let treeReturn = $state<string | null>(null);

	// A monotonic counter the your-day detail watches (ctx.dayView.focusRequest).
	let timelineFocus = $state<{ uid: string; n: number } | null>(null);
	function focusBlockOnTimeline(uid: string) {
		timelineFocus = { uid, n: (timelineFocus?.n ?? 0) + 1 };
		// Simple Today already IS the timeline, so routing would push a history
		// entry that changes nothing and leaves a back step that appears to do nothing.
		if (!simple) openWidgetDetail('your-day');
	}
	// Reach rows aren't placed yet: drop a reversible one-time block, rebuild so it
	// exists in the plan, then transition in focused on it.
	async function planAndFocus(prefill: {
		title: string;
		kind: TimeKind;
		activityType: ActivityType;
		natures?: NatureTag[];
	}) {
		try {
			const uid = await addOneTime(dateStr, {
				title: prefill.title,
				kind: prefill.kind,
				activityType: prefill.activityType,
				// The seeding entity's register has to reach the saved block: a block
				// placed without natures reads as unstated, and the absent case resolves
				// to a clock — stamping a start time on a leisure-register project.
				...(prefill.natures?.length ? { natures: prefill.natures } : {}),
				start: hhmm(defaultAddMin()),
				durationMin: 60
			});
			await refreshQuiet(false);
			await tick();
			focusBlockOnTimeline(uid);
		} catch {
			toast.error("Couldn't add that just now.");
		}
	}
	const dayModel = $derived.by(() => {
		if (view !== 'ready' || !plan?.balance || !profile) return null;
		try {
			return cycleDonutModel({
				balance: plan.balance,
				quota: plan.quota,
				profile,
				measuredSleepMin:
					health.snapshot?.nights.find((n) => n.date === dateStr)?.asleepMin ?? null,
				measuredMovementMin:
					health.snapshot?.workoutHistory?.find((w) => w.date === dateStr)?.minutes ?? null
			});
		} catch {
			return null;
		}
	});

	// The widgets package stays pure, so the app owns the Pomodoro and its store.
	let pomoOpen = $state(false);
	let pomoTodo = $state<Todo | null>(null);

	// The AI is the optional fast path beside the manual "Add event" door. Lands on
	// the Life tab, whose default Pendi sub-tab consumes the ?draft= prefill.
	const planDraftHref = $derived(
		`/life?draft=${encodeURIComponent(
			`Suggest how to best spend my free time ${isToday ? 'today' : `on ${dateStr}`} — look at my open gaps and what I've been wanting to make time for.`
		)}`
	);

	// app-core owns the singletons, so the app-specific slices are built here. No
	// widget refetches the plan.
	/**
	 * The static-asset cache epoch, read once and handed to every widget.
	 *
	 * Widgets stamp it onto urls for MUTABLE static assets, so an admin bumping the
	 * epoch changes the cache KEY: without it a texture whose bytes change under the
	 * same name stays invisible until `max-age=604800` expires, and no redeploy or
	 * CDN purge reaches it.
	 *
	 * Best-effort: `undefined` leaves urls exactly as they are. Every mode answers
	 * this one — on-device returns an empty config, since a device loads those
	 * textures from its own bundle — so there is no mode check to make.
	 */
	let assetVersion = $state<number | undefined>(undefined);
	onMount(async () => {
		try {
			assetVersion = (await api.getAssetConfig()).version;
		} catch {
			/* leave the urls unstamped — the bust is all that is lost */
		}
	});

	/** The same gate the Life › You trackers listing uses: a standalone profile has
	 *  nobody to compare with, so the question is never asked rather than asked and
	 *  answered "none". */
	const canCompare = $derived(runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted');

	const widgetCtx = $derived.by(
		(): WidgetContext => ({
			// Never hand widgets a plan for a DIFFERENT day: while a day switch is in
			// flight the held plan is the PREVIOUS date's, and stale content rendered
			// as the new day reads as "same schedule". Null + planLoading instead.
			plan: plan && plan.date === dateStr ? plan : null,
			profile,
			date: dateStr,
			isToday,
			planLoading: view === 'loading',
			hour12: prefs.current.clock === '12h',
			assetVersion,
			measuredSleepMin: health.snapshot?.nights.find((n) => n.date === dateStr)?.asleepMin ?? null,
			measuredMovementMin:
				health.snapshot?.workoutHistory?.find((w) => w.date === dateStr)?.minutes ?? null,
			todos: {
				items: todosData.items,
				focusCount: todosData.focusCount,
				add: todosData.add,
				update: todosData.update,
				toggle: todosData.toggle,
				remove: todosData.remove,
				clearDone: () => void todosData.clearDone(),
				startFocus: (t) => {
					pomoTodo = t;
					pomoOpen = true;
				}
			},
			projects: {
				get list() {
					return projectsData.active;
				},
				get steps() {
					return projectsData.steps;
				}
			},
			// Replaced per-placement by the board; this is the shared default.
			config: {},
			resolveMedia: (id) => mediaLibrary.resolve(id),
			resolveTree: (id) => treeLibrary.resolve(id),
			resolveTreeState: (id) => treeState.resolve(id),
			updateTreeState: (id, patch) => treeState.update(id, patch),
			resolveTracker: (id) => trackerState.resolve(id),
			listTrackers: () => trackerState.list(),
			createTracker: (input) => trackerState.create(input),
			updateTracker: (id, patch) => trackerState.updateMeta(id, patch),
			deleteTracker: (id) => trackerState.remove(id),
			// The tracker widget's config edits the tracker's own goal, and a bound
			// tracker sends that goal to everyone in its comparison — so the editor,
			// which carries no comparison context, is handed the count to say beside
			// the field.
			//
			// Read INSIDE the call, never beside it: `comparisons.list()` starts the
			// lazy first fetch, so a plain `const` here would ask every Today load for
			// a list only the tracker editor reads. Behind `canCompare` a standalone
			// profile answers 0 without asking, which is a fact there and not a guess.
			countTrackerComparisons: (id) =>
				canCompare ? (boundTrackerCounts(comparisons.list(), auth.user?.id ?? '').get(id) ?? 0) : 0,
			logTracker: (id, date, delta) => trackerState.bump(id, date, delta),
			setTrackerCount: (id, date, value) => trackerState.setCount(id, date, value),
			setTrackerData: (id, data) => trackerState.setData(id, data),
			getTrackerSeries: (id, from, to) => trackerState.series(id, from, to),
			listTrackerSignals: () => api.listTrackerSignals(),
			listSignalRefs: (system) => trackerState.signalRefs(system),
			listTrackerGroups: () => trackerState.groups(),
			createTrackerGroup: (input) => trackerState.createGroup(input),
			updateTrackerGroup: (id, patch) => trackerState.updateGroup(id, patch),
			deleteTrackerGroup: (id) => trackerState.removeGroup(id),
			getBalanceHistory: (from, to) => api.getBalanceHistory(from, to),
			// Extra places only. The HOME reading rides in on the plan, so this fires
			// only for a place someone added, on the page they are looking at.
			weatherAt: (place, date) => api.weatherAt(place, date),
			// The same geocoding the settings location field uses, so the config's picker
			// and the profile's picker cannot disagree about what a place is.
			searchPlaces: async (q) => (await api.placesAutocomplete(q)).candidates,
			fetchAsset: (url) => runtime.assetBytes(url),
			// Presign/upload and cache coherence stay here; the picker surface lives with
			// the widget.
			library: {
				list: (kinds) => api.listLibraryItems(kinds),
				uploadMedia: async (file, onProgress) => {
					const created = await saveLibraryMediaItem(file, onProgress);
					mediaLibrary.prime(created);
					return created;
				},
				deleteItem: async (id) => {
					await api.deleteLibraryItem(id);
					mediaLibrary.invalidate(id);
					treeLibrary.invalidate(id);
				},
				openTreeStudio: (opts) => void openTreeStudio(opts)
			},
			rhythmNudge: prefs.current.rhythmNudge,
			getRhythms: () => api.getRhythms(),
			focusBlock: (uid) => focusBlockOnTimeline(uid),
			// A named step lands the timeline ON that step, which is the whole reason the
			// contract carries `stepId`.
			openProject: (ref) => {
				const step = ref.stepId ? `&s=${encodeURIComponent(ref.stepId)}` : '';
				const href = `${resolve('/projects')}?p=${encodeURIComponent(ref.projectId)}&tab=timeline${step}`;
				// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() is in `href`
				void goto(href);
			},
			requestPlanEvent: (prefill) => planAndFocus(prefill),
			planActivity: (prefill) => openAdd(undefined, prefill),
			dismissBlock: (uid) => {
				const b = plan?.blocks.find((x) => x.uid === uid);
				if (b) commitRemove(b);
			},
			// App-owned reads: the widgets package cannot reach the API client.
			getReminders: () => api.getReminders(),
			getReleases: (from, to) => api.getReleases(from, to),
			getFeedItems: (opts) => api.getFeedItems(opts),
			resolveJournal: (date) => {
				const e = journalState.resolve(date);
				if (e === undefined) return undefined;
				if (e === null) return null;
				return {
					preview: e.preview,
					hasMedia: /!\[[^\]]*\]\(/.test(e.content),
					updatedAt: e.updatedAt
				};
			},
			openJournal: (date) => openJournal(date),
			openFeedItem: (item) => (articleItem = item),
			// Skipped entirely when a hosted user isn't AI-entitled — the widget falls
			// back to its warm lines on a null (AI is a feature, never a gate).
			generateMotivation: (opts) =>
				subscription.aiEntitled ? api.generateMotivation(opts) : Promise.resolve(null),
			refreshPlan: (opts) => refreshQuiet(false, opts?.force ?? false),
			// The your-day widget owns the full timeline detail; the app keeps the engine
			// derivations, the schedule mutations and the modals, and hands over a ready
			// view-model. Same date guard as ctx.plan above.
			dayView: (() => {
				const dayPlan = plan && plan.date === dateStr ? plan : null;
				return {
					model: dayModel,
					relLabel,
					isToday,
					date: dateStr,
					blocks: dayPlan?.blocks ?? [],
					energyCurve: dayPlan?.energyCurve ?? [],
					wake: dayPlan?.wakeOverride ?? profile?.wake,
					sleep: profile?.sleep,
					sunrise: dayPlan?.weather?.sunrise,
					sunset: dayPlan?.weather?.sunset,
					weatherEvents: dayPlan?.weather?.events ?? [],
					melatonin: dayPlan ? melatonin : undefined,
					groggy: dayPlan ? groggy : [],
					recBedtime: dayPlan ? recBedtime : undefined,
					cutoffs: dayPlan?.cutoffs ?? [],
					recWake: dayPlan ? recWake : undefined,
					recWakeHint: dayPlan ? recWakeHint : undefined,
					hour12: prefs.current.clock === '12h',
					upNext:
						dayPlan && upNextBlock && upNextLabels
							? {
									uid: upNextBlock.uid,
									title: upNextBlock.title,
									startLabel: upNextLabels.startLabel,
									inLabel: upNextLabels.inLabel
								}
							: null,
					planDraftHref,
					wakeOverride: dayPlan?.wakeOverride,
					standingWake: profile?.wake,
					focusRequest: timelineFocus ?? undefined,
					// Empty when the plan carries none AND when the conflict pass never ran:
					// the widget marks nothing either way, and neither state may claim the
					// day is clean.
					conflicts: dayPlan ? openConflicts : [],
					resolveConflict: (conflictId?: string) => openConflictSheet(conflictId),
					offerFreeTime: () => (offerOpen = true),
					// Only in Simple, where this is journaling's ONLY door. On the board the
					// digest owns it, and two doors to one surface is clutter.
					...(simple ? { openJournal: (d: string) => openJournal(d) } : {}),
					addEvent: (startMin) => openAdd(startMin),
					editBlock: (block) => openDetails(block),
					moveBlock: commitMove,
					resizeBlock: commitResize,
					removeBlock: commitRemove,
					setWake: async (value) => {
						try {
							await setWakeForDay(dateStr, value);
							await refreshQuiet(false);
							toast.success(`Wake set to ${value} for this day.`);
						} catch (e) {
							toast.error("Couldn't set the wake time.");
							throw e;
						}
					},
					clearWake: async () => {
						try {
							await clearWakeForDay(dateStr);
							await refreshQuiet(false);
							toast.success('Back to your usual wake.');
						} catch (e) {
							toast.error("Couldn't clear it.");
							throw e;
						}
					}
				};
			})()
		})
	);

	// The home goes full-bleed on a wide dashboard (the shell shows its sidebar); a
	// viewport floor keeps it centered on small screens.
	const wideVp = new MediaQuery('(min-width: 768px)');
	const boardWide = $derived(
		!simple &&
			wideVp.current &&
			(dashboards.active.type === 'desktop' || dashboards.active.type === 'tablet')
	);

	const dayFmt = new DateFormatter('en', { weekday: 'long', month: 'short', day: 'numeric' });
	const relLabel = $derived.by(() => {
		const diff = selectedDate.compare(todayDate);
		if (diff === 0) return 'Today';
		if (selectedDate.compare(todayDate.add({ days: 1 })) === 0) return 'Tomorrow';
		if (selectedDate.compare(todayDate.subtract({ days: 1 })) === 0) return 'Yesterday';
		return dayFmt.formatToParts(selectedDate.toDate(tz)).find((p) => p.type === 'weekday')!.value;
	});
	const fullDate = $derived(dayFmt.format(selectedDate.toDate(tz)));
	// The date BESIDE the label, carrying the weekday only when `relLabel` is not
	// already carrying it — otherwise a day more than one away prints its weekday
	// twice, on two stacked lines, in a header whose whole job is three controls.
	const dayShortFmt = new DateFormatter('en', {
		weekday: 'short',
		month: 'short',
		day: 'numeric'
	});
	const dateOnlyFmt = new DateFormatter('en', { month: 'short', day: 'numeric' });
	const relIsWeekday = $derived(
		relLabel !== 'Today' && relLabel !== 'Tomorrow' && relLabel !== 'Yesterday'
	);
	const dateDetail = $derived(
		(relIsWeekday ? dateOnlyFmt : dayShortFmt).format(selectedDate.toDate(tz))
	);
	// Guards against out-of-order responses when the user navigates quickly: only
	// the most recent request may update the view.
	let reqId = 0;

	async function buildDay() {
		const mine = ++reqId;
		view = 'loading';
		// Fresh device data (throttled) so the curve reflects last night.
		void health.refresh();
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
		// Once a session, and only once both halves are here: the profile says how
		// long a finished to-do stays, and the plate is what that applies to. A day
		// switch rebuilds the PLAN, which is no reason to sweep the plate again.
		if (!platePruned) {
			platePruned = true;
			void plateLoad?.then(() => todosData.sweepDone(loaded.plate?.clearDoneAfter));
		}
		try {
			const result = await api.generateDayPlan(loaded, dateStr, {
				health: health.snapshotForPlanning(),
				// Today only: suggestions never (re)place before the current time.
				...(isToday ? { nowMin } : {})
			});
			if (mine !== reqId) return;
			plan = result;
			view = 'ready';
		} catch {
			if (mine === reqId) view = 'error';
		}
	}

	// In-place refresh after an edit: deterministic plan only, and NO loading
	// skeleton — the timeline just updates under the cursor.
	//
	// EVERY mutation goes through here, the event editor's save included. `buildDay`
	// is the MOUNT path: it blanks the board to a skeleton, re-fetches the profile,
	// re-runs health, and on any failure lands on the bare error screen with no
	// toast. It belongs to mount and date changes; an edit is neither.
	async function refreshQuiet(refine = false, force = false) {
		if (!profile) return buildDay();
		const mine = ++reqId;
		try {
			const result = await api.generateDayPlan(profile, dateStr, {
				refine,
				refresh: force,
				health: health.snapshotForPlanning(),
				// Today only: suggestions never (re)place before the current time.
				...(isToday ? { nowMin } : {})
			});
			if (mine !== reqId) return;
			plan = result;
			view = 'ready';
		} catch {
			if (mine === reqId) toast.error("Couldn't refresh the day.");
		}
	}

	// A cheap background judge decides whether the day would benefit from a full AI
	// re-tune — and only ASKS, never just does it.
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

	let editorOpen = $state(false);
	let editorBlock = $state<PlanBlock | null>(null);
	let editorStart = $state(540);
	// Seed for a fresh add (e.g. "Plan it" from a rhythm) — cleared on edit.
	let addPrefill = $state<{
		title?: string;
		kind?: TimeKind;
		activityType?: ActivityType;
		natures?: NatureTag[];
	} | null>(null);
	// Guard so the ?plan= deep-link (a rhythm "Plan it today") opens once.
	let planConsumed = false;

	const toMin = (hm?: string) => {
		const m = hm ? /^(\d{2}):(\d{2})$/.exec(hm) : null;
		return m ? Number(m[1]) * 60 + Number(m[2]) : null;
	};
	// Now (snapped) on today, mid-morning on other days — clamped inside the waking
	// window.
	function defaultAddMin(): number {
		const wake = toMin(profile?.wake) ?? 420;
		const sleep = toMin(profile?.sleep) ?? 1380;
		const base = isToday
			? Math.round((zonedNow(tz).hour * 60 + zonedNow(tz).minute) / 15) * 15
			: wake + 120;
		return Math.max(wake, Math.min(sleep - 45, base));
	}

	function openAdd(
		min?: number,
		prefill?: {
			title?: string;
			kind?: TimeKind;
			activityType?: ActivityType;
			natures?: NatureTag[];
		}
	) {
		editorBlock = null;
		addPrefill = prefill ?? null;
		editorStart = min ?? defaultAddMin();
		editorOpen = true;
	}
	function openEdit(block: PlanBlock) {
		editorBlock = block;
		addPrefill = null;
		editorOpen = true;
	}

	// A rhythm "Plan it today" deep-links here as /?plan=<label>&kind=&act= — open
	// the door prefilled, once, then strip the params so a refresh doesn't reopen it.
	$effect(() => {
		if (view !== 'ready' || !plan || planConsumed) return;
		const label = page.url.searchParams.get('plan');
		if (!label) return;
		planConsumed = true;
		openAdd(undefined, {
			title: label,
			kind: (page.url.searchParams.get('kind') ?? 'personal') as TimeKind,
			activityType: (page.url.searchParams.get('act') ?? 'leisure') as ActivityType
		});
		void goto(resolve('/'), { replaceState: true, keepFocus: true, noScroll: true });
	});
	// A project timeline's "See it on your day" deep-links here as
	// /?d=<date>&w=your-day&focus=<uid>. Once the day's plan is built this pulses and
	// scrolls to the block, then strips the one-shot params — keeping ?w=, so the
	// surface stays open and back-button friendly.
	let focusConsumed = false;
	$effect(() => {
		if (view !== 'ready' || !plan || focusConsumed) return;
		const f = page.url.searchParams.get('focus');
		if (!f) return;
		focusConsumed = true;
		if (plan.blocks.some((b) => b.uid === f)) {
			timelineFocus = { uid: f, n: (timelineFocus?.n ?? 0) + 1 };
		} else {
			// A too-full day trims — say so instead of landing nowhere.
			toast.info("That session isn't on this day right now.", {
				description: 'Your day has shifted since then. The timeline shows where things stand.'
			});
		}
		const u = new URL(page.url);
		u.searchParams.delete('focus');
		u.searchParams.delete('d');
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- same-page query-string nav, no route to resolve()
		void goto(`${u.pathname}${u.search}`, { replaceState: true, keepFocus: true, noScroll: true });
	});

	// Tap = read first: the dialog shows the full text the timeline clips, and Edit
	// is its explicit second step.
	let detailsOpen = $state(false);
	let detailsBlock = $state<PlanBlock | null>(null);
	function openDetails(block: PlanBlock) {
		detailsBlock = block;
		detailsOpen = true;
	}
	const hhmmOf = (min: number) => formatClock(min);

	/** Mark how a block went, or unmark it with null — the manual path, mistaken
	 *  taps included. Chat mirrors it. */
	async function commitOutcome(block: PlanBlock, outcome: 'success' | 'fail' | null) {
		try {
			await api.saveOverride({
				date: dateStr,
				uid: block.uid,
				op: 'modify',
				patch: { outcome }
			});
			await afterEdit(
				outcome === 'success'
					? `Marked "${block.title}" done`
					: outcome === 'fail'
						? `Marked "${block.title}" as didn't-happen`
						: `Unmarked "${block.title}"`
			);
		} catch {
			toast.error("Couldn't record that.");
		}
	}

	// A project session block is the ideal timeline's hand on the day, so editing one
	// talks BACK to the project (docs/PROJECTS.md): a resize writes the step's per-day
	// minute pin, a move writes a position-only override, a removal pins the day to 0.
	// Duration truth lives in the pin ALONE — never duplicated into an override — so
	// the two surfaces cannot drift.
	const isProjectUid = (uid: string) => uid.startsWith('project-');
	function projectRefOf(uid: string) {
		return projectRefOfUid(
			uid,
			projectsData.items.map((li) => li.project.id)
		);
	}
	/** Loads the projects list on demand: a block can be edited before the
	 *  fire-and-forget onMount load lands. */
	async function projectRefFor(uid: string) {
		let ref = projectRefOf(uid);
		if (!ref && isProjectUid(uid)) {
			await projectsData.load().catch(() => undefined);
			ref = projectRefOf(uid);
		}
		return ref;
	}
	/** Reads the current pins FRESH, so concurrent edits on other days survive.
	 *  Returns the previous value for undo. */
	async function pinProjectDay(
		ref: { projectId: string; stepId: string },
		date: string,
		minutes: number | null
	): Promise<{ prev: number | null }> {
		const detail = await api.getProject(ref.projectId);
		const step = detail.steps.find((s) => s.id === ref.stepId);
		if (!step) throw new Error('No such step');
		const next: Record<string, number> = { ...(step.dayBudgets ?? {}) };
		const prev = next[date] ?? null;
		if (minutes == null) delete next[date];
		else next[date] = Math.max(0, Math.min(1440, Math.round(minutes)));
		await api.updateProjectStep(ref.projectId, ref.stepId, {
			dayBudgets: Object.keys(next).length ? next : null
		});
		void projectsData.load();
		return { prev };
	}

	async function commitMove(block: PlanBlock, start: number) {
		try {
			if (isProjectUid(block.uid)) {
				// Position AND the on-screen minutes travel together (WYSIWYG): the
				// rendered duration may have been slot-trimmed, and a bare move must not
				// let it spring back to the fill's figure. A pin still outranks them.
				await api.saveOverride({
					date: dateStr,
					uid: block.uid,
					op: 'modify',
					patch: { startLocal: hhmm(start), durationMin: fieldsOf(block).durationMin }
				});
			} else {
				await moveBlock(dateStr, block, start);
			}
			await afterEdit(`Moved "${block.title}" to ${hhmmOf(start)}`);
		} catch {
			toast.error("Couldn't move that event.");
		}
	}
	async function commitResize(block: PlanBlock, start: number, durationMin: number) {
		try {
			if (isProjectUid(block.uid)) {
				const ref = await projectRefFor(block.uid);
				if (ref) {
					// The new duration becomes the step's pin for this date; if the position
					// write then fails, the pin rolls back too.
					const { prev } = await pinProjectDay(ref, dateStr, durationMin);
					try {
						await api.saveOverride({
							date: dateStr,
							uid: block.uid,
							op: 'modify',
							patch: { startLocal: hhmm(start) }
						});
					} catch (e) {
						await pinProjectDay(ref, dateStr, prev).catch(() => undefined);
						throw e;
					}
				} else {
					// No step (projects list unavailable): the override alone still renders
					// exactly what was dragged.
					await api.saveOverride({
						date: dateStr,
						uid: block.uid,
						op: 'modify',
						patch: { startLocal: hhmm(start), durationMin }
					});
				}
			} else {
				await resizeBlock(dateStr, block, start, durationMin);
			}
			await afterEdit(`Resized "${block.title}" to ${durationMin} min at ${hhmmOf(start)}`);
		} catch {
			toast.error("Couldn't resize that event.");
		}
	}

	// One-offs restore by re-saving their add override; recurring blocks restore by
	// deleting the exclude override the removal created.
	async function commitRemove(block: PlanBlock) {
		const date = dateStr;
		const fields = fieldsOf(block);
		// For a project session "not this day" is a message to the timeline too. The
		// exclude is written FIRST, so a failed pin never strands a hidden rest day;
		// then the date pins to 0. Undo restores the pin AND the exact position the
		// user saw, re-written from the rendered block rather than guessed.
		if (isProjectUid(block.uid)) {
			const projectRef = await projectRefFor(block.uid);
			try {
				await api.saveOverride({ date, uid: block.uid, op: 'exclude' });
				let prevPin: number | null = null;
				if (projectRef) {
					prevPin = await pinProjectDay(projectRef, date, 0)
						.then((r) => r.prev)
						.catch(() => null); // the exclude already hides the day
				}
				await refreshQuiet(false);
				assessInBackground(`Removed "${block.title}" from the day`);
				toast.success(`Removed "${block.title}" from this day`, {
					action: {
						label: 'Undo',
						onClick: () => {
							void (async () => {
								try {
									await api.deleteOverride(date, block.uid);
									await api.saveOverride({
										date,
										uid: block.uid,
										op: 'modify',
										patch: { startLocal: fields.start, durationMin: fields.durationMin }
									});
									if (projectRef) await pinProjectDay(projectRef, date, prevPin);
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
			return;
		}
		// Engine suggestions are dismissed via an exclude override, so undo = delete
		// that override, same as recurring.
		const wasRecurring = block.recurring || ENGINE_SUGGESTED.test(block.uid);
		try {
			await removeThisDay(date, block);
			// Drop the block in place instead of re-expanding: removal is not a retune,
			// so nothing else on the timeline may move.
			if (plan) plan = { ...plan, blocks: plan.blocks.filter((b) => b.uid !== block.uid) };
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

	// `plan.conflicts` is structured and deliberately UN-repaired: two things the
	// engine refused to shuffle because at least one isn't Pendi's to move. ABSENT
	// means the pass didn't run — never "all clear" — so absent and empty both render
	// nothing, and neither is a clean bill of health (see GeneratedDayPlan.conflicts).
	let conflictSheetOpen = $state(false);
	let conflictFocusId = $state<string | undefined>(undefined);
	// Answers taken in THIS session. The decision is persisted and the generator
	// filters on it, but the plan being held was built before the answer existed, so
	// without this the card lingers until the refetch lands.
	let answeredConflicts = $state<string[]>([]);
	const openConflicts = $derived.by<PlanConflict[]>(() => {
		const dayPlan = plan && plan.date === dateStr ? plan : null;
		if (!dayPlan?.conflicts?.length) return [];
		const uids = new Set(dayPlan.blocks.map((b) => b.uid));
		return dayPlan.conflicts.filter(
			(c) =>
				!answeredConflicts.includes(c.id) &&
				// A clash whose blocks have left the day has nothing to point at.
				c.blockUids.filter((u) => uids.has(u)).length >= 2
		);
	});
	/**
	 * The header's one line, in the shape of what's actually waiting.
	 *
	 * Counts EVERY kind, deliberately. The timeline marks double-bookings only, so
	 * this is the one place a duplicate can be raised from — drop a kind here and it
	 * becomes unreachable.
	 */
	const conflictSummary = $derived.by(() => {
		const list = openConflicts;
		if (!list.length) return '';
		if (list.length === 1) {
			const only = list[0];
			return only.kind === 'suspected_duplicate'
				? 'One event looks like it arrived twice.'
				: `Two things share your ${formatClockRange(only.overlapStartMin % 1440, only.overlapEndMin % 1440)}.`;
		}
		return list.every((c) => c.kind === 'suspected_duplicate')
			? `${list.length} events look like they arrived twice.`
			: `${list.length} things on this day want a second look.`;
	});
	function openConflictSheet(id?: string) {
		conflictFocusId = id;
		conflictSheetOpen = true;
	}
	// Close rather than leave an empty surface open. The sheet stays open across the
	// other answers, so working through three in a row isn't three reopenings.
	$effect(() => {
		if (!openConflicts.length) conflictSheetOpen = false;
	});

	/** Permanent by design — a statement about the PAIR, not about this date — so it
	 *  comes with Undo. */
	async function commitConflictDecision(
		conflict: PlanConflict,
		resolution: PlanConflictResolution
	) {
		const key = conflict.id;
		try {
			await api.savePlanConflictDecision({ key, resolution });
			answeredConflicts = [...answeredConflicts, key];
			await refreshQuiet(false);
			toast.success(
				resolution === 'merged'
					? 'Good to know. Pendi will treat those as one event.'
					: resolution === 'distinct'
						? 'Got it, two different things.'
						: "Keeping both. Pendi won't bring that one up again.",
				{
					action: {
						label: 'Undo',
						onClick: () => {
							void (async () => {
								try {
									await api.removePlanConflictDecision(key);
									answeredConflicts = answeredConflicts.filter((k) => k !== key);
									await refreshQuiet(false);
								} catch {
									toast.error("Couldn't undo that.");
								}
							})();
						}
					}
				}
			);
		} catch {
			toast.error("Couldn't save that just now.");
		}
	}

	/**
	 * Take a block off THIS day without touching what it came from.
	 *
	 * An imported event needs its own path: it exists only as an IN-MEMORY `add` the
	 * server never stored, so the ordinary removal's `deleteOverride` deletes nothing
	 * and the event returns on the next expand. An `exclude` is the one signal
	 * `externalEventOverrides` reads. The meeting itself stays where its calendar put
	 * it — Pendi is not editing someone else's row.
	 */
	async function hideForToday(block: PlanBlock) {
		if (!isExternalEventUid(block.uid)) return commitRemove(block);
		const date = dateStr;
		try {
			await api.saveOverride({ date, uid: block.uid, op: 'exclude' });
			await refreshQuiet(false);
			toast.success(`Hidden from this day. It's still in your calendar.`, {
				action: {
					label: 'Undo',
					onClick: () => {
						void (async () => {
							try {
								await api.deleteOverride(date, block.uid);
								await refreshQuiet(false);
							} catch {
								toast.error("Couldn't undo that.");
							}
						})();
					}
				}
			});
		} catch {
			toast.error("Couldn't hide that one.");
		}
	}

	function goToDay(date: CalendarDate) {
		selectedDate = date;
		void buildDay();
		// Keep the journal surface on the same day, so the nav and the journal stay in
		// lockstep.
		if (activeJournalDate) openJournal(date.toString());
	}
	const prevDay = () => goToDay(selectedDate.subtract({ days: 1 }));
	const nextDay = () => goToDay(selectedDate.add({ days: 1 }));
	const goToday = () => goToDay(todayDate);

	onMount(async () => {
		// How other surfaces land here already focused on a day.
		const d = page.url.searchParams.get('d');
		if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
			try {
				selectedDate = parseDate(d);
			} catch {
				/* malformed date param: stay on today */
			}
		}
		plateLoad = todosData.load();
		void projectsData.load();
		await auth.restore();
		// Logged out → the product demo IS the front door. On-device has no account but
		// is still "in", so it falls through to load the local profile.
		if (!isLoggedInOrLocal()) {
			void goto(resolve('/welcome'), { replaceState: true });
			return;
		}
		if (!started) {
			started = true;
			await buildDay();
		}
		// Back from the Tree Studio: finish the save and plant it where the studio was
		// launched from, else an empty Tree widget, else a new one. A tree grown FOR the
		// phone (origin 'app') is only UPLOADED here — its widget belongs on the phone's
		// board, so the item id goes back by deep link instead.
		void consumePendingTree().then(async (saved) => {
			if (!saved) {
				// Another page can win the exactly-once take and route here to offer the
				// return trip.
				const offered = takeTreeReturnOffer();
				if (offered) {
					treeReturn = offered;
					return;
				}
				// Native: a deep-linked tree may be stashed, or — if the user returned
				// without tapping the link — a grow may be pending whose tree we can find.
				if ((await consumeStashedTreePlacement()) || (await consumePendingGrowFallback()))
					toast.success('Your new tree is planted on your dashboard.');
				return;
			}
			if (saved.origin === 'app') {
				treeReturn = saved.item.id;
				// Best-effort: on prod Android the App Link opens the app directly,
				// elsewhere the card below is the reliable path.
				location.href = treeReturnHref(saved.item.id);
				return;
			}
			await placeSavedTree(saved.item.id, { sourceWidgetUid: takeTreeStudioSourceWidget() });
			toast.success('Your new tree is planted on your dashboard.');
		});
	});

	// The widgets package stays transport-agnostic, so the API client is injected
	// here. Idempotent; a session-less mode stays localStorage-only.
	//
	// adopt() BEFORE configureSync: the board cache is per-identity, so a new signup
	// or an account switch on this browser must start from its OWN boards, never the
	// previous identity's.
	$effect(() => {
		const u = auth.user;
		if (u) {
			dashboards.adopt(`user:${u.id}`);
			dashboards.configureSync({
				load: async () => (await api.getDashboards()) as DashboardState | null,
				save: (s) => api.saveDashboards(s)
			});
		} else if (runtime.mode() === 'on-device') {
			dashboards.adopt('local');
		}
	});

	// This page can already be mounted with a loaded plan when auth.isLoggedIn
	// flips, so the transition is what stops the day's events lingering.
	let wasLoggedIn = false;
	$effect(() => {
		if (auth.isLoggedIn) {
			wasLoggedIn = true;
		} else if (wasLoggedIn) {
			// Never reached in on-device mode, which has no session to drop.
			wasLoggedIn = false;
			plan = null;
			profile = null;
			started = false;
			view = 'auth';
			void goto(resolve('/login'), { replaceState: true });
		}
	});

	// The chat bumps this after a mutating tool runs. No skeleton and no AI call —
	// the chat already made the decisions.
	let handledPlanVersion = planSignal.version;
	$effect(() => {
		const v = planSignal.version;
		if (v !== handledPlanVersion) {
			handledPlanVersion = v;
			if (started) void refreshQuiet(false);
		}
	});

	// Fresh device-health data landed, so re-predict quietly: the curve and any nap
	// suggestion should reflect reality on their own.
	let handledHealthRevision = health.revision;
	$effect(() => {
		const v = health.revision;
		if (v !== handledHealthRevision) {
			handledHealthRevision = v;
			if (started && isToday) void refreshQuiet(false);
		}
	});

	// Re-evaluated every minute, so the recommendation keeps sliding ahead of "now"
	// if the user stays up, and gives up past sunrise.
	let minuteTick = $state(0);
	$effect(() => {
		const t = setInterval(() => (minuteTick += 1), 60_000);
		return () => clearInterval(t);
	});
	const fmtHM = (m: number) =>
		`${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
	const toMinOf = (hm?: string) => {
		const m = hm ? /^(\d{2}):(\d{2})$/.exec(hm) : null;
		return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
	};
	const guidance = $derived.by(() => {
		void minuteTick;
		if (!profile) return null;
		try {
			// The windows are universal chronobiology; the device snapshot only
			// calibrates them, so profile times alone still work.
			return sleepGuidance(
				health.snapshot ?? undefined,
				profile,
				Date.now(),
				plan?.weather?.sunrise,
				{ nextWakeMin: toMinOf(plan?.nextWakeOverride) }
			);
		} catch {
			return null;
		}
	});
	// Future days project the recovery path — each shows ITS night's bedtime walking
	// back toward the target — so paging forward shows the pattern converging rather
	// than one frozen suggestion.
	const dayDiff = $derived(selectedDate.compare(todayDate));
	const projection = $derived.by(() => {
		if (dayDiff <= 0 || !profile) return null;
		try {
			return projectedSleepCycle(health.snapshot ?? undefined, profile, dayDiff);
		} catch {
			return null;
		}
	});
	// One full CYCLE as a pair: the date's bedtime AND the wake that follows. The
	// calendar date is just the viewport, so a night worker's 06:00 bedtime and 14:00
	// wake pair the same way. A reviewable projection, not a promise.
	const recBedtime = $derived.by(() => {
		// Never hidden: past the give-up point the engine rolls the pair forward.
		if (isToday) return guidance ? fmtHM(guidance.bedtimeMin) : undefined;
		return projection ? fmtHM(projection.bedtimeMin) : undefined;
	});
	const recWake = $derived.by(() => {
		// An explicit wake IS the wake, and the wake prop already marks it.
		if (plan?.wakeOverride) return undefined;
		if (!recBedtime) return undefined;
		if (isToday) return guidance ? fmtHM(guidance.wakeMin) : undefined;
		return projection ? fmtHM(projection.wakeMin) : undefined;
	});
	const recWakeHint = $derived(recWake);
	const melatonin = $derived.by(() => {
		if (isToday) {
			return guidance
				? { start: fmtHM(guidance.melatonin.startMin), end: fmtHM(guidance.melatonin.endMin) }
				: undefined;
		}
		return projection
			? {
					start: fmtHM(projection.melatonin.startMin),
					end: fmtHM(projection.melatonin.endMin)
				}
			: undefined;
	});
	// Device-calibrated today; anchored to the projected wake on future days.
	const groggy = $derived.by(() => {
		if (!profile) return [];
		// An explicit wake for the viewed day anchors its grogginess window.
		const ov = toMinOf(plan?.wakeOverride);
		if (ov != null) {
			return [{ start: fmtHM(ov), end: fmtHM((ov + 45) % 1440) }];
		}
		if (dayDiff > 0 && projection) {
			return [
				{
					start: fmtHM(projection.wakeMin),
					end: fmtHM((projection.wakeMin + 45) % 1440)
				}
			];
		}
		try {
			return groggyWindows(profile, health.snapshot ?? undefined, dateStr).map((w) => ({
				start: fmtHM(w.startMin),
				end: fmtHM(w.endMin)
			}));
		} catch {
			return [];
		}
	});
</script>

<!-- Two measured width decisions. The top padding is phone-first: nothing above
     the stepper needs separating from, since the app chrome already ends there
     and the header carries its own bottom margin.
     Simple needs its OWN max width because the timeline splits into two columns
     from `lg` (hero + a 240px rail + a 24px gap) — under the board's clamp the
     rail took a third of the day. The board never hits this: a desktop dashboard
     sets `boardWide`, which drops the clamp entirely. Phones are unaffected, the
     split not applying below `lg`. -->
<main
	class={boardWide
		? 'max-w-none px-6 pt-2 pb-28 sm:pt-10'
		: simple
			? 'mx-auto max-w-2xl px-5 pt-2 pb-28 sm:pt-10 lg:max-w-5xl'
			: 'mx-auto max-w-2xl px-5 pt-2 pb-28 sm:pt-10'}
>
	{#if view === 'auth'}
		<div class="flex min-h-[60vh] items-center justify-center">
			<Loader />
		</div>
	{:else}
		<header class="mb-3 space-y-2 sm:mb-6 sm:space-y-3" style="view-transition-name: day-header">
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

				<!-- ONLY the date lives between the chevrons. Anything conditional here
				     grows the ROW when it appears, and `items-center` then slides both
				     chevrons down to re-centre against it — a control that moves when you
				     press it is the one thing a stepper must not do. -->
				<div class="flex min-w-0 items-center">
					<Popover.Root bind:open={calOpen}>
						<!-- ONE line, not two stacked, so the row is the height of the chevrons
					     beside it — they stay 36px, being the tap targets (rule 7). -->
						<Popover.Trigger
							class="flex min-w-0 items-baseline gap-1.5 rounded-lg px-2.5 py-1 text-center transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
							aria-label="Jump to a date, currently {relLabel}, {fullDate}"
							title="Jump to a date"
						>
							<span class="font-display text-base font-semibold tracking-tight">{relLabel}</span>
							<span class="truncate text-xs text-muted-foreground">{dateDetail}</span>
						</Popover.Trigger>
						<Popover.Content class="w-auto p-0" align="center">
							<Calendar
								type="single"
								value={selectedDate}
								onValueChange={(v: DateValue | undefined) => {
									if (v) {
										calOpen = false;
										goToDay(v as CalendarDate);
									}
								}}
								captionLayout="dropdown"
								weekStartsOn={1}
								fixedWeeks
							/>
							<div class="border-t p-2">
								<Button
									variant="ghost"
									size="sm"
									class="w-full"
									disabled={isToday}
									onclick={() => {
										calOpen = false;
										goToday();
									}}
								>
									Go to today
								</Button>
							</div>
						</Popover.Content>
					</Popover.Root>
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

			<!-- Its own line, so that appearing cannot move the chevrons. -->
			{#if !isToday}
				<div class="flex justify-center">
					<Button
						variant="outline"
						size="sm"
						onclick={goToday}
						class="h-7 rounded-full px-3 text-xs font-normal text-muted-foreground"
					>
						Back to today
					</Button>
				</div>
			{/if}

			{#if view === 'ready' && (openConflicts.length || plan?.conflictNotes?.length)}
				<div class="space-y-2">
					{#if openConflicts.length}
						<!-- A double-booking is information, not a failure: neutral tint, no red,
					     no count-down. The notes below are about repairs the engine already
					     made; this points at the ones that were never its to make. -->
						<Notice variant="neutral" icon={Layers} class="p-2.5">
							{#snippet actions()}
								<Button size="sm" variant="outline" onclick={() => openConflictSheet()}>
									Take a look
								</Button>
							{/snippet}
							<p class="leading-snug">{conflictSummary}</p>
						</Notice>
					{/if}
					{#if plan?.conflictNotes?.length}
						<div class="space-y-0.5">
							{#each plan.conflictNotes as note (note)}
								<p class="text-xs text-muted-foreground/80 italic">{note}</p>
							{/each}
						</div>
					{/if}
				</div>
			{/if}
		</header>

		{#if view === 'ready' || view === 'loading'}
			<!-- The shell and board render immediately once signed in; only the plan-fed
			     widgets wait, on their own loaders, never the whole page. -->
			{#if ActiveDetail}
				<!-- Over a HIDDEN board, so the swap is a clean page View Transition. -->
				{@const Detail = ActiveDetail}
				<Detail ctx={widgetCtx} onClose={closeWidgetDetail} />
			{:else if activeJournalDate}
				<JournalCompose
					date={activeJournalDate}
					onClose={closeJournal}
					onNavigate={(d) => goToDay(parseDate(d))}
				/>
			{/if}
			<!-- The board is NEVER unmounted while a detail is open, only hidden — so
			     gridstack and the widgets (the tree's WebGL canvas included) stay alive.
			     Re-mounting on close stutters the back transition; un-hiding is instant. -->
			<div class={ActiveDetail || activeJournalDate ? 'hidden' : 'contents'}>
				{#if simple}
					<!-- Handed no `onClose`, because there is no board behind it to go back
				     to. Everything else rides on `ctx.dayView`. -->
					<YourDayTimeline ctx={widgetCtx} />
				{:else}
					<WidgetBoard ctx={widgetCtx} onOpenWidget={openWidgetDetail} />
				{/if}
				<PursuitNudge />
			</div>
			<!-- Mounted across board↔detail, so a detail's own actions can still open
			     them. -->
			<FeedArticleSheet bind:item={articleItem} />
			<EventDetails
				bind:open={detailsOpen}
				block={detailsBlock}
				onEdit={openEdit}
				onRemove={commitRemove}
				onOutcome={commitOutcome}
			/>
			<EventEditor
				bind:open={editorOpen}
				date={dateStr}
				block={editorBlock}
				defaultStartMin={editorStart}
				prefill={addPrefill}
				sleep={profile?.sleep}
				wake={profile?.wake}
				dayBlocks={plan?.blocks ?? []}
				onRemove={commitRemove}
				onsaved={() => refreshQuiet(false)}
				onEdited={async (block, fields) => {
					// A project block's edited MINUTES flow back to the step's
					// per-day pin, so the gantt tells the same story. A title or
					// time-of-day edit alone never freezes the date's minutes.
					if (!isProjectUid(block.uid)) return;
					if (fields.durationMin === fieldsOf(block).durationMin) return;
					const ref = await projectRefFor(block.uid);
					if (ref) await pinProjectDay(ref, dateStr, fields.durationMin);
				}}
			/>
			<ConflictResolutionSheet
				bind:open={conflictSheetOpen}
				conflicts={openConflicts}
				blocks={plan?.date === dateStr ? (plan?.blocks ?? []) : []}
				focusId={conflictFocusId}
				onDecide={commitConflictDecision}
				onMove={commitMove}
				onHide={hideForToday}
				onOpenBlock={openDetails}
			/>
			<OfferAvailabilityDialog bind:open={offerOpen} date={dateStr} />
			<Pomodoro
				bind:open={pomoOpen}
				todoId={pomoTodo?.id}
				title={pomoTodo?.title}
				onrecorded={() => todosData.load()}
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

<!-- A real ANCHOR does the deep link: custom-scheme navigation needs a user
     gesture on mobile browsers, so the automatic attempt above is best-effort. -->
{#if treeReturn}
	<!-- Clears the floating nav pill as well, else the two z-50 fixed surfaces paint
	     over each other on mobile web. -->
	<div
		class="fixed inset-x-0 z-50 flex justify-center px-4"
		style="bottom: calc(1rem + max(var(--sysnav-inset-bottom, 0px), var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))))"
	>
		<div
			class="bg-card flex w-full max-w-md items-center gap-3 rounded-xl border p-4 shadow-lg"
			role="status"
		>
			<div class="min-w-0 flex-1">
				<p class="text-sm font-medium">Your tree is saved.</p>
				<p class="text-muted-foreground text-xs">Head back to Pendi to see it planted.</p>
			</div>
			<Button href={treeReturnHref(treeReturn)}>Return to Pendi</Button>
			<button
				type="button"
				class="text-muted-foreground hover:text-foreground -m-1 shrink-0 rounded p-1"
				aria-label="Dismiss"
				onclick={() => (treeReturn = null)}
			>
				<X class="size-4" />
			</button>
		</div>
	</div>
{/if}

<style>
	/* View transition pseudo-elements live on the document ROOT, so these must be
	   global. Durations per DESIGN.md §Motion. */
	:global(::view-transition-old(root)),
	:global(::view-transition-new(root)) {
		animation-duration: 180ms;
	}
	/* The JS already skips the transition under reduced motion; belt-and-braces. */
	@media (prefers-reduced-motion: reduce) {
		:global(::view-transition-group(*)),
		:global(::view-transition-old(*)),
		:global(::view-transition-new(*)) {
			animation: none !important;
		}
	}
</style>
