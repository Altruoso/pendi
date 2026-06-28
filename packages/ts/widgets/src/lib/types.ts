import type { Component } from 'svelte';
import type { GeneratedDayPlan, OnboardingProfile, Todo, TreeSpec } from '@pendi/types';
import type { TrackerConfig } from './tree-tracker.js';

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
 * Widget size variants, keyed on shape (columns × rows). The dashboard's grid
 * width (set by its type in Phase 2) decides how many fit per row; here a widget
 * just declares which footprints it supports. `densityOf` (sizes.ts) buckets
 * these so a widget only writes a couple of layouts, not nine.
 */
export type WidgetSize =
	| 'tile' // 1×1 — square
	| 'wide' // 2×1
	| 'tall' // 1×2
	| 'block' // 2×2
	| 'banner' // 3×1
	| 'column' // 1×3
	| 'panel' // 3×2
	| 'tower' // 2×3
	| 'canvas'; // 3×3

/** Live data the board owns and threads into every widget (none refetch the plan). */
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
		add: (title: string) => void;
		toggle: (todo: Todo, done: boolean) => void;
		remove: (todo: Todo) => void;
		startFocus: (todo: Todo | null) => void;
	};
	/** Per-placement opaque config (the board threads each placement's `config`
	 *  slice in here; widget types read their own keys). */
	config: Record<string, unknown>;
	/** Resolve a library media item id to a renderable, cacheable descriptor —
	 *  app-owned (the package can't reach the API client). Returns `undefined`
	 *  while resolving (show a loader), `null` when missing/deleted (invite a
	 *  re-pick), or a {@link ResolvedMedia}. Reactive: re-runs when it lands. */
	resolveMedia?: (id: string) => ResolvedMedia | null | undefined;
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
	/** Fetch a (possibly cross-origin) asset's raw bytes — app-owned so the native
	 *  shell can route it through a CORS-bypassing transport (the WebView's own
	 *  `fetch` can't read a presigned object-store blob). The Tree widget uses it
	 *  for its baked-geometry blob; falls back to `fetch` when not provided. */
	fetchAsset?: (url: string) => Promise<ArrayBuffer>;
}

/** Props every widget component receives. */
export interface WidgetProps {
	size: WidgetSize;
	ctx: WidgetContext;
	/** True while the board is in edit mode — widgets suppress their own taps so
	 *  drag/resize owns the cell. */
	editing: boolean;
	/** Open the widget's detail/page (the board wires this to a View Transition). */
	onOpen?: () => void;
	/** Open this placement's configuration (e.g. the media picker). The board
	 *  wires it to an app-owned dialog; undefined when no configurator is given. */
	onConfigure?: () => void;
	/** Persist a patch to this placement's own config (board wires it to
	 *  dashboards.setConfig). Lets a widget save interaction state — e.g. the tree
	 *  widget's tap-to-water stage progress. */
	onConfigChange?: (patch: Record<string, unknown>) => void;
}

/** A widget kind in the registry — title, sizes, and its renderer. */
export interface WidgetType {
	id: string;
	title: string;
	icon: Component;
	description?: string;
	allowedSizes: WidgetSize[];
	defaultSize: WidgetSize;
	component: Component<WidgetProps>;
	/** Hide the widget when it has nothing to show (board renders an empty cell). */
	available?: (ctx: WidgetContext) => boolean;
	/** Show a "configure" control in edit mode — the widget reads its placement
	 *  `config` and is set up through `onConfigure` (e.g. the media picker). */
	configurable?: boolean;
}

/** One widget placed on the board — type + variant + gridstack geometry. */
export interface PlacedWidget {
	/** Stable per-placement id (drives the unique view-transition-name). */
	uid: string;
	/** WidgetType.id. */
	type: string;
	size: WidgetSize;
	x: number;
	y: number;
	w: number;
	h: number;
	/** Forward-compat: per-placement config for future widget types. */
	config?: Record<string, unknown>;
}

export interface BoardLayout {
	version: 1;
	widgets: PlacedWidget[];
}
