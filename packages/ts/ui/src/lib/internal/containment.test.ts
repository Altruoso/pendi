import { describe, expect, it } from 'vitest';
import {
	applyHeaderGutter,
	floorToDrawable,
	packContained,
	packGeometry,
	resolveContainment,
	type ContainableItem
} from './containment.js';
import { windowFor } from './precision.js';

const at = (uid: string, start: number, end: number, parentUid?: string): ContainableItem => ({
	uid,
	start,
	end,
	parentUid
});

describe('resolveContainment · declared parents', () => {
	it('nests a session inside the commitment it names', () => {
		const c = resolveContainment([
			at('commit-work', 540, 1020),
			at('proj-1', 600, 690, 'commit-work')
		]);
		expect(c.parent).toEqual([null, 0]);
		expect(c.depth).toEqual([0, 1]);
		expect(c.via).toEqual([null, 'declared']);
		expect(c.roots).toEqual([0]);
		expect(c.children[0]).toEqual([1]);
	});

	it('treats a missing parent as a root, never an error', () => {
		const c = resolveContainment([at('proj-1', 600, 690, 'commit-gone')]);
		expect(c.parent).toEqual([null]);
		expect(c.via).toEqual([null]);
		expect(c.roots).toEqual([0]);
	});

	it('degrades to a sibling when the child has drifted outside its parent', () => {
		// Declared parent 09:00-11:00; the child now runs 10:30-12:00.
		const c = resolveContainment([
			at('commit-work', 540, 660),
			at('proj-1', 630, 720, 'commit-work')
		]);
		expect(c.parent).toEqual([null, null]);
		expect(c.via).toEqual([null, null]);
	});

	it('tolerates a few minutes of spill past the container edge', () => {
		const c = resolveContainment(
			[at('commit-work', 540, 660), at('proj-1', 600, 663, 'commit-work')],
			{
				toleranceMin: 5
			}
		);
		expect(c.parent[1]).toBe(0);
	});

	it('ignores a self-reference', () => {
		const c = resolveContainment([at('a', 540, 660, 'a')]);
		expect(c.parent).toEqual([null]);
	});

	it('cuts a declared cycle deterministically instead of hanging', () => {
		const c = resolveContainment([at('a', 540, 660, 'b'), at('b', 540, 660, 'a')]);
		expect(c.parent[0]).toBeNull();
		expect(c.parent[1]).toBe(0);
		expect(c.depth).toEqual([0, 1]);
	});

	it('cuts the cycle itself, not whatever walked into it', () => {
		// a → b, b → c, c → b. The loop is {b, c}; `a` is legitimately inside b
		// and must keep its parent.
		const c = resolveContainment([
			at('a', 600, 660, 'b'),
			at('b', 540, 720, 'c'),
			at('c', 540, 720, 'b')
		]);
		expect(c.parent[1]).toBeNull(); // lowest-indexed member of the cycle
		expect(c.parent[0]).toBe(1); // a is still inside b
		expect(c.parent[2]).toBe(1); // c is still inside b
	});

	it('survives two independent cycles', () => {
		const c = resolveContainment([
			at('a', 540, 660, 'b'),
			at('b', 540, 660, 'a'),
			at('c', 700, 800, 'd'),
			at('d', 700, 800, 'c')
		]);
		expect(c.parent[0]).toBeNull();
		expect(c.parent[2]).toBeNull();
		expect(Math.max(...c.depth)).toBe(1);
	});

	it('resolves a blank uid to nothing rather than to the first blank block', () => {
		const c = resolveContainment([
			{ uid: '', start: 540, end: 1020 },
			{ uid: '', start: 600, end: 660, parentUid: '' }
		]);
		// No declared match; time still nests it, which is the point of degrading.
		expect(c.parent[1]).toBe(0);
		expect(c.via[1]).toBe('time');
	});
});

