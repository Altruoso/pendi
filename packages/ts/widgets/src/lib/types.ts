import type {
	WidgetProps as SdkWidgetProps,
	WidgetType as SdkWidgetType,
	WidgetDetailProps as SdkWidgetDetailProps
} from '@pendi/widget-sdk';
import type {
	ActivityType,
	NatureTag,
	BalanceDay,
	CreateTrackerRequest,
	EnergyPoint,
	FeedItem,
	GeneratedDayPlan,
	LibraryItem,
	LibraryItemKind,
	MediaRelease,
	OnboardingProfile,
	PlanBlock,
	PlanConflict,
	Project,
	ProjectStep,
	Reminder,
	Rhythm,
	TaskAppeal,
	TimeKind,
	Todo,
	Tracker,
	TrackerData,
	TrackerGroup,
	TrackerSignalDef,
	TrackerSystem,
	CreateTrackerGroupRequest,
	UpdateTrackerGroupRequest,
	TreeSpec,
	UpdateTrackerRequest,
	WeatherEvent,
	WeatherSummary,
	GeoLocation,
	PlaceCandidate,
	DayCutoff
} from '@pendi/types';
import type { CycleDonutModel } from '@pendi/engine';
import type { TrackerConfig } from './tree-tracker.js';

// The neutral board/sizing contract lives in @pendi/widget-sdk. Re-export the
// pieces catalog code refers to so imports stay single-sourced here.
export type { WidgetSize, PlacedWidget, BoardLayout } from '@pendi/widget-sdk';

/**
 * A library media item resolved to something a widget can render. The app
 * resolves a widget's stored item id via {@link WidgetContext.resolveMedia} (the
 * package never reaches the API client itself). `url` is a stable, long-lived,
 * cacheable presigned GET, so a heavy video isn't re-fetched on every render.
 */
export interface ResolvedMedia {
	/** Directly assignable to `<img src>` / `<video src>`. */
	url: string;
	mimeType: string;
	/** True → render in `<video>`; otherwise an `<img>` (GIF/APNG/animated-WebP
	 *  animate natively there, alpha included). */
	isVideo: boolean;
	width?: number;
	height?: number;
}

/** Slide-to-slide transition for the Showcase slideshow. CSS-driven (Svelte
 *  transitions) so it runs off the main thread; respects prefers-reduced-motion. */
export type MediaTransition = 'none' | 'fade' | 'slide' | 'zoom' | 'blur';
/** Whether a multi-item Showcase advances in order or shuffles. */
export type MediaOrder = 'sequential' | 'random';

/** The Showcase widget's per-placement config (stored on `PlacedWidget.config`).
 *  Back-compat: a lone `libraryItemId` (the original single-media shape) is read
 *  as a one-item slideshow when `libraryItemIds` is absent. */
export interface MediaWidgetConfig {
	/** Legacy single-item id (still honored when `libraryItemIds` is empty). */
	libraryItemId?: string;
	/** Ordered slideshow of library media ids (1 = static, N = slideshow). */
	libraryItemIds?: string[];
	order?: MediaOrder;
	transition?: MediaTransition;
	/** Per-slide dwell time in ms before advancing. */
	intervalMs?: number;
	fit?: 'cover' | 'contain';
}

/** Transition kinds in display order (the picker's segmented control). */
export const MEDIA_TRANSITIONS: MediaTransition[] = ['none', 'fade', 'slide', 'zoom', 'blur'];

/** The Motivator widget's per-placement config. The default shown line is always
 *  the day's personal intro (then Pendi's own warm lines); `webQuotes` opts the
 *  tile into ALSO drawing from a free public quote API as a tap-through extra. Off
 *  by default — Pendi's own voice + your day's guidance, not generic web lines. */
export interface MotivatorWidgetConfig {
	webQuotes?: boolean;
}

/**
 * One place on the Weather widget's list.
 *
 * KEYED BY `source`, never by a field per kind: "where does this page's reading
 * come from" is the axis, and a fourth answer (a trip's destination, say) has to
 * be a new value rather than a new column beside `home` and `device`. Only the
 * `custom` arm carries a location, because the other two are POINTERS — home is
 * whatever the profile says today, and device is wherever the device says it is
 * now. Storing a copy of either would freeze a moved city or a stale fix into a
 * placement's config, where nothing would ever correct it.
 */
