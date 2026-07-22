/**
 * Containment-aware layout for a day view.
 *
 * `lane-pack.ts` answers "which of these intervals collide?" — a flat question.
 * This module answers the layered one: "which of these intervals sit INSIDE
 * another?", so a project session carved out of the commitment it is paired
 * `during` draws as a nested block instead of a second colliding lane.
 *
 * Containment is a HINT, never an invariant (see `PlanBlock.parentUid`). This
 * mirrors the stance the engine takes in `busyInside` (engine/src/projects.ts),
 * where the container is identified by TIME rather than by uid spelling:
 *
 *  - a declared `parentUid` counts only while the child is still inside that
 *    container's span (a child that has drifted out degrades to a sibling);
 *  - a missing parent is never an error — it falls through to time;
 *  - with nothing declared, the tightest interval that encloses this one is
 *    the container;
 *  - anything unresolved renders exactly the way it does today.
 *
 * Pure and framework-free, like `lane-pack.ts`, so it can be unit-tested
 * without a DOM.
 */
import { lanePack, type Lane } from './lane-pack.js';

/** Minutes-from-midnight interval. */
export interface Span {
	start: number;
	end: number;
}

export interface ContainableItem extends Span {
	/** Stable id other items point at. Blank/absent = unreferenceable. */
	uid?: string;
	/** The container this item declares. A hint, never an invariant. */
	parentUid?: string;
}

/** How an item's container was decided. `null` = it is a root. */
export type ContainmentVia = 'declared' | 'time';

export interface Containment {
	/** Index of each item's container, or `null` for a root. */
	parent: (number | null)[];
	/** 0 for a root, container depth + 1 otherwise, capped by `maxDepth`. */
	depth: number[];
	/** Provenance per item, so a surface can be honest about a derived nesting. */
	via: (ContainmentVia | null)[];
	/** Indices with no container, in input order. */
	roots: number[];
	/** `children[i]` = indices contained by item `i`, in input order. */
	children: number[][];
	/** Deepest depth actually used (0 when everything is flat). */
	deepest: number;
}

export interface ContainmentOptions {
	/**
	 * Deepest nesting level rendered. A chain deeper than this re-parents to the
	 * ancestor one level above the cap, so nothing is dropped and nothing
	 * disappears into an unreadable indent. Default 3 (L1 → L2 → L3 under the
	 * day frame).
	 */
	maxDepth?: number;
	/** Minutes a child may spill past its container before it counts as drift. */
	toleranceMin?: number;
	/** Derive containment from time when nothing usable is declared. Default true. */
	deriveFromTime?: boolean;
}

const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_TOLERANCE_MIN = 5;

const durationOf = (s: Span): number => Math.max(0, s.end - s.start);

/** Does `outer` enclose `inner`, allowing `tol` minutes of spill on each edge? */
function encloses(outer: Span, inner: Span, tol: number): boolean {
	return outer.start <= inner.start + tol && outer.end >= inner.end - tol;
}

/**
 * Resolve each item's container. Never throws, never drops an item: every
 * index in, every index out, and anything it cannot place is a root.
 */
