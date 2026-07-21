import { describe, expect, it } from 'vitest';
import {
	packContained,
	packGeometry,
	resolveContainment,
	type ContainableItem
} from './containment.js';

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
});
