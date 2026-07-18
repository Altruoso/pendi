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

/**
 * A transport for syncing dashboards to a server — injected by the host app (so
 * the widget layer stays app-agnostic; it never imports an API client). Wired up
 * only when signed in / hosted; local-only modes stay client-side.
 */
export interface DashboardSyncPort {
  load: () => Promise<DashboardState | null>;
  save: (state: DashboardState) => Promise<void>;
}