describe('resolveContainment · derived from time', () => {
	it('nests an undeclared block inside the interval that encloses it', () => {
		const c = resolveContainment([at('commit-work', 540, 1020), at('coffee', 780, 810)]);
		expect(c.parent).toEqual([null, 0]);
		expect(c.via).toEqual([null, 'time']);
	});

	it('picks the tightest container, not the outermost', () => {
		const c = resolveContainment([
			at('day-job', 540, 1020), // 09:00-17:00
			at('workshop', 600, 720), // 10:00-12:00
			at('demo', 630, 660) // 10:30-11:00
		]);
		expect(c.parent).toEqual([null, 0, 1]);
		expect(c.depth).toEqual([0, 1, 2]);
	});

	it('leaves two identical spans as peers, never parent and child', () => {
		const c = resolveContainment([at('a', 540, 660), at('b', 540, 660)]);
		expect(c.parent).toEqual([null, null]);
		expect(c.roots).toEqual([0, 1]);
	});

	it('leaves merely-overlapping blocks as siblings', () => {
		const c = resolveContainment([at('a', 540, 660), at('b', 600, 720)]);
		expect(c.parent).toEqual([null, null]);
	});

	it('can be turned off, restoring flat behaviour for undeclared blocks', () => {
		const c = resolveContainment([at('commit-work', 540, 1020), at('coffee', 780, 810)], {
			deriveFromTime: false
		});
		expect(c.parent).toEqual([null, null]);
	});

	it('is deterministic when two equal-length containers both enclose the child', () => {
		const a = resolveContainment([
			at('later', 600, 720),
			at('earlier', 540, 660),
			at('kid', 600, 630)
		]);
		expect(a.parent[2]).toBe(1); // earlier start wins the tie
	});
});

describe('resolveContainment · depth cap', () => {
	const chain = [
		at('l0', 0, 1000),
		at('l1', 10, 900, 'l0'),
		at('l2', 20, 800, 'l1'),
		at('l3', 30, 700, 'l2'),
		at('l4', 40, 600, 'l3')
	];

	it('never renders deeper than the cap', () => {
		const c = resolveContainment(chain, { maxDepth: 2 });
		expect(Math.max(...c.depth)).toBe(2);
		expect(c.deepest).toBe(2);
	});

	it('flattens completely at maxDepth 0, even against a declared parent', () => {
		// The escape hatch a surface uses to opt out of nesting entirely.
		const c = resolveContainment(chain, { maxDepth: 0, deriveFromTime: false });
		expect(c.parent).toEqual([null, null, null, null, null]);
		expect(c.depth).toEqual([0, 0, 0, 0, 0]);
		expect(c.roots).toEqual([0, 1, 2, 3, 4]);
	});

	it('re-parents an over-deep item onto a real ancestor rather than dropping it', () => {
		const c = resolveContainment(chain, { maxDepth: 2 });
		// l3 and l4 both hang off l1 (the deepest ancestor still above the cap).
		expect(c.parent[3]).toBe(1);
		expect(c.parent[4]).toBe(1);
		expect(c.roots).toEqual([0]);
	});
});

