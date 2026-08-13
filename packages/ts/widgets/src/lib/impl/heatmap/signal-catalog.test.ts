import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import type { TrackerSignalDef } from '@pendi/types';
import { createSignalCatalogAsk, type ListTrackerSignals } from './signal-catalog.js';

const SIGNAL: TrackerSignalDef = {
	system: 'plan',
	metric: 'personalMin',
	label: 'Time for me',
	unit: 'min'
} as TrackerSignalDef;

/** A host port that counts, and answers with whatever it is told to. */
function host(answer: () => TrackerSignalDef[]) {
	let asks = 0;
	const list: ListTrackerSignals = async () => {
		asks++;
		return answer();
	};
	return {
		list,
		get asks() {
			return asks;
		}
	};
}

/** A host that refuses. */
function refusing() {
	let asks = 0;
	const list: ListTrackerSignals = async () => {
		asks++;
		throw new Error('offline');
	};
	return {
		list,
		get asks() {
			return asks;
		}
	};
}

describe('asking the host for the signal catalog', () => {
	it('asks once the editor is open, and reports what came back', async () => {
		const h = host(() => [SIGNAL]);
		const ask = createSignalCatalogAsk();
		expect(await ask(true, h.list)).toEqual([SIGNAL]);
		expect(h.asks).toBe(1);
	});

	it('asks nothing of a closed editor', async () => {
		const h = host(() => [SIGNAL]);
		const ask = createSignalCatalogAsk();
		expect(await ask(false, h.list)).toBe(null);
		expect(h.asks).toBe(0);
	});

	it('does not latch on a question it never got to ask', async () => {
		// A host may wire `listTrackerSignals` after the editor is already mounted;
		// skipping it while it was missing must not count as having asked.
		const h = host(() => [SIGNAL]);
		const ask = createSignalCatalogAsk();
		expect(await ask(true, undefined)).toBe(null);
		expect(await ask(false, h.list)).toBe(null);
		expect(h.asks).toBe(0);

		expect(await ask(true, h.list)).toEqual([SIGNAL]);
		expect(h.asks).toBe(1);
	});
});

// ── The bug this module exists for ──────────────────────────────────────────
// An empty catalog is a real answer. Told apart from "not asked yet" by the
// catalog alone it isn't one, and the editor's effect asked again, and again:
// a fresh `[]` is a new reference to the reactive graph even though it is the
// same emptiness, so the effect that assigned it re-ran and re-asked in a
// microtask chain that never yielded the main thread back.
describe('an empty catalog', () => {
	it('is an answer, not a reason to ask again', async () => {
		const h = host(() => []);
		const ask = createSignalCatalogAsk();

		expect(await ask(true, h.list)).toEqual([]);
		expect(await ask(true, h.list)).toBe(null);
		expect(await ask(true, h.list)).toBe(null);
		expect(h.asks).toBe(1);
	});

	it('is told apart from never having asked, which `[]` on its own cannot do', async () => {
		const ask = createSignalCatalogAsk();
		// Both of these leave an editor holding an empty catalog. Only one of them
		// is a state the editor should ever ask from again.
		expect(await ask(false, host(() => []).list)).toBe(null);
		expect(await ask(true, host(() => []).list)).toEqual([]);
	});

	it('settles the loop it used to spin', async () => {
		// The reactive graph, modelled as the loop Svelte actually runs: the effect
		// gets another turn for as long as it keeps changing what it assigned. If
		// emptiness is what says "ask", this never reaches the break; it only ever
		// stopped here because of the cap.
		const h = host(() => []);
		const ask = createSignalCatalogAsk();
		let catalog: TrackerSignalDef[] = [];
		let turns = 0;
		for (; turns < 100; turns++) {
			const before = catalog;
			const answer = await ask(true, h.list);
			if (answer !== null) catalog = answer;
			if (catalog === before) break; // nothing changed — the graph is at rest
		}
		expect(h.asks).toBe(1);
		expect(turns).toBeLessThan(3);
	});

	it('keeps the editor closed out of it: reopening does not re-ask', async () => {
		// The set of signals a host can compute is reference data — it cannot change
		// while somebody has this editor on screen — so a second open buys a
		// round-trip for an identical answer. A remount asks afresh; that is the
		// granularity at which a host's mode can actually have changed.
		const h = host(() => []);
		const ask = createSignalCatalogAsk();

		expect(await ask(true, h.list)).toEqual([]);
		expect(await ask(false, h.list)).toBe(null); // closed
		expect(await ask(true, h.list)).toBe(null); // opened again
		expect(h.asks).toBe(1);

		expect(await createSignalCatalogAsk()(true, h.list)).toEqual([]); // a new editor
		expect(h.asks).toBe(2);
	});
});

describe('a host that refuses', () => {
	it('has not answered, so the next open asks again', async () => {
		const h = refusing();
		const ask = createSignalCatalogAsk();
		expect(await ask(true, h.list)).toBe(null);
		expect(await ask(true, h.list)).toBe(null);
		expect(h.asks).toBe(2);
	});

	it('stops being asked the moment it answers, empty or not', async () => {
		let fail = true;
		let asks = 0;
		const list: ListTrackerSignals = async () => {
			asks++;
			if (fail) throw new Error('offline');
			return [];
		};
		const ask = createSignalCatalogAsk();
		expect(await ask(true, list)).toBe(null);
		fail = false;
		expect(await ask(true, list)).toEqual([]);
		expect(await ask(true, list)).toBe(null);
		expect(asks).toBe(2);
	});
});

describe('two runs in one turn', () => {
	it('only ask once — the latch is raised before the answer is awaited', async () => {
		// A host that rebuilds its context object gives this effect several runs in
		// the same turn. A latch set in `.then()` would let every one of them
		// through, since none of the answers have landed yet.
		const h = host(() => [SIGNAL]);
		const ask = createSignalCatalogAsk();
		const [a, b, c] = await Promise.all([ask(true, h.list), ask(true, h.list), ask(true, h.list)]);
		expect(h.asks).toBe(1);
		expect([a, b, c].filter((r) => r !== null)).toEqual([[SIGNAL]]);
	});
});

// The editor's own wiring. `@pendi/widgets` compiles Svelte for the server in
// tests, where `$effect` is a no-op, so the effect cannot be run here — but it
// can be read, and what matters is that the port is only ever reached through
// the asker above.
describe('the tracker editor', () => {
	const src = readFileSync('src/lib/impl/heatmap/config.svelte', 'utf8');

	it('never calls the signal port itself', () => {
		expect(src).toContain('createSignalCatalogAsk');
		expect(src).toContain('askForCatalog(open, list)');
		// `ctx.listTrackerSignals` may be READ (to pass along, and to know whether
		// the host has one) — never invoked, which is what put the ask outside the
		// latch's reach.
		expect(src).not.toMatch(/listTrackerSignals\s*\(/);
	});

	it('does not decide anything from how full the catalog is', () => {
		const at = src.indexOf('askForCatalog(open, list)');
		expect(at).toBeGreaterThan(-1);
		const start = src.lastIndexOf('$effect(', at);
		const body = src.slice(start, src.indexOf('\n\t});', at));
		expect(body).not.toMatch(/catalog\s*\./);
	});
});