export function resolveContainment(
	items: ContainableItem[],
	opts: ContainmentOptions = {}
): Containment {
	const cap = Math.max(0, opts.maxDepth ?? DEFAULT_MAX_DEPTH);
	const tol = Math.max(0, opts.toleranceMin ?? DEFAULT_TOLERANCE_MIN);
	const byTime = opts.deriveFromTime !== false;
	const n = items.length;

	const spans: Span[] = items.map((it) => ({
		start: it.start,
		end: Math.max(it.end, it.start)
	}));

	// uid → index. First occurrence wins; blank uids are unreferenceable, which
	// is what an unsaved or synthetic block has.
	const byUid = new Map<string, number>();
	for (let i = 0; i < n; i++) {
		const uid = items[i].uid;
		if (uid && !byUid.has(uid)) byUid.set(uid, i);
	}

	const parent: (number | null)[] = new Array(n).fill(null);
	const via: (ContainmentVia | null)[] = new Array(n).fill(null);

	for (let i = 0; i < n; i++) {
		// 1. The declared container — honoured only while it is still true.
		const declared = items[i].parentUid;
		if (declared) {
			const j = byUid.get(declared);
			if (j != null && j !== i && encloses(spans[j], spans[i], tol)) {
				parent[i] = j;
				via[i] = 'declared';
				continue;
			}
			// Parent missing, or the child drifted out of it. Not an error: fall
			// through to time, then to sibling rendering.
		}

		// 2. Time. The TIGHTEST strictly-larger interval that encloses this one.
		if (!byTime) continue;
		let best = -1;
		let bestDur = Infinity;
		for (let j = 0; j < n; j++) {
			if (j === i) continue;
			if (!encloses(spans[j], spans[i], tol)) continue;
			// Strictly larger: two identical spans are peers, not parent/child,
			// and that is what keeps time-derived containment acyclic. Note this
			// is a rule about DERIVATION only — a declared parent of exactly the
			// same span above still nests, because the person said so.
			const dj = durationOf(spans[j]);
			if (dj <= durationOf(spans[i])) continue;
			if (dj < bestDur || (best >= 0 && dj === bestDur && spans[j].start < spans[best].start)) {
				best = j;
				bestDur = dj;
			}
		}
		if (best >= 0) {
			parent[i] = best;
			via[i] = 'time';
		}
	}

	// A declared chain can be circular (a and b naming each other with equal
	// spans). Cut ONE edge per cycle, at the lowest-indexed member OF THE CYCLE
	// — never at whatever node happened to walk into it. A node merely upstream
	// of a cycle is legitimately contained and must keep its parent.
	for (let i = 0; i < n; i++) {
		const seen: number[] = [i];
		let p = parent[i];
		let cut = false;
		while (p != null) {
			const at = seen.indexOf(p);
			if (at >= 0) {
				// seen.slice(at) is exactly the loop; everything before it is the
				// tail that walked in.
				const member = Math.min(...seen.slice(at));
				parent[member] = null;
				via[member] = null;
				cut = true;
				break;
			}
			seen.push(p);
			p = parent[p];
		}
		// Re-walk this node: its chain may still cross another cycle. Each cut
		// removes an edge for good, so this terminates.
		if (cut) i -= 1;
	}

	// Natural depth, then the cap. Capping RE-PARENTS rather than truncating:
	// a level-5 item becomes a child of its level-(cap-1) ancestor, so it is
	// still inside something true, just less precisely.
	const natural: number[] = new Array(n).fill(0);
	const depthOf = (i: number): number => {
		let d = 0;
		let p = parent[i];
		while (p != null && d <= n) {
			d += 1;
			p = parent[p];
		}
		return d;
	};
	for (let i = 0; i < n; i++) natural[i] = depthOf(i);

	if (cap >= 0) {
		for (let i = 0; i < n; i++) {
			if (natural[i] <= cap) continue;
			let anc = parent[i];
			while (anc != null && natural[anc] > cap - 1) anc = parent[anc];
			parent[i] = anc;
			if (anc == null) via[i] = null;
		}
	}

	const depth: number[] = new Array(n).fill(0);
	for (let i = 0; i < n; i++) depth[i] = Math.min(natural[i], cap);

	const roots: number[] = [];
	const children: number[][] = items.map(() => []);
	for (let i = 0; i < n; i++) {
		const p = parent[i];
		if (p == null) roots.push(i);
		else children[p].push(i);
	}

	return {
		parent,
		depth,
		via,
		roots,
		children,
		deepest: depth.length ? Math.max(...depth) : 0
	};
}

export interface Placement extends Lane {
	/** 0 for a root; each level is one indent step for the renderer. */
	depth: number;
	parent: number | null;
	via: ContainmentVia | null;
	/** Left edge as a fraction of the whole track, 0..1. */
	left: number;
	/** Width as a fraction of the whole track, 0..1. */
	width: number;
}

/**
 * Lay the resolved tree out horizontally. Siblings (including root-level ones)
 * are packed against each other with the flat packer, inside their container's
 * box, so two children of the same commitment still split it side by side when
 * they genuinely overlap.
 *
 * The fractions returned here satisfy `child.left >= parent.left` and
 * `child.left + child.width <= parent.left + parent.width` exactly. A RENDERER
 * that then subtracts a fixed pixel indent owes the same guarantee back: a flat
 * `max(width - Npx, floor)` breaks it at narrow track widths, in both
 * directions at once (a negative width that CSS clamps to an invisible zero, or
 * a floor wider than the parent). Cap the indent as a share of `width` instead;
 * `day-timeline.svelte`'s `xStyle` is the reference.
 *
 * Pack the NOMINAL spans, always. A `window` block is drawn across a wider,
 * rounded span (see `precision.ts`), but that widening is a LABELLING device
 * and must never decide who collides with whom: pack the drawn spans and a day
 * of strictly sequential blocks — a day with no overlaps at all — chains into
 * one cluster and splits into columns that exist for no reason. The overhang
 * is drawn behind the blocks instead, where it costs nothing.
 *
 * `spans` shorter than the containment is tolerated (missing entries lay out at
 * the origin) so a mid-update render can never throw.
 */
export function packGeometry(spans: Span[], c: Containment): Placement[] {
	const n = Math.max(spans.length, c.parent.length);
	const out: Placement[] = Array.from({ length: n }, (_, i) => ({
		col: 0,
		cols: 1,
		depth: c.depth[i] ?? 0,
		parent: c.parent[i] ?? null,
		via: c.via[i] ?? null,
		left: 0,
		width: 1
	}));

	const layoutGroup = (group: number[], left: number, width: number) => {
		if (!group.length) return;
		const lanes = lanePack(group.map((i) => spans[i] ?? { start: 0, end: 0 }));
		group.forEach((idx, k) => {
			const lane = lanes[k] ?? { col: 0, cols: 1 };
			out[idx].col = lane.col;
			out[idx].cols = lane.cols;
			out[idx].left = left + (width * lane.col) / lane.cols;
			out[idx].width = width / lane.cols;
		});
		for (const idx of group) layoutGroup(c.children[idx] ?? [], out[idx].left, out[idx].width);
	};
	layoutGroup(c.roots, 0, 1);

	return out;
}

