import type { WidgetSize } from "./sizes.js";

/** One widget placed on the board — type + variant + grid geometry. */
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
  /** Per-placement opaque config — a widget type reads its own keys. */
  config?: Record<string, unknown>;
}

export interface BoardLayout {
  version: 1;
  widgets: PlacedWidget[];
}

/**
 * A dashboard's type sets its screen estate (grid columns) — and, in an adaptive
 * shell, its chrome. The user picks which dashboard to use regardless of device.
 */
export type DashboardType = "mobile" | "tablet" | "desktop";

export interface Dashboard {
  id: string;
  name: string;
  type: DashboardType;
  widgets: PlacedWidget[];
}

export interface DashboardState {
  version: 1;
  dashboards: Dashboard[];
  /** Which dashboard is in use on THIS device. */
  activeId: string;
}

/** Type → grid column count. The row height is NOT fixed: the grid derives it
 *  from the column width (square cells). */
export const GRID_BY_TYPE: Record<DashboardType, { columns: number }> = {
  mobile: { columns: 2 },
  tablet: { columns: 4 },
  desktop: { columns: 7 },
};

/** `margin` in the board's `GridStack.init`. gridstack applies it on ALL FOUR
 *  sides, so it comes out of a span TWICE per axis. */
export const BOARD_MARGIN_PX = 8;

/**
 * The content box an n-cell span really hands a widget: `n × cell − 2 × margin`.
 *
 * NOT `n × cell − margin`. gridstack's own inset rule wins on specificity
 * (0,3,0) over any `:global(...)` override a component writes (0,1,0), so the
 * inset is there whatever the board's stylesheet says.
 */
export const spanContentPx = (cell: number, n = 1): number =>
  n * cell - 2 * BOARD_MARGIN_PX;

/**
 * Height the edit-mode drag pill takes off a widget's content box (`h-6` +
 * `mb-0.5`). Nearly a whole list row, so a layout that only fits in view mode
 * overflows the moment the user starts arranging.
 */
export const EDIT_PILL_PX = 26;

/** A transport for syncing dashboards to a server, injected by the host app —
 *  the widget layer never imports an API client. Absent in local-only modes. */
export interface DashboardSyncPort {
  load: () => Promise<DashboardState | null>;
  save: (state: DashboardState) => Promise<void>;
}
