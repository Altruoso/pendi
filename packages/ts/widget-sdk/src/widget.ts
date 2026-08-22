import type { Component } from "svelte";
import type { WidgetSize } from "./sizes.js";

/**
 * The widget contract, generic over the host CONTEXT (`Ctx`) — the seam that
 * keeps the SDK free of app domain. A widget reads and acts ONLY through the
 * capabilities its host promises in `Ctx`, never by reaching into app internals;
 * the host specializes these generics with its own type (Pendi's is
 * `WidgetProps<PendiWidgetCtx>`).
 */
export interface WidgetProps<Ctx = unknown> {
  size: WidgetSize;
  /** Host-provided context: domain data + capability methods. Shape is the
   *  host's to define; the board threads each placement's `config` into it. */
  ctx: Ctx;
  /** True while the board is in edit mode — widgets suppress their own taps so
   *  drag/resize owns the cell. */
  editing: boolean;
  /** Open the widget's own `WidgetType.detail`. The host ROUTES to it, so this
   *  is a page transition and not an overlay. */
  onOpen?: () => void;
  /** True when the board's edit-mode configure control was activated for THIS
   *  placement — the widget opens its own config UI in response. Set when
   *  `WidgetType.configurable`. */
  configuring?: boolean;
  /** The widget calls this once it closes its config UI, so the board can clear
   *  the configure request (a no-op when the widget opened the editor itself). */
  onConfigureDone?: () => void;
  /** Persist a patch to this placement's own `config`. */
  onConfigChange?: (patch: Record<string, unknown>) => void;
}

/** Props for a widget's detail page — the full surface a widget owns beyond its
 *  tile, rendered by the host in place of the board. */
export interface WidgetDetailProps<Ctx = unknown> {
  ctx: Ctx;
  /**
   * Close the detail — the host routes back to the board.
   *
   * OPTIONAL because a host may render a detail as the page ITSELF rather than
   * on top of a board (Pendi's Simple Today does this). There is nothing to go
   * back to there, so a detail must render its close affordance only when this
   * is supplied — an always-on "Back" would be a control that leads nowhere.
   */
  onClose?: () => void;
}

/** A widget kind in the registry — identity, sizes, and its renderer. */
export interface WidgetType<Ctx = unknown> {
  id: string;
  title: string;
  icon: Component;
  description?: string;
  allowedSizes: WidgetSize[];
  defaultSize: WidgetSize;
  component: Component<WidgetProps<Ctx>>;
  /** Absent means the tile is the whole widget — nothing to route to. */
  detail?: Component<WidgetDetailProps<Ctx>>;
  /** Hide the widget when it has nothing to show (board renders an empty cell). */
  available?: (ctx: Ctx) => boolean;
  /** Surface a "configure" control in edit mode — the widget owns the edit UI. */
  configurable?: boolean;
}
