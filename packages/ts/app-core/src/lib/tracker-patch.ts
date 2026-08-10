import type { Tracker, UpdateTrackerRequest } from '@pendi/types';

/**
 * Apply a wire patch to a cached tracker with the SERVER's own merge semantics.
 *
 * An absent key leaves the stored value — that part is just a spread. `target`
 * is the one that isn't: `null` means the user CLEARED the daily goal, and a
 * plain spread would write that null into a `Tracker`, whose `target` is a
 * number or nothing at all. The optimistic row would then disagree with the row
 * the server sends back, and every reader that asks whether a goal is set with
 * `t.target !== undefined` before falling back to a shared default —
 * `memberCriterion` is exactly that shape — would read the cleared goal as
 * still set and refuse the fallback a real absence takes. Deleting the key is
 * what "no goal" has always looked like everywhere else.
 *
 * A pure function in a plain module rather than a helper inside
 * `tracker-state.svelte.ts`: this is the whole of the store's agreement with
 * the server about what a patch means, and it is worth testing without a rune
 * compiler in the way.
 */
export function applyTrackerPatch(
	t: Tracker,
	patch: Partial<Tracker> | UpdateTrackerRequest
): Tracker {
	const { target, ...rest } = patch;
	const next = { ...t, ...rest } as Tracker;
	if (target === null) delete next.target;
	else if (target !== undefined) next.target = target;
	return next;
}
