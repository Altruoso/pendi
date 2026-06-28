<script lang="ts">
	import type {
		ActivityType,
		GeneratedDayPlan,
		OnboardingProfile,
		PlanBlock,
		TimeKind,
		Todo
	} from '@pendi/types';
	import {
		cycleDonutModel,
		groggyWindows,
		projectedSleepCycle,
		sleepGuidance
	} from '@pendi/engine';
	import { onMount, tick } from 'svelte';
	import {
		getLocalTimeZone,
		today,
		now as zonedNow,
		DateFormatter,
		type CalendarDate,
		type DateValue
	} from '@internationalized/date';
	import { ChevronLeft, ChevronRight, Plus, Clock, Sparkles } from '@lucide/svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import DayTimeline from '@pendi/ui/day-timeline';
	import CycleDonut from '@pendi/ui/cycle-donut';
	import NeedsBars from '@pendi/ui/needs-bars';
	import WakeOverrideControl from '$lib/components/wake-override-control.svelte';
	import { Button } from '@pendi/ui/button';
	import { Calendar } from '@pendi/ui/calendar';
	import * as Popover from '@pendi/ui/popover';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { auth } from '$lib/auth.svelte.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { health } from '$lib/health.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import { formatClock } from '$lib/time-format.js';
	import EventEditor from '$lib/components/event-editor.svelte';
	import EventDetails from '$lib/components/event-details.svelte';
	import OfferAvailabilityDialog from '$lib/components/circles/offer-availability-dialog.svelte';
	import PursuitNudge from '$lib/components/pursuit-nudge.svelte';
	import MakeRoom from '$lib/components/make-room.svelte';
	import DonutDetail from '$lib/components/donut-detail.svelte';
	import Pomodoro from '$lib/components/pomodoro.svelte';
	import { WidgetBoard, dashboards } from '@pendi/widgets';
	import type { WidgetContext, DashboardState } from '@pendi/widgets';
	import { mediaLibrary } from '$lib/media-library.svelte.js';
	import MediaWidgetPicker from '$lib/components/widgets/media-widget-picker.svelte';
	import { treeLibrary } from '$lib/tree-library.svelte.js';
	import { consumePendingTree } from '$lib/tree-studio.js';
	import TreeWidgetPicker from '$lib/components/widgets/tree-widget-picker.svelte';
	import { todosData } from '$lib/todos-data.svelte.js';
	import { hydration } from '$lib/hydration.svelte.js';
	import { MediaQuery } from 'svelte/reactivity';
	import {
		moveBlock,
		resizeBlock,
		removeThisDay,
		addOneTime,
		hhmm,
		fieldsOf,
		ENGINE_SUGGESTED
	} from '$lib/events.js';
	import { planSignal } from '$lib/plan-signal.svelte.js';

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
	const dateStr = $derived(selectedDate.toString());
	let offerOpen = $state(false);
	// The date picker popover behind the centered day label.
	let calOpen = $state(false);
	// Overview-first home: the full day timeline opens from its "Your day" cell.
	let dayOpen = $state(false);
	const isToday = $derived(selectedDate.compare(todayDate) === 0);
	// A live "what's happening" read for the Your-day preview — recomputed each
	// minute (minuteTick) so now/next stays honest without a plan refresh. Instant
	// comparison, so it's timezone-safe. Today only; null on past/future days.
	const clockOf = (iso: string) => formatClock(iso.slice(11, 16));
	// Blocks carry wall-clock-on-the-day times (the app reads `iso.slice(11,16)`,
	// not the instant — see EventDetails/DayTimeline), so compare minutes-of-day
	// against the current wall clock, NOT Date.now() instants.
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

	// Open/close the day with a View Transition — the "Your day" cell morphs into
	// the full timeline (shared `day-canvas` name) and back. Falls back to an
	// instant swap without the API, or when the user prefers reduced motion.
	function withTransition(apply: () => void) {
		const doc = document as Document & {
			startViewTransition?: (cb: () => Promise<void> | void) => unknown;
		};
		const reduce =
			typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (!doc.startViewTransition || reduce) {
			apply();
			return;
		}
		doc.startViewTransition(async () => {
			apply();
			await tick();
		});
	}
	const openDay = () => withTransition(() => (dayOpen = true));
	const closeDay = () =>
		withTransition(() => {
			dayOpen = false;
			focusUid = null;
		});

	// The Wellbeing donut: a doorway that morphs into its detail view, and the
	// recommendation → timeline-focus flow it drives.
	let donutOpen = $state(false);
	let focusUid = $state<string | null>(null);
	const openDonut = () => withTransition(() => (donutOpen = true));
	const closeDonut = () => withTransition(() => (donutOpen = false));
	// From a recommendation: close the donut, open the timeline, focus the block —
	// one transition (both view-transition names live on the document root).
	function focusBlockOnTimeline(uid: string) {
		withTransition(() => {
			donutOpen = false;
			dayOpen = true;
			focusUid = uid;
		});
	}
	// Reach rows aren't placed yet: drop a reversible one-time block at a sensible
	// time, rebuild so it exists in the plan, then transition in focused on it.
	async function planAndFocus(prefill: {
		title: string;
		kind: TimeKind;
		activityType: ActivityType;
	}) {
		try {
			const uid = await addOneTime(dateStr, {
				title: prefill.title,
				kind: prefill.kind,
				activityType: prefill.activityType,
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
	// The single-cycle donut model for the viewed day — the home widget, the
	// detail, and the day-open companion all read from it.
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

	// The focus-timer dialog the to-dos widget reaches for via ctx (the widgets
	// package stays pure — the app owns the Pomodoro + its api recording).
	let pomoOpen = $state(false);
	let pomoTodo = $state<Todo | null>(null);

	// What the widget board threads into every widget (none refetch the plan).
	// app-core owns the singletons, so it builds the app-specific slices (clock
	// preference, measured health, the to-do plate + its actions) here.
	const widgetCtx = $derived.by(
		(): WidgetContext => ({
			plan,
			profile,
			date: dateStr,
			isToday,
			planLoading: view === 'loading',
			hour12: prefs.current.clock === '12h',
			measuredSleepMin: health.snapshot?.nights.find((n) => n.date === dateStr)?.asleepMin ?? null,
			measuredMovementMin:
				health.snapshot?.workoutHistory?.find((w) => w.date === dateStr)?.minutes ?? null,
			todos: {
				items: todosData.items,
				focusCount: todosData.focusCount,
				add: todosData.add,
				toggle: todosData.toggle,
				remove: todosData.remove,
				startFocus: (t) => {
					pomoTodo = t;
					pomoOpen = true;
				}
			},
			// `config` is replaced per-placement by the board; this is just the
			// shared default. `resolveMedia` lets the Showcase widget turn its
			// stored item id into a cacheable url (the package can't reach `api`).
			config: {},
			resolveMedia: (id) => mediaLibrary.resolve(id),
			resolveTree: (id) => treeLibrary.resolve(id),
			fetchAsset: (url) => runtime.assetBytes(url),
			hydration: {
				history: hydration.history,
				todayMl: hydration.todayMl,
				goalMl: hydration.goalMl,
				cupMl: hydration.cupMl,
				add: (ml) => hydration.add(ml)
			}
		})
	);
	// Load the water-intake trend ending on the viewed day (the Tree widget plots
	// it; the same store backs logging from the tree and the Reflect tab).
	$effect(() => {
		void hydration.load(dateStr);
	});
	// A widget's doorway maps to the page's morph for that surface.
	function onOpenWidget(type: string) {
		if (type === 'your-day') openDay();
		else if (type === 'wellbeing') openDonut();
	}

	// The Showcase widget's configurator: the edit-mode gear (or an empty cell's
	// CTA) opens the media picker for that placement; the pick is stored on the
	// widget's per-placement config (durable + synced via the dashboards store).
	let mediaPickerOpen = $state(false);
	let mediaConfigUid = $state<string | null>(null);
	let mediaConfigInitial = $state<Record<string, unknown>>({});
	// The Tree widget's configurator: pick a saved tree or open the studio to grow
	// a new one. The pick is stored on the placement's config (resets the stage).
	let treePickerOpen = $state(false);
	let treeConfigUid = $state<string | null>(null);
	let treeConfigInitial = $state<Record<string, unknown>>({});
	function onConfigureWidget(uid: string, type: string) {
		if (type === 'tree') {
			treeConfigUid = uid;
			treeConfigInitial = dashboards.active.widgets.find((w) => w.uid === uid)?.config ?? {};
			treePickerOpen = true;
			return;
		}
		if (type !== 'media') return;
		mediaConfigUid = uid;
		// Pre-fill the picker from this placement's current config (re-edit case).
		mediaConfigInitial = dashboards.active.widgets.find((w) => w.uid === uid)?.config ?? {};
		mediaPickerOpen = true;
	}

	// The home goes full-bleed on a wide dashboard (the shell shows its sidebar);
	// a viewport floor keeps it centered on small screens.
	const wideVp = new MediaQuery('(min-width: 768px)');
	const boardWide = $derived(
		wideVp.current && (dashboards.active.type === 'desktop' || dashboards.active.type === 'tablet')
	);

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
		try {
			const result = await api.generateDayPlan(loaded, dateStr, {
				health: health.snapshotForPlanning()
			});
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
			const result = await api.generateDayPlan(profile, dateStr, {
				refine,
				health: health.snapshotForPlanning()
			});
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
	// Seed for a fresh add (e.g. "Plan it" from a rhythm) — cleared on edit.
	let addPrefill = $state<{ title?: string; kind?: TimeKind; activityType?: ActivityType } | null>(
		null
	);
	// Guard so the ?plan= deep-link (a rhythm "Plan it today") opens once.
	let planConsumed = false;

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

	function openAdd(
		min?: number,
		prefill?: { title?: string; kind?: TimeKind; activityType?: ActivityType }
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

	// A rhythm "Plan it today" from the Goals tab deep-links here as
	// /?plan=<label>&kind=&act= — open the Add-Event door prefilled, once, then
	// strip the params so a refresh doesn't reopen it.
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
	// Tap = read first: the details dialog shows the full text the timeline
	// clips; Edit is its explicit second step.
	let detailsOpen = $state(false);
	let detailsBlock = $state<PlanBlock | null>(null);
	function openDetails(block: PlanBlock) {
		detailsBlock = block;
		detailsOpen = true;
	}
	const hhmmOf = (min: number) => formatClock(min);

	/** Mark how a block actually went — or unmark it (null): the manual
	 *  path, mistaken taps included. Chat mirrors it. */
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
		// Engine suggestions (nap/release) are dismissed via an exclude
		// override, so undo = delete that override — same as recurring.
		const wasRecurring = block.recurring || ENGINE_SUGGESTED.test(block.uid);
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
		void todosData.load();
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		if (!started) {
			started = true;
			await buildDay();
		}
		// If the user just came back from the Tree Studio, finish the save and plant
		// it on the dashboard so they see it: fill an empty Tree widget if one is
		// waiting (the usual "configure → grow new" path), else drop in a new one.
		void consumePendingTree().then(async (saved) => {
			if (!saved) return;
			if (auth.isLoggedIn) await dashboards.ready; // let the server board load first
			const isTreeCfg = (w: { config?: unknown }) =>
				(w.config as { treeItemId?: string } | undefined)?.treeItemId;
			// Idempotent: if this exact tree is already placed, don't add another.
			if (dashboards.active.widgets.some((w) => w.type === 'tree' && isTreeCfg(w) === saved.id))
				return;
			const empty = dashboards.active.widgets.find((w) => w.type === 'tree' && !isTreeCfg(w));
			if (empty) dashboards.setConfig(empty.uid, { treeItemId: saved.id, waters: 0 });
			else dashboards.add('tree', 'tile', { treeItemId: saved.id, waters: 0 });
			toast.success('Your new tree is planted on your dashboard.');
		});
	});

	// When signed in, sync the board to the server (the widgets package stays
	// transport-agnostic — we inject the API client here). Idempotent; local/BYOK/
	// on-device (no session) stay localStorage-only. The store casts the wire
	// shape back to its own (size: WidgetSize) — it owns + validated what it saved.
	$effect(() => {
		if (!auth.isLoggedIn) return;
		dashboards.configureSync({
			load: async () => (await api.getDashboards()) as DashboardState | null,
			save: (s) => api.saveDashboards(s)
		});
	});

	// Logging out flips auth.isLoggedIn, but this page already mounted with a
	// loaded plan — react to the transition so the day's events don't linger in
	// the logged-out state (only the nav was clearing before).
	let wasLoggedIn = false;
	$effect(() => {
		if (auth.isLoggedIn) {
			wasLoggedIn = true;
		} else if (wasLoggedIn) {
			wasLoggedIn = false;
			view = 'guest';
			plan = null;
			profile = null;
			started = false;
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

	// Fresh device-health data landed (a workout/nap was just logged, or the
	// first read finished after the plan rendered) — quietly re-predict the
	// day so the curve and any nap suggestion reflect reality on their own.
	let handledHealthRevision = health.revision;
	$effect(() => {
		const v = health.revision;
		if (v !== handledHealthRevision) {
			handledHealthRevision = v;
			if (started && isToday) void refreshQuiet(false);
		}
	});

	// ── Sleep guidance: live bedtime/melatonin markers from the observed
	// rhythm — re-evaluated every minute so the recommendation keeps sliding
	// ahead of "now" if the user stays up (and gives up past sunrise).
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
			// Falls back to profile times without device data — the windows are
			// universal chronobiology; the snapshot just calibrates them. An
			// explicit wake set for tomorrow back-plans tonight's bedtime.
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
	// Future days project the recovery path: each viewed day shows ITS night's
	// bedtime (walking ≤30 min back toward the target), the morning wake from
	// the previous projected night, and that night's melatonin window — so
	// paging forward shows the pattern converging, not one frozen suggestion.
	const dayDiff = $derived(selectedDate.compare(todayDate));
	const projection = $derived.by(() => {
		if (dayDiff <= 0 || !profile) return null;
		try {
			return projectedSleepCycle(health.snapshot ?? undefined, profile, dayDiff);
		} catch {
			return null;
		}
	});
	// Each viewed date shows one full CYCLE as a pair: its bedtime AND the
	// wake that follows (today: 23:32 → 07:32 both marked here; tomorrow:
	// its readjusted pair). The calendar date is just the viewport — a night
	// worker's 06:00 bedtime and 14:00 wake pair the same way. Future pairs
	// re-sync the moment new sleep data arrives — a reviewable projection,
	// not a promise.
	const recBedtime = $derived.by(() => {
		// Never hidden: past the give-up point the engine rolls the pair
		// forward to the coming cycle instead of going silent.
		if (isToday) return guidance ? fmtHM(guidance.bedtimeMin) : undefined;
		return projection ? fmtHM(projection.bedtimeMin) : undefined;
	});
	const recWake = $derived.by(() => {
		// An explicit wake set for the viewed day IS the wake — the set
		// marker (via the wake prop) shows it; no duplicate suggestion.
		if (plan?.wakeOverride) return undefined;
		if (!recBedtime) return undefined;
		if (isToday) return guidance ? fmtHM(guidance.wakeMin) : undefined;
		return projection ? fmtHM(projection.wakeMin) : undefined;
	});
	// The same pairing inlined on the bedtime marker, so the link is explicit
	// even when the two markers sit far apart on the axis.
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
	// Grogginess windows: device-calibrated today; anchored to the day-cycle's
	// projected wake on future days; engine default otherwise.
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

<main class={boardWide ? 'max-w-none px-6 py-10 pb-28' : 'mx-auto max-w-2xl px-5 py-10 pb-28'}>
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
		<footer
			class="mt-8 flex flex-col items-center gap-2 border-t pt-6 text-center text-xs text-muted-foreground"
		>
			<p>
				Pendi is an
				<a
					class="font-medium underline underline-offset-4 hover:text-foreground"
					href="https://altruoso.com"
					target="_blank"
					rel="noreferrer">Altruoso</a
				> product.
			</p>
			<nav class="flex items-center gap-4">
				<a class="underline underline-offset-4 hover:text-foreground" href={resolve('/privacy')}>
					Privacy
				</a>
				<a class="underline underline-offset-4 hover:text-foreground" href={resolve('/terms')}>
					Terms
				</a>
			</nav>
		</footer>
	{:else if view === 'auth'}
		<div class="flex min-h-[60vh] items-center justify-center">
			<div class="size-8 animate-pulse rounded-full bg-muted"></div>
		</div>
	{:else}
		<header class="mb-7 space-y-4" style="view-transition-name: day-header">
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

				<!-- Tap the day to jump to any date; the chevrons still step day by day. -->
				<Popover.Root bind:open={calOpen}>
					<Popover.Trigger
						class="flex min-w-0 flex-col items-center rounded-lg px-3 py-1 text-center transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
						aria-label="Jump to a date"
						title="Jump to a date"
					>
						<span class="font-display text-base font-semibold tracking-tight">{relLabel}</span>
						<span class="text-xs text-muted-foreground">{fullDate}</span>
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
				{@const total = Math.max(
					1,
					bal.sleepMin + bal.obligatedMin + bal.personalMin + bal.freeMin
				)}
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

		{#if view === 'ready' || view === 'loading'}
			<!-- The shell + board render immediately once signed in — only the
			     plan-fed widgets wait (their own loaders), never the whole page. The
			     plan-dependent surfaces below are guarded until the plan arrives. -->
			{#if dayOpen && plan}
				<!-- The cycle settles in above the day; the controls gather to the
				     left, and the empty space carries how the hours track + what's next. -->
				<div class="mb-4 flex flex-col gap-4 sm:flex-row sm:items-start">
					<div class="flex shrink-0 flex-col items-stretch gap-3">
						<Button variant="ghost" size="sm" class="justify-start gap-1.5" onclick={closeDay}>
							<ChevronLeft class="size-4" /> Overview
						</Button>
						{#if dayModel}
							<CycleDonut
								segments={dayModel.segments}
								ideal={dayModel.ideal}
								lenses={dayModel.lenses}
								centerTitle={relLabel}
								centerSub=""
								ariaLabel="How this day's 24 hours are shaped against your targets (the dashed inner ring)"
								class="mx-auto size-32"
							/>
						{/if}
						<div class="flex w-full flex-col gap-2">
							<Button
								size="sm"
								variant="outline"
								class="justify-start gap-1.5"
								onclick={() => (offerOpen = true)}
							>
								<Clock class="size-4" /> Offer free time
							</Button>
							<!-- AI is the optional fast path; "Add event" is the manual door. -->
							<Button
								size="sm"
								variant="outline"
								class="justify-start gap-1.5"
								href="/chat/pendi?draft={encodeURIComponent(
									`Suggest how to best spend my free time ${isToday ? 'today' : `on ${dateStr}`} — look at my open gaps and what I've been wanting to make time for.`
								)}"
							>
								<Sparkles class="size-4" /> Ask Pendi to plan
							</Button>
							<Button
								size="sm"
								variant="outline"
								class="justify-start gap-1.5"
								onclick={() => openAdd()}
							>
								<Plus class="size-4" /> Add event
							</Button>
						</div>
					</div>
					<div class="min-w-0 flex-1 space-y-3">
						{#if dayModel}
							<div class="rounded-xl border p-3">
								<NeedsBars rows={dayModel.needRows} />
							</div>
						{/if}
						{#if upNextBlock}
							<button
								type="button"
								class="flex w-full items-center gap-2 rounded-xl border p-3 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
								onclick={() => focusBlockOnTimeline(upNextBlock!.uid)}
							>
								<span class="min-w-0 flex-1">
									<span
										class="block text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
										>Up next</span
									>
									<span class="block truncate text-sm font-medium">{upNextBlock.title}</span>
									<span class="block text-xs text-muted-foreground"
										>{clockOf(upNextBlock.start)}</span
									>
								</span>
								<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
							</button>
						{/if}
					</div>
				</div>
				<div class="mb-2 flex justify-end">
					<WakeOverrideControl
						date={dateStr}
						wakeOverride={plan.wakeOverride}
						standingWake={profile?.wake}
						onChanged={() => refreshQuiet(false)}
					/>
				</div>
				<div style="view-transition-name: day-canvas">
					<DayTimeline
						blocks={plan.blocks}
						energyCurve={plan.energyCurve}
						date={dateStr}
						wake={plan.wakeOverride ?? profile?.wake}
						sleep={profile?.sleep}
						sunrise={plan.weather?.sunrise}
						sunset={plan.weather?.sunset}
						weatherEvents={plan.weather?.events ?? []}
						{melatonin}
						{groggy}
						{recBedtime}
						{recWake}
						{recWakeHint}
						hour12={prefs.current.clock === '12h'}
						now
						onEdit={openDetails}
						onMove={commitMove}
						onResize={commitResize}
						onAdd={openAdd}
						onRemove={commitRemove}
						focusedUid={focusUid ?? undefined}
					/>
				</div>
			{:else if donutOpen && profile && plan}
				<DonutDetail
					{plan}
					{profile}
					date={dateStr}
					centerTitle={relLabel}
					onFocusBlock={focusBlockOnTimeline}
					onPlanAndFocus={planAndFocus}
					onClose={closeDonut}
				/>
			{:else}
				{#if profile && plan}
					<MakeRoom
						{plan}
						{profile}
						date={dateStr}
						onPlan={(p) => openAdd(undefined, p)}
						onDismissBlock={(uid) => {
							const b = plan?.blocks.find((x) => x.uid === uid);
							if (b) commitRemove(b);
						}}
					/>
				{/if}
				<WidgetBoard ctx={widgetCtx} {onOpenWidget} onConfigure={onConfigureWidget} />
				<MediaWidgetPicker
					bind:open={mediaPickerOpen}
					initial={mediaConfigInitial}
					onsave={(cfg) => {
						if (mediaConfigUid) dashboards.setConfig(mediaConfigUid, { ...cfg });
					}}
				/>
				<TreeWidgetPicker
					bind:open={treePickerOpen}
					initial={treeConfigInitial}
					onsave={(cfg) => {
						if (treeConfigUid) dashboards.setConfig(treeConfigUid, { ...cfg });
					}}
				/>
				<PursuitNudge />
			{/if}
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
				onsaved={buildDay}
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

<style>
	/* The "Your day" cell morphs into the full timeline (and back) via a shared
	   `day-canvas` transition name. View-transition pseudo-elements live on the
	   document root, so they must be global. Durations per DESIGN.md §Motion
	   (150–250ms, ease-out). */
	:global(::view-transition-group(day-canvas)),
	:global(::view-transition-group(wellbeing-donut)) {
		animation-duration: 240ms;
		animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
	}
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
