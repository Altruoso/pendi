/**
 * The chrome `widget-shell.svelte` puts between the CELL and the widget's body, as
 * numbers. DESIGN.md §"The shared frame" is the doc of record.
 *
 * The class AND its pixels live in one record the component itself reads, the only
 * arrangement in which they cannot drift: a copy of `p-3 → 12` in a test file stays
 * green forever after the component moves to `p-2`. Published (`lib/`, not `dev/`)
 * because a widget rendering a bespoke frame has to reserve the same room.
 */
import { tierAtLeast, type ContentTier } from './sizes.js';

/** A Tailwind spacing class and the pixels it actually is. */
export interface PadStep {
	/** The class the shell puts on the frame. */
	class: string;
	/** Pixels PER SIDE. A box loses `2 × px` on each axis. */
	px: number;
}

/** Frame padding, per tier. It scales because 12 px a side is 18% of a 124 px phone
 *  tile and 6% of a 384 px block. */
export const SHELL_PAD: Record<ContentTier, PadStep> = {
	nano: { class: 'p-1.5', px: 6 },
	micro: { class: 'p-2', px: 8 },
	strip: { class: 'p-2.5', px: 10 },
	rail: { class: 'p-3', px: 12 },
	card: { class: 'p-3', px: 12 },
	rich: { class: 'p-4', px: 16 }
};

/** The frame's 1 px border, which comes off each axis TWICE like the padding. */
export const SHELL_BORDER_PX = 1;

/** Header type scale, per tier. `strip`/`rail` get the small step so a two-word
 *  title and a chevron still share one line inside 264 px. */
export const SHELL_HEAD_TEXT: Record<ContentTier, string> = {
	nano: 'text-[11px]',
	micro: 'text-[11px]',
	strip: 'text-[11px]',
	rail: 'text-xs',
	card: 'text-sm',
	rich: 'text-sm'
};

/** Header icon size, per tier. Dropped entirely on a narrow (`rail`) header. */
export const SHELL_HEAD_ICON: Record<ContentTier, string> = {
	nano: 'size-3',
	micro: 'size-3',
	strip: 'size-3.5',
	rail: 'size-3.5',
	card: 'size-4',
	rich: 'size-4'
};

/** Does the header render its leading mark (`icon` / `iconText`) at this tier? A
 *  narrow rail keeps the TITLE and drops the icon and chevron — 14 px + 6 px each is
 *  a quarter of a 124 px line — so "is there a header" and "is the mark in it" are
 *  different questions. Exported for a widget that ALSO draws the mark in its body
 *  (the Tracker's emoji beside its count), so the two cannot disagree. */
export const shellShowsMark = (tier: ContentTier, hasHeader: boolean): boolean =>
	hasHeader && (tier === 'strip' || tier === 'card' || tier === 'rich');

/** The header's bottom margin, per tier (`mb-1` at `strip`, `mb-1.5` elsewhere). */
export const SHELL_HEAD_GAP: Record<ContentTier, number> = {
	nano: 6,
	micro: 6,
	strip: 4,
	rail: 6,
	card: 6,
	rich: 6
};

/**
 * NOMINAL height of the shell's header row, per tier: the taller of its line box
 * and its icon, plus {@link SHELL_HEAD_GAP}.
 *
 * NOMINAL, because a line box depends on the loaded face and the app ships five
 * (Atkinson and OpenDyslexic are materially taller than Inter). Use it for a BUDGET
 * ("does a row still fit under the header?"), never for a tier decision.
 *
 * A header carrying an `action`, or owning the opener ({@link shellOpener} =
 * `header`), is at least `TAP_MIN_PX` tall on a coarse pointer — budget from the
 * control, not from this.
 */
export const SHELL_HEADER_PX: Record<ContentTier, number> = {
	// text-[11px] · normal line box ≈ 13 (no icon: a narrow header drops it)
	nano: 13 + SHELL_HEAD_GAP.nano,
	micro: 13 + SHELL_HEAD_GAP.micro,
	// text-[11px] ≈ 13, but size-3.5 icon = 14 wins
	strip: 14 + SHELL_HEAD_GAP.strip,
	// text-xs = 16px line box; the icon is dropped on a rail
	rail: 16 + SHELL_HEAD_GAP.rail,
	// text-sm = 20px line box; size-4 icon = 16
	card: 20 + SHELL_HEAD_GAP.card,
	rich: 20 + SHELL_HEAD_GAP.rich
};

/** The box `children` paints into, given the box the CELL handed the frame — the
 *  one place the shell's own subtraction is written down, so a test never
 *  re-derives it in the direction that hides clipping. `header` is the component's
 *  `showHeader`. */
export const shellBodyBox = (
	frameW: number,
	frameH: number,
	tier: ContentTier,
	opts: { header?: boolean; bare?: boolean } = {}
): { w: number; h: number } => {
	const pad = opts.bare ? 0 : SHELL_PAD[tier].px;
	const inset = 2 * (pad + SHELL_BORDER_PX);
	return {
		w: frameW - inset,
		h: frameH - inset - (opts.header ? SHELL_HEADER_PX[tier] : 0)
	};
};

/** Everything the shell needs to place the opener, all of it knowable WITHOUT
 *  rendering — which is the point: a Svelte snippet prop is truthy even when its
 *  body emits nothing, so `!!action` cannot answer "is there a control on this
 *  tile?" and the shell has to be told the tier gate. */
export interface ShellOpenerInput {
	/** An `action` snippet was passed at all. */
	action: boolean;
	/** The shell renders its header at this tier (`showHeader`). */
	header: boolean;
	/** The MEASURED tier (the frame's, never the body's). */
	tier: ContentTier;
	/** The shell's `actionFrom` — smallest tier that still renders the action. */
	actionFrom: ContentTier;
	/** `onActivate` is set and the board is not in edit mode. */
	openable?: boolean;
}

/** Is an `action` really ON SCREEN at this tier? The shell's markup renders the slot
 *  under exactly this predicate, so "is there a control in the header" and "did we
 *  render one" are one decision rather than two that drift. */
export const shellActionShows = (i: ShellOpenerInput): boolean =>
	i.action && i.header && tierAtLeast(i.tier, i.actionFrom);

/** Which element carries the opener's ROLE. Not which element is tappable — the
 *  whole frame is, in both `frame` and `header` (DESIGN.md §"The shared frame"). */
export type ShellOpener = 'none' | 'frame' | 'header';

/** Where the opener's role goes. The rule it encodes: `role="button"` must never wrap
 *  an interactive descendant — invalid ARIA, and its bubbling keydown swallows the
 *  descendant's — so the role moves off the FRAME to the HEADER, a real `<button>`
 *  sibling to the action, when and only when a control is really there. */
export const shellOpener = (i: ShellOpenerInput): ShellOpener =>
	!i.openable ? 'none' : shellActionShows(i) ? 'header' : 'frame';
