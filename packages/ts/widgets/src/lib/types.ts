import type { Component } from 'svelte';
import type { GeneratedDayPlan, OnboardingProfile, Todo } from '@pendi/types';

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
	/** Per-placement opaque config (future widget types read their slice here). */
	config: Record<string, unknown>;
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