describe('packGeometry', () => {
	it('gives a lone root the whole track', () => {
		const [p] = packContained([at('a', 540, 660)]);
		expect(p).toMatchObject({ left: 0, width: 1, depth: 0, col: 0, cols: 1 });
	});

	it('keeps a nested child at its parent width instead of splitting the track', () => {
		const [parent, child] = packContained([
			at('commit-work', 540, 1020),
			at('proj-1', 600, 690, 'commit-work')
		]);
		expect(parent).toMatchObject({ left: 0, width: 1 });
		expect(child).toMatchObject({ left: 0, width: 1, depth: 1 });
	});

	it('still splits two children that genuinely overlap, inside the parent box', () => {
		const out = packContained([
			at('commit-work', 540, 1020),
			at('a', 600, 720, 'commit-work'),
			at('b', 660, 780, 'commit-work')
		]);
		expect(out[1]).toMatchObject({ left: 0, width: 0.5, depth: 1 });
		expect(out[2]).toMatchObject({ left: 0.5, width: 0.5, depth: 1 });
	});

	it('confines a grandchild to its parent half of the track', () => {
		const out = packContained([
			at('a', 540, 1020),
			at('b', 540, 1020), // peer of a: two root columns
			at('kid', 600, 660, 'a')
		]);
		expect(out[0]).toMatchObject({ left: 0, width: 0.5 });
		expect(out[1]).toMatchObject({ left: 0.5, width: 0.5 });
		expect(out[2]).toMatchObject({ left: 0, width: 0.5, depth: 1 });
	});

	it('matches the flat packer exactly when nothing is contained', () => {
		const flat = packContained([at('a', 540, 660), at('b', 540, 660), at('c', 700, 800)], {
			deriveFromTime: false
		});
		expect(flat.map((p) => [p.left, p.width])).toEqual([
			[0, 0.5],
			[0.5, 0.5],
			[0, 1]
		]);
	});

	it('lays out a widened render span against the containment it was resolved with', () => {
		const items = [at('commit-work', 540, 1020), at('coffee', 780, 810, 'commit-work')];
		const c = resolveContainment(items);
		// The coffee draws across a 2h window; it must stay a child, not collide.
		const drawn = [items[0], { start: 720, end: 870 }];
		const out = packGeometry(drawn, c);
		expect(out[1]).toMatchObject({ depth: 1, left: 0, width: 1 });
	});

	it('handles an empty day', () => {
		expect(packContained([])).toEqual([]);
	});

	it('tolerates fewer spans than the containment describes', () => {
		const items = [at('a', 540, 660), at('b', 700, 800)];
		expect(() => packGeometry([items[0]], resolveContainment(items))).not.toThrow();
	});

	// The invariant the whole layout rests on. A real generated weekday is
	// strictly sequential — every block ends where the next begins — and it must
	// render as ONE column, because two columns halve every block's width and
	// (in day-timeline) suppress its prose. Roughness must never widen a span
	// before this runs.
	it('gives a strictly sequential day exactly one column', () => {
		const day = [
			at('wake', 420, 450),
			at('breakfast', 450, 495),
			at('gentle-start', 495, 540),
			at('work-am', 540, 690),
			at('lunch', 690, 735),
			at('work-pm', 735, 1020),
			at('movement', 1020, 1065),
			at('dinner', 1080, 1125),
			at('evening', 1140, 1260)
		];
		const out = packContained(day);
		expect(out.every((p) => p.cols === 1)).toBe(true);
		expect(out.every((p) => p.width === 1 && p.left === 0)).toBe(true);
		expect(out.every((p) => p.depth === 0)).toBe(true);
	});

	it('still splits a day that genuinely double-books', () => {
		const out = packContained([at('a', 540, 660), at('b', 600, 720)]);
		expect(out.map((p) => p.cols)).toEqual([2, 2]);
	});

	it('never lets two roughened leisure spans invent a conflict', () => {
		// Guitar 19:00-19:45 and a film at 20:30-22:30 do not overlap by one
		// minute. Their WINDOWS do (18:00-20:30 against 20:00-23:00). Packing the
		// windows would tell someone their evening is double-booked when it is
		// not — on the one register the rule exists to protect.
		const guitar = { start: 19 * 60, end: 19 * 60 + 45 };
		const film = { start: 20 * 60 + 30, end: 22 * 60 + 30 };
		const wGuitar = windowFor(guitar);
		const wFilm = windowFor(film);
		expect(wGuitar.end).toBeGreaterThan(wFilm.start); // the windows DO overlap
		expect(
			packGeometry([wGuitar, wFilm], resolveContainment([guitar, film])).map((p) => p.cols)
		).toEqual([2, 2]);
		// …and the nominal packing, which is the one every surface must use,
		// keeps them a single column.
		const out = packContained([guitar, film]);
		expect(out.map((p) => p.cols)).toEqual([1, 1]);
		expect(out.every((p) => p.width === 1)).toBe(true);
	});
});

describe('applyHeaderGutter', () => {
	// day-timeline's real numbers: 36px header and a 36px minimum block at
	// 1.5px per minute.
	const OPTS = { gutter: 24, minSpan: 24 };

	it("pushes a child that starts on its container's own minute below the header", () => {
		// The engine's `during` sessions land exactly here, so this is the case,
		// not an edge case.
		const items = [at('workday', 540, 1020), at('session', 540, 690, 'workday')];
		const { boxes } = applyHeaderGutter(items, resolveContainment(items), OPTS);
		expect(boxes[0]).toEqual({ start: 540, end: 1020 });
		expect(boxes[1].start).toBe(564);
		expect(boxes[1].end).toBe(690);
	});

	it('never lets a child hang below its container', () => {
		// A short container plus the minimum-height floor: the floor must not be
		// allowed to override the clamp, which is how the child ends up outside
		// the box it is supposed to be inside.
		const items = [at('short', 540, 620), at('tiny', 540, 550, 'short')];
		const { boxes, containment } = applyHeaderGutter(items, resolveContainment(items), OPTS);
		if (containment.parent[1] != null) {
			expect(boxes[1].start).toBeGreaterThanOrEqual(boxes[0].start);
			expect(boxes[1].end).toBeLessThanOrEqual(boxes[0].end);
		}
	});

	it('holds "inside the parent" for every child, at every depth', () => {
		const items = [
			at('day-job', 480, 1080),
			at('a', 480, 700, 'day-job'),
			at('b', 480, 520, 'a'),
			at('c', 500, 560, 'a'),
			at('d', 700, 1080, 'day-job')
		];
		const { boxes, containment } = applyHeaderGutter(items, resolveContainment(items), OPTS);
		boxes.forEach((box, i) => {
			const p = containment.parent[i];
			if (p == null) return;
			expect(box.start).toBeGreaterThanOrEqual(boxes[p].start + OPTS.gutter);
			expect(box.end).toBeLessThanOrEqual(boxes[p].end);
			expect(box.end - box.start).toBeGreaterThan(0);
		});
	});

	it('splits two children the gutter has just pushed on top of each other', () => {
		// standup 09:00-09:10 and triage 09:10-09:18 do not overlap. Both clamp
		// into the container's header gutter, so after the shift they DO — and
		// the packer must see that, or one covers the other completely.
		const items = [
			at('workday', 540, 1020),
			at('standup', 540, 550, 'workday'),
			at('triage', 550, 558, 'workday')
		];
		const { boxes, containment } = applyHeaderGutter(items, resolveContainment(items), OPTS);
		const out = packGeometry(boxes, containment);
		expect(out[1].cols).toBe(2);
		expect(out[2].cols).toBe(2);
		expect(out[1].left).not.toBe(out[2].left);
	});

	it('drops the edge when the container cannot spare a header and a child', () => {
		// A 30-minute container has no room for both. Nesting that cannot be drawn
		// honestly is not drawn: the child degrades to a sibling.
		const items = [at('standup', 540, 570), at('note', 540, 550, 'standup')];
		const { containment } = applyHeaderGutter(items, resolveContainment(items), OPTS);
		expect(containment.parent[1]).toBeNull();
		expect(containment.roots).toEqual([0, 1]);
		expect(containment.via[1]).toBeNull();
	});

	it('keeps the provenance of every edge that survived', () => {
		const items = [at('workday', 540, 1020), at('session', 600, 690, 'workday')];
		const { containment } = applyHeaderGutter(items, resolveContainment(items), OPTS);
		expect(containment.via[1]).toBe('declared');
	});

	it('leaves a flat day exactly as it found it', () => {
		const items = [at('a', 540, 660), at('b', 660, 780), at('c', 780, 900)];
		const { boxes, containment } = applyHeaderGutter(items, resolveContainment(items), OPTS);
		expect(boxes).toEqual([
			{ start: 540, end: 660 },
			{ start: 660, end: 780 },
			{ start: 780, end: 900 }
		]);
		expect(containment.roots).toEqual([0, 1, 2]);
	});
});