/** Resolve and lay out in one call, when the rendered spans are the real ones. */
export function packContained(
	items: ContainableItem[],
	opts: ContainmentOptions = {}
): Placement[] {
	return packGeometry(items, resolveContainment(items, opts));
}

export interface GutterOptions {
	/** Room a container keeps at its own start for its header, in the same unit
	 *  as the spans (minutes). */
	gutter: number;
	/** Shortest a nested child may be drawn, same unit. */
	minSpan: number;
}

export interface GutteredLayout {
	/** The span each item is DRAWN across, container gutters applied. */
	boxes: Span[];
	/** The containment that survived being drawable: an edge whose container is
	 *  too short to spare a header AND a legible child is dropped, and that item
	 *  becomes a root. */
	containment: Containment;
}

/**
 * Push every child below its container's header row, on the SPANS.
 *
 * A child drawn on top of its container's own title is the failure #180's
 * "keep the parent visible next to the sub-goal" rule exists to prevent, and it
 * is the common case, not an edge one: an engine `during` session starts on its
 * commitment's own minute.
 *
 * Why here, and not at render time. Lanes pack the spans they are handed. Shift
 * only the pixels and two children starting a few minutes apart both clamp to
 * the same top while the packer, looking at unshifted spans, still says they do
 * not collide — `cols: 1` each, identical geometry, one completely covering the
 * other. Shift the spans first and the packer sees the collision it now really
 * is. Same reason the bottom is clamped here: a floor applied after a clamp
 * overrides the clamp, and the child hangs out of the box it is inside.
 *
 * Feed the result straight to {@link packGeometry}.
 */
export function applyHeaderGutter(
	spans: Span[],
	c: Containment,
	opts: GutterOptions
): GutteredLayout {
	const n = spans.length;
	const gutter = Math.max(0, opts.gutter);
	const minSpan = Math.max(0, opts.minSpan);
	const parent = [...c.parent];
	const boxes: Span[] = spans.map((s) => ({ start: s.start, end: Math.max(s.end, s.start) }));

	// Containers before their contents, so a box is final before anything is
	// measured against it.
	const order = Array.from({ length: n }, (_, i) => i).sort(
		(a, b) => (c.depth[a] ?? 0) - (c.depth[b] ?? 0)
	);
	for (const i of order) {
		const p = parent[i];
		if (p == null || !boxes[p]) continue;
		// Can the container spare a header row and still leave a readable child?
		// If not, nesting cannot be drawn honestly, so it is not drawn: the edge
		// degrades to a sibling, exactly as a missing or drifted parent does.
		if (boxes[p].end - boxes[p].start - gutter < minSpan) {
			parent[i] = null;
			continue;
		}
		const start = Math.max(boxes[i].start, boxes[p].start + gutter);
		const end = Math.min(Math.max(boxes[i].end, start + minSpan), boxes[p].end);
		boxes[i] = { start, end };
	}

	return { boxes, containment: rebuild(parent, c.via, n) };
}

/**
 * Floor every box to the shortest span that can actually be DRAWN.
 *
 * A surface paints a block at `max(span * pxPerMin - gap, minPx)`, so anything
 * shorter than that floor is painted TALLER than it is timed. Packing on the
 * nominal span then reports no collision between a 15-minute break and a
 * session starting the minute it ends, hands both the full width, and paints
 * one straight over the other's header.
 *
 * Lives here, next to `applyHeaderGutter` (which already floors CHILDREN to
 * the same `minSpan`), so the rule has one home and can be tested without a
 * DOM. A block's START is never moved: only its drawn end extends, to the
 * height it was always going to be given.
 */
export function floorToDrawable(spans: Span[], minSpan: number): Span[] {
	const floor = Math.max(0, minSpan);
	return spans.map((s) => ({ start: s.start, end: Math.max(s.end, s.start + floor) }));
}

/** Rebuild the derived views of a containment after edges have been dropped. */
function rebuild(
	parent: (number | null)[],
	via: (ContainmentVia | null)[],
	n: number
): Containment {
	const depth = new Array<number>(n).fill(0);
	for (let i = 0; i < n; i++) {
		let d = 0;
		let p = parent[i];
		while (p != null && d <= n) {
			d += 1;
			p = parent[p];
		}
		depth[i] = d;
	}
	const roots: number[] = [];
	const children: number[][] = Array.from({ length: n }, () => [] as number[]);
	for (let i = 0; i < n; i++) {
		const p = parent[i];
		if (p == null) roots.push(i);
		else children[p].push(i);
	}
	return {
		parent,
		depth,
		// Provenance survives, except where the edge itself did not.
		via: Array.from({ length: n }, (_, i) => (parent[i] == null ? null : (via[i] ?? null))),
		roots,
		children,
		deepest: depth.length ? Math.max(...depth) : 0
	};
}
