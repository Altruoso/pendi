import { describe, expect, it } from 'vitest';
import { DashboardStore } from './dashboards.svelte.js';

const TYPES: ReadonlySet<string> = new Set(['todos', 'tree', 'day-digest']);

/** A store on an empty MOBILE board (2 columns), which is the case every rule
 *  below is about — a 3-wide default and a gap are both only reachable there. */
function emptyMobileStore() {
	const store = new DashboardStore();
	store.init(TYPES);
	store.state.dashboards = [{ id: 'm', name: 'Home', type: 'mobile', widgets: [] }];
	store.state.activeId = 'm';
	return store;
}

const at = (store: DashboardStore, uid: string) => store.active.widgets.find((w) => w.uid === uid)!;

describe('add() placement', () => {
	it('fills the first gap rather than appending below the last row', () => {
		const store = emptyMobileStore();
		// A board with a hole at (1,0): the right half of the top row is free.
		const a = store.add('todos', 'tile'); // 1×1 at (0,0)
		const b = store.add('tree', 'wide'); // 2×1 — cannot fit beside a, so row 1
		expect(at(store, a)).toMatchObject({ x: 0, y: 0 });
		expect(at(store, b)).toMatchObject({ x: 0, y: 1 });

		// The hole at (1,0) is the first place a 1×1 fits. Before the fix this
		// landed at y=2 — below everything, off-screen on a phone.
		const c = store.add('todos', 'tile');
		expect(at(store, c)).toMatchObject({ x: 1, y: 0 });
	});

	it('appends below the last row when nothing fits in between', () => {
		const store = emptyMobileStore();
		store.add('tree', 'wide'); // fills row 0 entirely
		const b = store.add('tree', 'wide');
		expect(at(store, b)).toMatchObject({ x: 0, y: 1 });
	});

	it('clamps a span wider than the board instead of overflowing it', () => {
		const store = emptyMobileStore();
		// `panel` is 3 wide; a mobile board is 2 columns.
		const uid = store.add('day-digest', 'panel');
		const w = at(store, uid);
		expect(w.w).toBe(2);
		expect(w.x).toBe(0);
		// The size TOKEN is preserved — the widget still knows what it wanted, and
		// the same placement on a tablet/desktop board is unaffected.
		expect(w.size).toBe('panel');
	});

	it('never overlaps an existing widget', () => {
		const store = emptyMobileStore();
		const sizes = ['tile', 'wide', 'tall', 'tile', 'block', 'tile'] as const;
		for (const s of sizes) store.add('todos', s);
		const ws = store.active.widgets;
		for (let i = 0; i < ws.length; i++) {
			for (let j = i + 1; j < ws.length; j++) {
				const p = ws[i]!;
				const q = ws[j]!;
				const overlaps = p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
				expect(overlaps, `${p.size}@${p.x},${p.y} overlaps ${q.size}@${q.x},${q.y}`).toBe(false);
			}
		}
		// And every one of them is inside the board.
		for (const w of ws) expect(w.x + w.w).toBeLessThanOrEqual(2);
	});
});
