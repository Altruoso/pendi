import type { Component } from "svelte";
import type { WidgetSize } from "./sizes.js";

/**
 * The widget contract, generic over the host CONTEXT (`Ctx`).
 *
 * The SDK is deliberately neutral: it knows a widget is a Svelte component that
 * receives a `ctx` plus board-owned controls, but it does NOT know what `ctx`
 * contains. The HOST app defines its own context type — its domain data AND the
 * capability methods it injects (data resolvers, asset upload, navigation, …) —
 * and specializes these generics with it (e.g. `WidgetProps<PendiWidgetCtx>`).
 *
 * This is the seam that makes a widget a self-contained vertical slice and a
 * common API third parties can target: a widget reads/acts ONLY through the
 * capabilities its host promises in `Ctx`, never by reaching into app internals.
 */
export interface WidgetProps<Ctx = unknown> {
  size: WidgetSize;
  /** Host-provided context: domain data + capability methods. Shape is the
   *  host's to define; the board threads each placement's `config` into it. */
  ctx: Ctx;
  /** True while the board is in edit mode — widgets suppress their own taps so
   *  drag/resize owns the cell. */
  editing: boolean;
  /** Open the widget's own detail page. The host routes to it (a URL-addressable
   *  state), so the navigation is a real page transition — the board leaves the DOM
   *  and the detail (the widget's own `WidgetType.detail`) takes its place, which the
   *  host animates via the View Transitions API. A widget that owns a detail calls
   *  this from its tile. */
  onOpen?: () => void;
  /** True when the board's edit-mode configure control was activated for THIS
   *  placement — the widget opens its OWN config/edit UI in response (the widget
   *  owns the editor; the board just owns the gear). Set when
   *  `WidgetType.configurable`. */
  configuring?: boolean;
  /** The widget calls this once it closes its config UI, so the board can clear
   *  the configure request (a no-op when the widget opened the editor itself). */
  onConfigureDone?: () => void;
  /** Persist a patch to this placement's own `config` (the board wires it to its
   *  store). Lets a widget save per-placement interaction/config state. */
  onConfigChange?: (patch: Record<string, unknown>) => void;
}

/**
 * Props for a widget's detail page — the full surface a widget owns beyond its
 * tile. The HOST renders this (routed to from `onOpen`, URL-addressable) in place
 * of the board, so the detail is a real page, not an overlay. It reads/acts only
 * through `ctx` (the same host capabilities the tile gets) and closes via `onClose`.
 */
export interface WidgetDetailProps<Ctx = unknown> {
  ctx: Ctx;
  /**
   * Close the detail — the host routes back to the board.
   *
   * OPTIONAL because a host may render a detail as the page ITSELF rather than
   * on top of a board (Pendi's Simple Today does this with the your-day
   * timeline). There is nothing to go back to there, so a detail must render
   * its close affordance only when this is supplied — an always-on "Back"
   * button would be a control that leads nowhere.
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
  /** The widget's own detail page, rendered by the host when routed to (`onOpen`).
   *  A widget without a detail simply omits it (its tile is the whole widget). */
  detail?: Component<WidgetDetailProps<Ctx>>;
  /** Hide the widget when it has nothing to show (board renders an empty cell). */
  available?: (ctx: Ctx) => boolean;
  /** Surface a "configure" control in edit mode — the widget owns the edit UI,
   *  opened via `onConfigure`. */
  configurable?: boolean;
}