export type WeatherPlaceRef =
	/** The profile's location. Always present, always first, never removable. */
	| { source: 'home' }
	/** Wherever the device says it is. Opt-in, resolved at paint time. */
	| { source: 'device' }
	/** A place the person picked. `label` alone is legal — the server geocodes
	 *  it, exactly as it does for a label-only profile. */
	| { source: 'custom'; location: GeoLocation };

/**
 * The Weather widget's per-placement config: the places this tile pages through,
 * in the order it pages through them.
 *
 * Absent means the list the tile has always shown — the profile's location and
 * nothing else — so an existing placement reads exactly as it did before the
 * list existed.
 */
export interface WeatherWidgetConfig {
	places?: WeatherPlaceRef[];
}

/** How many places one tile may hold. Each is a network read per day viewed, and
 *  a tile you swipe six times has stopped being a tile. */
export const MAX_WEATHER_PLACES = 5;

/**
 * A library `tree` resolved to what the widget needs to render baked geometry.
 * `url` is the cacheable baked-geometry blob (the widget fetches + decodes it via
 * @pendi/florasynth); `treeSpec` drives foliage/light; `previewUrl` is a thumbnail
 * for the first paint while the blob streams in.
 */
export interface ResolvedTree {
	url: string;
	previewUrl?: string;
	treeSpec: TreeSpec;
	name?: string;
}

/**
 * A tree's mutable state — its growth, environment, and daily counter — stored ON
 * the `tree` library item (the DB entity), NOT on a dashboard placement. So every
 * placement of the same tree, on any dashboard or device, shares one growth /
 * settings / tally. Read via {@link WidgetContext.resolveTreeState}, written via
 * {@link WidgetContext.updateTreeState}.
 */
export interface TreeWidgetState {
	/** Tap-to-water progress: number of waterings. Age = start + waters × perTap. */
	waters?: number;
	/** Growth years added per tap (overrides the saved tree's growthPerTapYears). */
	waterPerTap?: number;
	/** Editable environment (overrides the tree's defaults). */
	sky?: string; // SkyPreset id
	ground?: string; // GroundPreset id
	/** User-downloaded Poly Haven assets (equirect HDRI url; ground PBR base url). */
	skyHdrUrl?: string;
	groundTexUrl?: string;
	/** What this tree counts each day (label/unit/goal/symbol/colours) — watering
	 *  the tree adds 1. Absent → the default "Water you drank" tracker. */
	tracker?: Partial<TrackerConfig>;
	/** The daily counts: ISO date → count. Bounded to recent days. */
	tally?: Record<string, number>;
}

/**
 * The tree widget's per-placement config — now just a pointer at the tree entity.
 * The growth / settings / tally moved to the shared {@link TreeWidgetState}; the
 * legacy fields below stay optional only so a one-time migration can seed the shared
 * state from a placement that still carries them.
 */
export interface TreeWidgetConfig {
	/** Library item id of the saved tree to render. */
	treeItemId?: string;
	/** @deprecated moved to TreeWidgetState (kept for one-time migration reads). */
	waters?: number;
	/** @deprecated moved to TreeWidgetState. */
	sky?: string;
	/** @deprecated moved to TreeWidgetState. */
	ground?: string;
	/** @deprecated moved to TreeWidgetState. */
	waterPerTap?: number;
	/** @deprecated moved to TreeWidgetState. */
	skyHdrUrl?: string;
	/** @deprecated moved to TreeWidgetState. */
	groundTexUrl?: string;
	/** @deprecated moved to TreeWidgetState. */
	tracker?: Partial<TrackerConfig>;
	/** @deprecated moved to TreeWidgetState. */
	tally?: Record<string, number>;
}

/**
 * Pendi's widget CONTEXT — the concrete `Ctx` the catalog specializes the SDK's
 * generic {@link SdkWidgetProps}/{@link SdkWidgetType} with. It carries the live
 * domain data the board owns (none refetch the plan) PLUS the capability methods
 * the app injects (data resolvers, asset fetch). A widget reads/acts only through
 * this — never by reaching into app internals.
 */
