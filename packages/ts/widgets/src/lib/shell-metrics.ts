/**
 * The chrome `widget-shell.svelte` puts between the CELL and the widget's body,
 * as numbers.
 *
 * The shell renders these as Tailwind classes; a test that wants to know what
 * box `children` really receives has to know the pixels. Keeping both here —
 * the class AND its value, in one record the component itself reads — is the
 * only arrangement in which they cannot drift: a copy of `p-3 → 12` in a test
 * file stays green forever after someone changes the component to `p-2`.
 *
 * Published deliberately (it is in `lib/`, not `dev/`): a widget that renders a
 * bespoke frame instead of the shell still has to reserve the same room, and
 * guessing is how it ends up 4 px different from every neighbour.
 */
import { tierAtLeast, type ContentTier } from './sizes.js';

/** A Tailwind spacing class and the pixels it actually is. */
export interface PadStep {
	/** The class the shell puts on the frame. */
	class: string;
	/** Pixels PER SIDE. A box loses `2 × px` on each axis. */
	px: number;
}

/**
 * Frame padding, per tier. It scales because 12 px a side is 18% of a 124 px
 * phone tile and 6% of a 384 px block — the values are the Tailwind steps
 * either side of the `p-3` every widget used to hard-code.
 */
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

/** The header's bottom margin, per tier (`mb-1` at `strip`, `mb-1.5` elsewhere). */
/**
 * Does the header render its leading mark (`icon` / `iconText`) at this tier?
 *
 * The header keeps its TITLE on a narrow rail but drops the icon and chevron —
 * 14px + 6px each is a quarter of a 124px line, and the title is the only part
 * that says what the tile is. So "is there a header" and "is the mark in it"
 * are different questions.
 *
 * Exported because a widget that ALSO draws the mark in its body needs to know:
 * the Tracker shows the tracker's emoji beside its count, which is redundant the
 * moment the header carries the same emoji, and missing if the body drops it
 * where the header never showed one. One predicate, read by the shell that
 * renders it and the widget that defers to it, so they cannot disagree.
 */
export const shellShowsMark = (tier: ContentTier, hasHeader: boolean): boolean =>
	hasHeader && (tier === 'strip' || tier === 'card' || tier === 'rich');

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
 * Nominal, not exact — a line box depends on the loaded face, and the app ships
 * five (Atkinson and OpenDyslexic are materially taller and wider than Inter).
 * So use this for a BUDGET ("does a row still fit under the header?") and never
 * for a tier decision; the shell reads the tier off the frame precisely so no
 * decision ever depends on a number this soft.
 *
 * A widget that renders an `action` control makes its own header taller — a
 * `TAP_MIN_PX` button is 36 px, not 20 — so budget from the control, not this.
 * The same goes for the tier at which the header owns the opener
 * ({@link shellOpener} = `header`): the opener button stretches to the row and
 * is held to 36 px on a coarse pointer, so the header is at least that tall.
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

/**
 * The box `children` paints into, given the box the CELL handed the frame.
 *
 * The one place the shell's own subtraction is written down, so a test can ask
 * "what does the body really get?" without re-deriving it (and getting it wrong
 * in the direction that hides clipping). `header` is whether the shell renders
 * its header at that tier — see `showHeader` in the component.
 */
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

/** Everything the shell needs to know to place the opener. All of it is
 *  knowable WITHOUT rendering, which is the point: a Svelte snippet prop is
 *  truthy even when its body emits nothing, so `!!action` cannot answer "is
 *  there a control on this tile?" and the shell must be told the tier gate. */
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

/**
 * Is an `action` really ON SCREEN at this tier? The shell's markup renders the
 * slot under exactly this predicate, so "is there a control in the header" and
 * "did we render one" are one decision rather than two that drift.
 */
export const shellActionShows = (i: ShellOpenerInput): boolean =>
	i.action && i.header && tierAtLeast(i.tier, i.actionFrom);

/** Which element carries the opener's ROLE. Not which element is tappable — the
 *  whole frame is, in both `frame` and `header`; see WHO IS THE BUTTON in
 *  `widget-shell.svelte`. */
export type ShellOpener = 'none' | 'frame' | 'header';

/**
 * Where the opener's role goes: nowhere if the tile does not open, the HEADER
 * (a real `<button>`, sibling to the action) when an action renders beside it,
 * and otherwise the FRAME itself (`role="button" tabindex="0"`).
 *
 * The rule it encodes: a `role="button"` must never wrap an interactive
 * descendant — invalid ARIA, and its bubbling keydown swallows the
 * descendant's. So the role moves when, and only when, a control is really
 * there.
 */
export const shellOpener = (i: ShellOpenerInput): ShellOpener =>
	!i.openable ? 'none' : shellActionShows(i) ? 'header' : 'frame';
