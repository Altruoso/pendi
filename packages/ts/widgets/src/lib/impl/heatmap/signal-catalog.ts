// WHEN the tracker editor asks its host for the ambient-signal catalog.
//
// The catalog is reference data — WHICH signals Pendi can compute at all — so
// the editor asks for it once and keeps the answer. The subtlety this module
// exists for is that an EMPTY catalog is a real ANSWER: a host filters
// server-only signals out in local mode and can legitimately have none to
// offer, so "asked, and there are none" has to be distinguishable from "not
// asked yet". The catalog cannot tell those apart — it is `[]` in both cases —
// so the question is answered by a latch that is set when the asking happens.
//
// Reading it off the catalog instead was not merely imprecise, it hung the tab.
// The editor's effect asked whenever `catalog.length === 0`; an empty answer
// left that condition true, and assigning a fresh `[]` to `$state` is still a
// NEW reference to the reactive graph, so the effect re-ran, re-asked and
// re-assigned. Every turn of that is a microtask, and a microtask chain never
// yields — no timer, no paint, no keystroke got a turn again.
//
// The latch lives here rather than in the component so the rule can be tested
// where the component cannot be: this package's tests compile Svelte for the
// server, where `$effect` is a no-op.

import type { TrackerSignalDef } from '@pendi/types';

/** The optional host port this decides whether to call. */
export type ListTrackerSignals = () => Promise<TrackerSignalDef[]>;

/**
 * Ask the host for its signal catalog, at most once.
 *
 * Returns the catalog when it asked and was answered — INCLUDING an empty one,
 * which is an answer and replaces nothing else — or `null` when it did not ask
 * (the editor is closed, the host offers no port, or the answer is already in).
 */
export type AskForSignalCatalog = (
	open: boolean,
	list: ListTrackerSignals | undefined
) => Promise<TrackerSignalDef[] | null>;

/**
 * One asker per editor. The latch it closes over is the editor's whole memory
 * of having asked, so it spans opening and closing: the set of signals a host
 * can compute doesn't change while somebody has the editor on screen, and
 * re-asking on every open would buy a round-trip for an identical list. A
 * REFUSAL is not an answer and drops the latch, so the next open tries again —
 * which is what the unguarded version did too, and the only part of it worth
 * keeping.
 */
export function createSignalCatalogAsk(): AskForSignalCatalog {
	let asked = false;

	return async (open, list) => {
		if (!open || asked || !list) return null;
		// Raised BEFORE the await: a host that rebuilds its context object can run
		// this twice in one turn, and only the first of those may ask.
		asked = true;
		try {
			return await list();
		} catch {
			asked = false;
			return null;
		}
	};
}
