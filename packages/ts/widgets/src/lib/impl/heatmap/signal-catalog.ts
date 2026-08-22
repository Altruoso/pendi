// WHEN the tracker editor asks its host for the ambient-signal catalog.
//
// An EMPTY catalog is a real ANSWER — a host filters server-only signals out in
// local mode and can legitimately have none — so "asked, and there are none" has
// to be distinguishable from "not asked yet", and the catalog cannot tell them
// apart: it is `[]` in both cases. Hence a latch, set when the asking happens.
//
// GATING ON THE CATALOG INSTEAD HANGS THE TAB. An empty answer leaves
// `length === 0` true, and assigning a fresh `[]` to `$state` is a new reference
// to the reactive graph, so the effect re-runs, re-asks and re-assigns. Each turn
// is a microtask, and a microtask chain never yields to a timer, a paint or a
// keystroke.
//
// The latch lives here rather than in the component so the rule can be tested at
// all: this package's tests compile Svelte for the server, where `$effect` is a
// no-op.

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
 * One asker per editor. The latch it closes over is the editor's whole memory of
 * having asked, and it spans opening and closing: the set of signals a host can
 * compute does not change while somebody has the editor on screen. A REFUSAL is
 * not an answer and drops the latch, so the next open tries again.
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
