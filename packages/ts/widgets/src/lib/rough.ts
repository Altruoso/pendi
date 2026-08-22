/**
 * How a widget says WHEN a block happens — the one copy, so no two tiles (and no
 * tile and the timeline) can describe the same block differently.
 *
 * A `window` block never wears a clock: a start time alone is enough to turn a
 * leisure thing into an errand and spend the enjoyment it exists for (Tonietto &
 * Malkoc 2016, Study 4; docs/WELLBEING_EVIDENCE.md §4.2). It gets a home in the day
 * and a rough length instead.
 *
 * A READER OVER THE WHOLE DAY, not a per-block helper, because the phrase comes
 * from the MIDPOINT of the widened span and `windowFor` rounds outwards
 * asymmetrically (floors the low edge, ceils the high one). The same block can
 * therefore land on either side of a part-of-day boundary depending on whether its
 * container clamps it: 07:30–07:50 inside a container starting at 07:30 is
 * "morning" clamped and "early morning" unclamped. The timeline
 * (`@pendi/ui/day-timeline`) clamps, through the same `resolveContainment`.
 *
 * One residual difference is deliberate: the timeline also clips to its own VISIBLE
 * window, which is view state a tile cannot see. It only ever tightens a halo at the
 * edges of the day, never moves a block into another container, so the day's own
 * extent stands in for it.
 *
 * Pure and framework-free so the rule is unit-testable without a DOM.
 */
import type { PlanBlock } from '@pendi/types';
import { resolveContainment, type Span } from '@pendi/ui/containment';
import { resolvePrecision, windowFor, windowLabel, partOfDay } from '@pendi/ui/precision';

/** Minutes-of-day of a block's wall-clock ISO. The engine writes every block as
 *  `date + clock` (`isoAt`), wrapping a past-midnight time back onto the SAME date,
 *  so the date part carries no ordering and the minutes are the only honest key. */
export const minOfISO = (iso: string): number =>
	Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));

/** A block's span in minutes, unfolded past midnight so it is never negative. */
export function spanOfBlock(b: PlanBlock): Span {
	const start = minOfISO(b.start);
	const end = minOfISO(b.end);
	return { start, end: end >= start ? end : end + 1440 };
}

/** The stretch the day actually occupies — the stand-in for the timeline's
 *  visible window. Empty in, nothing out: an unbounded window is still better
 *  than a fabricated day frame. */
export function dayBounds(blocks: PlanBlock[]): Span | undefined {
	if (!blocks.length) return undefined;
	const spans = blocks.map(spanOfBlock);
	return {
		start: Math.min(...spans.map((s) => s.start)),
		end: Math.max(...spans.map((s) => s.end))
	};
}

/** Reads a day's blocks the way the person should hear them. */
export interface RoughReader {
	/** Does this block claim a window rather than a slot? */
	isRough: (b: PlanBlock) => boolean;
	/** "midday · about 45m" — where it lives plus roughly how long. */
	label: (b: PlanBlock) => string;
	/** Just the home ("midday"), for rows too narrow for the whole phrase. */
	where: (b: PlanBlock) => string;
}

/** Build a reader for one day's blocks. Containment is resolved once for the whole
 *  set, so every lookup is a map read. */
export function roughReader(blocks: PlanBlock[]): RoughReader {
	const spans = blocks.map(spanOfBlock);
	const day = dayBounds(blocks);
	const items = blocks.map((b, i) => ({
		...spans[i],
		uid: b.uid,
		...(b.parentUid ? { parentUid: b.parentUid } : {})
	}));
	let parents: (number | null)[] = blocks.map(() => null);
	try {
		parents = resolveContainment(items).parent;
	} catch {
		// Containment is a hint, never an invariant: a day it cannot resolve
		// still gets labelled, just against the day frame alone.
	}
	const index = new Map<string, number>();
	blocks.forEach((b, i) => {
		if (b.uid && !index.has(b.uid)) index.set(b.uid, i);
	});

	const boundsFor = (i: number): Span | undefined => {
		const p = parents[i] ?? null;
		const parent = p == null ? undefined : spans[p];
		if (!parent) return day;
		if (!day) return parent;
		return { start: Math.max(day.start, parent.start), end: Math.min(day.end, parent.end) };
	};
	const drawnFor = (b: PlanBlock): Span => {
		const i = b.uid ? (index.get(b.uid) ?? -1) : -1;
		const nominal = i >= 0 ? spans[i] : spanOfBlock(b);
		const bounds = i >= 0 ? boundsFor(i) : day;
		return windowFor(nominal, bounds ? { bounds } : {});
	};

	return {
		isRough: (b) => resolvePrecision(b) === 'window',
		label: (b) => windowLabel(spanOfBlock(b), drawnFor(b)),
		where: (b) => {
			const d = drawnFor(b);
			return partOfDay((d.start + d.end) / 2);
		}
	};
}

/** What a rough label means, for a screen reader. Announced instead of a
 *  `title=` tooltip, which is unreachable by keyboard and never appears on
 *  touch — i.e. absent exactly where this surface is used most. */
export const ROUGH_HINT = 'not at a set time';