export interface WidgetContext {
	plan: GeneratedDayPlan | null;
	profile: OnboardingProfile | null;
	date: string;
	isToday: boolean;
	/** True while the day plan is being generated — plan-consuming widgets show
	 *  their own loader (the page shell renders immediately, no full-page skeleton). */
	planLoading: boolean;
	/** The user's clock preference — widgets format wall-clock times against it
	 *  (the package can't reach app-core's prefs singleton, so it's threaded in). */
	hour12: boolean;
	/** Measured sleep/movement for the viewed day, from the health snapshot the
	 *  app owns (null when unavailable) — reality wins over the planned allotment. */
	measuredSleepMin: number | null;
	measuredMovementMin: number | null;
	/** The to-do plate + focus sessions, owned by the app (api/optimistic writes)
	 *  and threaded in so the widget stays a pure list with no client of its own. */
	todos: {
		items: Todo[];
		focusCount: number;
		/** Add a to-do; `opts` carries the same deadline / reminder time / priority
		 *  the to-dos page sets (a reminder is created server-side when `remindAt`),
		 *  plus the estimate, the notes and the activation scaffold (first step /
		 *  if-then / subtasks).
		 *
		 *  Nothing here is nullable, and that is not an oversight: `null` means
		 *  "take this off", and a to-do that does not exist yet has nothing to take
		 *  anything off of. The clears live on {@link update}. */
		add: (
			title: string,
			opts?: {
				deadline?: string;
				remindAt?: string;
				priority?: number;
				notBefore?: string;
				notes?: string;
				estimatedMin?: number;
				emailReminder?: boolean;
				firstStep?: string;
				ifThen?: string;
				subtasks?: { id?: string; title: string; done: boolean }[];
				appeal?: TaskAppeal;
			}
		) => void;
		/**
		 * Patch an existing to-do (title / deadline / reminder time / priority /
		 * notBefore / notes / estimate / first step / if-then / subtasks).
		 *
		 * **Absent leaves it, `null` REMOVES it, a value replaces it** — the write
		 * is a MERGE the whole way down, so an optional-only field is a field
		 * somebody can set and never take back off. That is the shape
		 * {@link UpdateTodoRequest} settled on, and this port is the narrow part of
		 * the pipe between the editor and it: a field spelled `string` here can be
		 * cleared through chat and not through the form, which is the same gate in
		 * the other direction.
		 *
		 * `priority` is pointedly NOT nullable — an absent priority already IS the
		 * default (P2), so there is no removed state to reach.
		 */
		update: (
			todo: Todo,
			patch: {
				deadline?: string | null;
				/** `null` = the user cleared the time, which drops the linked
				 *  reminder; absent means unchanged. */
				remindAt?: string | null;
				priority?: number;
				notBefore?: string | null;
				notes?: string | null;
				estimatedMin?: number | null;
				title?: string;
				firstStep?: string | null;
				ifThen?: string | null;
				subtasks?: { id?: string; title: string; done: boolean }[];
				/** `null` = the person deselected the chip. It toggles OFF on screen,
				 *  so an absent key here is the control saying one thing and the row
				 *  storing another. */
				appeal?: TaskAppeal | null;
			}
		) => void;
		toggle: (todo: Todo, done: boolean) => void;
		remove: (todo: Todo) => void;
		startFocus: (todo: Todo | null) => void;
	};
	/** Active projects + their steps, threaded in by the app so the keyless
	 *  fulfillment recommender can surface an at-risk project's session
	 *  (docs/PROJECTS.md). Optional: modes without projects omit it. */
	projects?: {
		list: Project[];
		steps: Record<string, ProjectStep[]>;
	};
	/**
	 * The static-asset cache epoch, when an admin has ever bumped one.
	 *
	 * A widget that builds a URL for a MUTABLE static asset — one served from a
	 * stable path whose bytes can change under it, like the FloraSynth textures —
	 * appends this so the browser treats a new epoch as a new resource. Those
	 * files are served `max-age=604800` with no revalidation, so without it a
	 * changed texture is invisible to anyone holding the old copy for a week, and
	 * no redeploy or CDN purge reaches them.
	 *
	 * Undefined means never bumped; a widget then emits the bare URL rather than
	 * `?v=undefined`.
	 *
	 * Never concatenate by hand, and pick the helper by what the call site actually
	 * HOLDS: `stampAsset(url, version)` when it already has a FINISHED file url —
	 * one nothing more will be appended to — and `assetFileUrl(dir, file, version)`
	 * when it has a directory and a file name. The rule behind both is that the
	 * stamp goes on LAST, so anything glued on after it lands in the query instead
	 * of the path. Stamping a directory and appending the file name later is that
	 * mistake at its most expensive: `?` ends the path, the name is swallowed by the
	 * query, and the request goes out for the bare directory, which production
	 * answers 403. Not hypothetical — it is what the tree widget shipped, and since
	 * the epoch only ever climbs there is no un-bump.
	 */
	assetVersion?: number;
	/** Per-placement opaque config (the board threads each placement's `config`
	 *  slice in here; widget types read their own keys). */
	config: Record<string, unknown>;
	/** The uid of the placement this ctx was threaded into (set by the board;
	 *  absent outside a board, e.g. a widget's detail page). Lets a flow that
	 *  leaves and re-enters the app (the Tree Studio) find its way back to the
	 *  exact widget it started from. */
	placementUid?: string;
	/** Resolve a library media item id to a renderable, cacheable descriptor —
	 *  app-owned (the package can't reach the API client). Returns `undefined`
	 *  while resolving (show a loader), `null` when missing/deleted (invite a
	 *  re-pick), or a {@link ResolvedMedia}. Reactive: re-runs when it lands. */
	resolveMedia?: (id: string) => ResolvedMedia | null | undefined;
	// ── Weather for somewhere that isn't home ────────────────────────────────
	/**
	 * The reading for a place the Weather tile holds beyond the profile's own.
	 *
	 * The plan already carries the home reading and the widget reads it straight
	 * off `ctx.plan.weather` — this is only for the extra places, which have no
	 * plan to ride in on. App-owned like every other resolver here, because the
	 * package cannot reach the API client.
	 *
	 * A PROMISE, not the loader contract used above: the other resolvers read a
	 * store the app already keeps warm, while this is a fetch per place per date
	 * with nothing behind it. `null` is a real answer — a date outside the
	 * upstream's range has no reading — and so is a rejection, which the caller
	 * shows as unavailable rather than as a broken tile.
	 */
	weatherAt?: (
		place: { label?: string; lat?: number; lon?: number },
		date: string
	) => Promise<WeatherSummary | null>;
	/**
	 * Type-ahead place suggestions for the Weather config's picker — the same
	 * geocoding the settings location field uses, threaded in for the same reason.
	 *
	 * Optional, and its absence is a supported state rather than a broken one: the
	 * config falls back to accepting what was typed, which is a place the server
	 * geocodes on the way to a reading. A picker is an accelerator here, never the
	 * gate on adding a place.
	 */
	searchPlaces?: (query: string) => Promise<PlaceCandidate[]>;
	/**
	 * Where the device is, for the Weather tile's "Current location" page.
	 *
	 * App-owned because the answer comes from a different place on each platform —
	 * the browser's geolocation on web, the native bridge in the shells — and a
	 * widget must not have to know which. ONE SHOT, on demand: there is no watch
	 * and nothing ambient, so a fix is only ever taken because the page asking for
	 * it is on screen.
	 *
	 * `null` is the whole failure surface: denied, unavailable, timed out, or a
	 * platform that cannot answer. Absent (the capability itself) means this build
	 * cannot locate at all, and the affordance is hidden rather than offered and
	 * broken — check it before rendering anything that leads here.
	 */
	currentPosition?: (opts?: {
		force?: boolean;
	}) => Promise<{ lat: number; lon: number; at: number } | null>;
	/** Resolve a library `tree` id to its baked-geometry blob + recipe — app-owned,
	 *  same loader contract as {@link resolveMedia} (undefined → loading, null →
	 *  missing, else a {@link ResolvedTree}). */
	resolveTree?: (id: string) => ResolvedTree | null | undefined;
	/** Read a tree's shared mutable state (growth + settings + daily tally), keyed by
	 *  its library item id — app-owned, stored ON the tree entity so every placement
	 *  shares it. Same loader contract as {@link resolveTree} (undefined → loading). */
	resolveTreeState?: (id: string) => TreeWidgetState | null | undefined;
	/** Merge a patch into a tree's shared state (optimistic + debounced server write),
	 *  app-owned. The widget calls this on water / settings change instead of writing
	 *  to its placement config, so all placements stay in sync. */
	updateTreeState?: (id: string, patch: Partial<TreeWidgetState>) => void;
	// ── Trackers: a shared named metric + dated series (the heatmap widget) ──
	/** Resolve a tracker (meta + whole series) by id. App-owned, stored ON the
	 *  tracker entity so every placement shares one live series. Loader contract:
	 *  `undefined` → loading, `null` → missing, else the tracker. */
	resolveTracker?: (id: string) => Tracker | null | undefined;
	/** The user's trackers (for the widget's picker). `undefined` while loading. */
	listTrackers?: () => Tracker[] | undefined;
	/** Create a tracker and return it (so a placement can point its config at the
	 *  new id). Null on failure. */
	createTracker?: (input: CreateTrackerRequest) => Promise<Tracker | null>;
	/** Patch tracker meta (name/unit/color/target/source…). Immediate, not debounced. */
	updateTracker?: (id: string, patch: UpdateTrackerRequest) => Promise<void>;
	/**
	 * How many of the viewer's comparisons this tracker's numbers already reach —
	 * the answer to "is editing this tracker's goal also editing what a group
	 * sees". 0 when it reaches none.
	 *
	 * Binding a tracker to a comparison shares its daily numbers, its unit and its
	 * GOAL with everyone in that comparison — never its name. Consent for that is
	 * gathered once, where the binding happens, so the editor does not ask again;
	 * it states the same fact beside the goal field, at the moment somebody
	 * changes the number. The editor is otherwise a surface with no comparison
	 * anywhere in it, which is exactly why the reminder has to be brought TO it.
	 *
	 * A COUNT, deliberately — never the comparisons themselves. This package draws
	 * trackers and must not learn what a comparison is; a number is the whole of
	 * what the line needs, and it keeps the shape of one from leaking in here.
	 *
	 * **Absent means "say nothing", never "not shared".** Optional precisely so a
	 * host that cannot answer — the gallery harness, or any surface with no
	 * comparison store to read — may leave it off, and a false reassurance is worse
	 * here than silence: the line renders only on a POSITIVE count, so no surface
	 * can ever claim a tracker is private on a port nobody wired. A host answering 0
	 * and a host answering nothing therefore look identical on screen, which is the
	 * intended reading and the reason the return type is a plain number rather than
	 * a loader's `number | undefined` — the distinction would decide nothing.
	 */
	countTrackerComparisons?: (id: string) => number;
	/** Delete a tracker (and its series). */
	deleteTracker?: (id: string) => Promise<void>;
	/** Add `delta` (default +1) to a day's value (default today). Optimistic +
	 *  debounced; every placement of the tracker updates live. 0 deletes the day. */
	logTracker?: (id: string, date?: string, delta?: number) => void;
	/** Set a day's EXACT value — the retroactive/future editor. `<= 0` deletes it. */
	setTrackerCount?: (id: string, date: string, value: number) => void;
	/** Replace the whole series blob (bulk edit / import). */
	setTrackerData?: (id: string, data: TrackerData) => void;
	/** The DERIVED per-day series for an ambient-signal (`derived`) tracker over
	 *  [from,to]. Reactive + cached (loader contract: `undefined` while loading,
	 *  else the counts) — the host computes it from the tracker's signal spec,
	 *  nothing stored. Safe inside a `$derived`. */
	getTrackerSeries?: (id: string, from: string, to: string) => Record<string, number> | undefined;
	/** The offered ambient-signal catalog (for the config picker); the host filters
	 *  out server-only signals in on-device mode. */
	listTrackerSignals?: () => Promise<TrackerSignalDef[]>;
	/** Selectable refs for a signal system's picker (which show / person / rhythm). */
	listSignalRefs?: (system: TrackerSystem) => Promise<Array<{ id: string; label: string }>>;
	/** The user's reusable tracker groups ("Family", "Anime"). Reactive; `undefined`
	 *  while loading. */
	listTrackerGroups?: () => TrackerGroup[] | undefined;
	createTrackerGroup?: (input: CreateTrackerGroupRequest) => Promise<TrackerGroup | null>;
	updateTrackerGroup?: (id: string, patch: UpdateTrackerGroupRequest) => Promise<void>;
	deleteTrackerGroup?: (id: string) => Promise<void>;
	/** Per-day plan/adherence history — the "activity" tracker source. Read-only
	 *  (derived from the day plan), range-capped. App-owned (wraps the API). */
	getBalanceHistory?: (from: string, to: string) => Promise<BalanceDay[]>;
	/** Fetch a (possibly cross-origin) asset's raw bytes — app-owned so the native
	 *  shell can route it through a CORS-bypassing transport (the WebView's own
	 *  `fetch` can't read a presigned object-store blob). The Tree widget uses it
	 *  for its baked-geometry blob; falls back to `fetch` when not provided. */
	fetchAsset?: (url: string) => Promise<ArrayBuffer>;
	/** Library asset operations — the app's "server methodology" for owning media
	 *  the user uploads/picks. Exposed so a widget can host its OWN config/edit UI
	 *  (the Showcase + Tree pickers) without ever reaching the API client. Absent
	 *  in local-only modes; the widget's picker then shows a teach panel. */
	library?: WidgetLibrary;
	/** Whether the user opted into rhythm nudges — the Wellbeing detail folds
	 *  rhythm suggestions into its "ways to reach the ideal" list when true. */
	rhythmNudge?: boolean;
	/** Load the user's rhythms (app-owned). The Wellbeing detail calls it only when
	 *  {@link rhythmNudge} is set; absent → no rhythm rows. */
	getRhythms?: () => Promise<Rhythm[]>;
	/** Open the day timeline focused on a placed block (app-owned cross-surface nav
	 *  — the Wellbeing detail's "Show on timeline"). */
	focusBlock?: (uid: string) => void;
	/** Open a project (optionally landing on one step) — app-owned cross-surface
	 *  nav, the same shape as {@link focusBlock}. The project widget and the
	 *  fulfillment rows use it so a step can lead back to the thing it serves
	 *  instead of dead-ending in a sentence; absent, they fall back to the
	 *  timeline (or simply don't offer the link). */
	openProject?: (ref: { projectId: string; stepId?: string }) => void;
	/** Ask the app to place a reversible one-time block and reveal it focused (the
	 *  Wellbeing detail's "Plan & show"). The app owns the schedule mutation. */
	requestPlanEvent?: (prefill: {
		title: string;
		kind: TimeKind;
		activityType: ActivityType;
		/** The seeding entity's declared register. Carry it: a block placed
		 *  without natures reads as unstated, and whatever resolves the absent
		 *  case gives it a clock — so a leisure-register project planned from a
		 *  recommender row gets a start time stamped on it, which is the harm
		 *  §4.2 measures (docs/WELLBEING_EVIDENCE.md). */
		natures?: NatureTag[];
	}) => void;
	/** Open the add-event editor PREFILLED with an activity, so the user sets the
	 *  real when/where (the Make-room widget's "Plan it" — distinct from
	 *  {@link requestPlanEvent}, which auto-places). The editor modal stays mounted
	 *  on the page; app-owned. */
	planActivity?: (prefill: {
		title: string;
		kind: TimeKind;
		activityType: ActivityType;
		/** See {@link WidgetContext.requestPlanEvent} — the register has to
		 *  survive the whole way to the saved block, not just to the row. */
		natures?: NatureTag[];
	}) => void;
	/** Remove a placed block by uid (the Make-room widget's "take it off today").
	 *  App-owned — writes + refetches the day. */
	dismissBlock?: (uid: string) => void;
	/** Recompute the day plan — the reload control on the Weather and Make-room tiles.
	 *  `force` re-polls the weather (bypassing the server's cache) for when the last
	 *  poll is too old; without it, a fast deterministic rebuild. Resolves when the
	 *  fresh plan has landed (so the tile can show a spinner meanwhile). App-owned. */
	refreshPlan?: (opts?: { force?: boolean }) => Promise<void>;
	/** The day-timeline view-model — computed data + bound actions for the your-day
	 *  widget's OWN detail page. The app keeps the engine derivations (energy curve,
	 *  bedtime/melatonin/groggy guidance) and the schedule mutations + modals; the
	 *  widget owns the rendering. */
	dayView?: DayView;
	// ── "This day" digest capabilities (the day-digest widget) — app-owned reads,
	//    since the package can't reach the API client. Absent in modes that lack the
	//    source (the widget degrades each section gracefully). ────────────────────
	/** The user's reminders (the widget filters to the viewed date by `dueAt`). */
	getReminders?: () => Promise<Reminder[]>;
	/** Episode releases for tracked shows/anime in [from, to] (ISO date/datetime). */
	getReleases?: (from: string, to: string) => Promise<MediaRelease[]>;
	/** Newest reader items across the user's feeds (filtered to the day by `publishedAt`). */
	getFeedItems?: (opts?: { limit?: number }) => Promise<FeedItem[]>;
	/** The day's journal summary — undefined while loading, null when none, else a
	 *  preview snippet + media flag. Reactive (re-runs when the entry resolves/edits). */
	resolveJournal?: (date: string) => JournalSummary | null | undefined;
	/** Open the full-screen journal compose surface for a date (the app routes to it). */
	openJournal?: (date: string) => void;
	/** Generate ONE warm motivational line via the AI layer, sized to the widget —
	 *  pass a smaller `maxWords` for a small tile so the line fits; `seed` shuffles.
	 *  Resolves to null when no key is configured (the widget then shows its own warm
	 *  vocabulary); never the only source of a line. */
	generateMotivation?: (opts: { maxWords?: number; seed?: number }) => Promise<string | null>;
	/** Open a reader feed item in the app's article sheet (read-here-first, with an
	 *  "Open original" action) instead of jumping straight to the publisher. */
	openFeedItem?: (item: FeedItem) => void;
}

