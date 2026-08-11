import type { Tracker, UpdateTrackerRequest } from '@pendi/types';

/**
 * Apply a wire patch to a cached tracker with the SERVER's own merge semantics.
 *
 * Absent leaves the stored value — that part is just a spread. The CLEARS are
 * what a spread gets wrong: `null` means the person TOOK THE FIELD OFF, and
 * writing that null into a {@link Tracker} leaves a row the schema rejects and
 * the readers misread. Both nullable fields are the same shape of harm:
 *
 * - **`target`** — every reader asks whether a goal is SET, and a null is not
 *   absent. `memberCriterion` gates on `t.target !== undefined` before falling
 *   back to a comparison's shared default, so a leftover null reads as "goal set"
 *   and refuses the fallback that a real absence takes. The person who just
 *   cleared their own goal silently loses the group's.
 * - **`unit`** — worse, because `sameUnit`/`memberCriterion` reach for
 *   `u.trim()` the moment a unit is not `undefined`. A stored `null` does not
 *   mislabel a chart, it THROWS on the way to drawing one.
 *
 * Deleting the key is what "no goal" and "no unit" have always looked like
 * everywhere else, so that is what a clear does here.
 *
 * **A key spelled with `undefined` in it is still "I didn't touch this."** The
 * payload builders spread optional fields, so `{ signal: undefined }` rides
 * along on any patch from a self-logged tracker — and `JSON.stringify` drops it
 * before the request leaves the browser, which means the SERVER never hears it
 * and the stored value survives. A spread wrote that undefined into the cached
 * row anyway, so the row on screen and the row in the database disagreed until
 * something refetched. Skipping it is what keeps the two saying the same thing.
 * ({@link applyTodoPatch} is the same function for the same reason.)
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
	const next: Tracker = { ...t };
	const row = next as Record<string, unknown>;
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) continue;
		if (value === null) delete row[key];
		else row[key] = value;
	}
	return next;
}