/**
 * The seam bug: a block too short to draw at its own span.
 *
 * `day-timeline` paints a box at `max(span * PX_PER_MIN - 4, MIN_BLOCK_H_PX)`,
 * so anything under ~24 minutes is drawn TALLER than it is timed. Packing on
 * the nominal span then reports no collision between a 15-minute coffee and a
 * session starting the minute it ends, gives both the full width, and paints
 * the coffee straight over the session's header.
 *
 * These exercise `floorToDrawable` — the FUNCTION the component calls — not a
 * copy of its expression. An earlier version of this suite re-declared the
 * arithmetic locally, so all of it passed with the component's call deleted:
 * a test that cannot fail is not a test.
 */
describe('floorToDrawable', () => {
	const MIN_SPAN = 24;

	it('splits a 15-minute break from the session starting when it ends', () => {
		const spans = floorToDrawable(
			[
				{ start: 720, end: 735 }, // coffee, 12:00-12:15
				{ start: 735, end: 767 } // the session, 12:15-12:47
			],
			MIN_SPAN
		);
		const c = resolveContainment(spans.map((sp, i) => ({ uid: `b${i}`, ...sp })));
		const out = packGeometry(spans, c);
		// Both full-width would mean one painted over the other.
		expect(out[0]!.cols).toBe(2);
		expect(out[1]!.cols).toBe(2);
		expect(out[0]!.left).not.toBe(out[1]!.left);
	});

	it('leaves genuinely separated blocks in a single column', () => {
		const spans = floorToDrawable(
			[
				{ start: 720, end: 735 },
				{ start: 780, end: 840 }
			],
			MIN_SPAN
		);
		const c = resolveContainment(spans.map((sp, i) => ({ uid: `b${i}`, ...sp })));
		const out = packGeometry(spans, c);
		expect(out[0]).toMatchObject({ left: 0, width: 1, cols: 1 });
		expect(out[1]).toMatchObject({ left: 0, width: 1, cols: 1 });
	});

	it('never moves a start, and leaves a long-enough block untouched', () => {
		expect(floorToDrawable([{ start: 720, end: 735 }], MIN_SPAN)).toEqual([
			{ start: 720, end: 744 }
		]);
		expect(floorToDrawable([{ start: 720, end: 840 }], MIN_SPAN)).toEqual([
			{ start: 720, end: 840 }
		]);
		// A zero or negative floor is inert rather than destructive.
		expect(floorToDrawable([{ start: 720, end: 735 }], 0)).toEqual([{ start: 720, end: 735 }]);
		expect(floorToDrawable([{ start: 720, end: 735 }], -5)).toEqual([{ start: 720, end: 735 }]);
	});
});