/** Just the tracker ports of {@link WidgetContext}. The tracker editor + group
 *  manager only touch these, so they accept this narrow slice — a full board
 *  `WidgetContext` satisfies it, and a standalone surface (the Life › You listing)
 *  can build exactly these against the tracker store without faking the whole ctx. */
export type TrackerCtx = Pick<
	WidgetContext,
	| 'resolveTracker'
	| 'listTrackers'
	| 'createTracker'
	| 'updateTracker'
	| 'countTrackerComparisons'
	| 'deleteTracker'
	| 'getTrackerSeries'
	| 'listTrackerSignals'
	| 'listSignalRefs'
	| 'listTrackerGroups'
	| 'createTrackerGroup'
	| 'updateTrackerGroup'
	| 'deleteTrackerGroup'
>;

/** A compact view of a day's journal for the digest tile/detail. */
export interface JournalSummary {
	preview: string;
	hasMedia: boolean;
	updatedAt?: string;
}

/**
 * Everything the your-day widget needs to render the full day timeline detail —
 * the donut summary + the {@link CycleDonutModel}, the timeline inputs (all
 * engine/health-derived by the app), and the bound actions (the app keeps the
 * EventEditor/EventDetails/OfferFreeTime modals + the schedule writes). A
 * monotonic {@link DayView.focusRequest} lets another widget (the Wellbeing
 * detail's "Show on timeline") ask the your-day detail to open focused on a block.
 */
export interface DayView {
	/** The cycle donut/needs model for the day (null until the plan lands). */
	model: CycleDonutModel | null;
	/** "Today" / a weekday name — the donut's centre + heading. */
	relLabel: string;
	isToday: boolean;
	// ── Timeline inputs (mirror @pendi/ui DayTimeline's props) ──────────────────
	date: string;
	blocks: PlanBlock[];
	energyCurve: EnergyPoint[];
	wake?: string;
	sleep?: string;
	sunrise?: string;
	sunset?: string;
	weatherEvents: WeatherEvent[];
	melatonin?: { start: string; end: string };
	groggy: { start: string; end: string }[];
	recBedtime?: string;
	/** Soft "prefer not to, after this" lines derived from tonight's sleep. */
	cutoffs: DayCutoff[];
	recWake?: string;
	recWakeHint?: string;
	hour12: boolean;
	/** The next upcoming block, pre-formatted for the "Up next" card. `inLabel`
	 *  is the decision-relevant distance ("in 40 min" / "in 2h") — recomputed on
	 *  the app's minute tick; null when the block is under a minute away (the
	 *  absolute clock alone reads better than "in 0 min"). */
	upNext: { uid: string; title: string; startLabel: string; inLabel: string | null } | null;
	/** The "Ask Pendi to plan" chat route (the AI is the optional fast path). */
	planDraftHref: string;
	/** One-off wake state for this day + the user's usual wake. */
	wakeOverride?: string;
	standingWake?: string;
	/** Set by the app when another surface asks to open the timeline focused on a
	 *  block; the widget opens its detail on each new `n`. */
	focusRequest?: { uid: string; n: number };
	/**
	 * Clashes on this day the engine deliberately left alone, awaiting the user's
	 * call — the timeline marks the blocks they name.
	 *
	 * EMPTY IS NOT "this day is fine". `GeneratedDayPlan.conflicts` is optional
	 * precisely so a plan from a path that predates the conflict pass can't claim
	 * a clean bill of health, and an absent field arrives here as `[]` exactly like
	 * a day that was checked and found clear. Render markers from it; never render
	 * an "all good" from its emptiness.
	 */
	conflicts?: PlanConflict[];
	/** Open the app's resolution surface — on one clash by id, or on the day's
	 *  whole list when called bare. App-owned (the sheet writes decisions and
	 *  overrides, and never rewrites an imported event's time). */
	resolveConflict?: (conflictId?: string) => void;
	// ── Actions (app-owned; the widget just calls them) ─────────────────────────
	offerFreeTime: () => void;
	addEvent: (startMin?: number) => void;
	editBlock: (block: PlanBlock) => void;
	moveBlock: (block: PlanBlock, startMin: number) => void;
	resizeBlock: (block: PlanBlock, startMin: number, durationMin: number) => void;
	removeBlock: (block: PlanBlock) => void;
	/** Set / clear the one-off wake for this day (writes + refetches + toasts). */
	setWake: (value: string) => Promise<void>;
	clearWake: () => Promise<void>;
	/**
	 * Open the day's journal compose surface.
	 *
	 * Optional, and deliberately duplicated from {@link WidgetContext.openJournal}:
	 * on a board, journaling is the day-digest widget's door. Where the timeline is
	 * the WHOLE page (Simple Today) that widget isn't on screen, and journaling
	 * would have no door in the app at all — so the timeline offers one too. A host
	 * that leaves this unset simply doesn't draw the action.
	 */
	openJournal?: (date: string) => void;
}

/** The app-injected library capability a widget's config UI calls. The app keeps
 *  ownership of presign/upload/cache; the widget owns the picker surface. */
export interface WidgetLibrary {
	/** List the user's saved items of the given kinds (rejects when no server). */
	list: (kinds?: LibraryItemKind[]) => Promise<LibraryItem[]>;
	/** Upload a media file (presign → PUT → create record), returning the item.
	 *  Rejects with a human-readable message on a rejected/oversized file. */
	uploadMedia: (file: File, onProgress?: (fraction: number) => void) => Promise<LibraryItem>;
	/** Delete a library item by id (and drop it from the app's resolver caches). */
	deleteItem: (id: string) => Promise<void>;
	/** Open the Tree Studio (the isolated wasm page) to grow a new tree.
	 *  `sourceWidgetUid` records which placement launched it, so the return trip
	 *  fills that exact widget instead of guessing. */
	openTreeStudio: (opts?: { sourceWidgetUid?: string }) => void;
}

/** Props every Pendi widget receives — the SDK contract specialized with the
 *  Pendi {@link WidgetContext}. */
export type WidgetProps = SdkWidgetProps<WidgetContext>;

/** A Pendi widget kind in the registry — the SDK contract specialized with the
 *  Pendi {@link WidgetContext}. */
export type WidgetType = SdkWidgetType<WidgetContext>;

/** Props a Pendi widget's detail page receives — the SDK contract specialized with
 *  the Pendi {@link WidgetContext}. */
export type WidgetDetailProps = SdkWidgetDetailProps<WidgetContext>;
