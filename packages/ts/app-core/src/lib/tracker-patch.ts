import type { Tracker, UpdateTrackerRequest } from '@pendi/types';

/**
 * Apply a wire patch to a cached tracker with the SERVER's own merge semantics.
 *
 * Absent leaves the stored value — that part is just a spread. The CLEARS are
 * what a spread gets wrong: `null` means the person TOOK THE FIELD OFF, and
 * writing that null into a {@link Tracker} leaves a row the schema rejects and
 * the readers misread. All three nullable fields are the same shape of harm:
 *
 * - **`target`** — every reader asks whether a goal is SET, and a null is not
 *   absent. `memberCriterion` gates on `t.target !== undefined` before falling
 *   back to a comparison's shared default, so a leftover null reads as "goal set"
 *   and refuses the fallback that a real absence takes. The person who just
 *   cleared their own goal silently loses the group's.
 * - **`unit`** — worse, because `sameUnit`/`memberCriterion` reach for
 *   `u.trim()` the moment a unit is not `undefined`. A stored `null` does not
 *   mislabel a chart, it THROWS on the way to drawing one.
 * - **`signal`** — "stop deriving this, I'll log it myself". The readers here
 *   are forgiving, because they all ask `!t.signal` and a null is falsy, so a
 *   leftover one behaves like an absence right up until something re-parses the
 *   row: {@link Tracker} types the field as an optional object, so a cached null
 *   is a tracker that has stopped being a `Tracker`. The server, meanwhile,
 *   erases the key outright (`signal = NONE`), so a cache that stored the null
 *   would be describing a row that does not exist anywhere.
 *
 * Deleting the key is what "no goal", "no unit" and "not derived" have always
 * looked like everywhere else, so that is what a clear does here.
 *
 * **A key spelled with `undefined` in it is still "I didn't touch this."** The
 * payload builders spread optional fields, so a patch can carry a key whose
 * value is `undefined` — and `JSON.stringify` drops it before the request leaves
 * the browser, which means the SERVER never hears it and the stored value
 * survives. A spread wrote that undefined into the cached row anyway, so the row
 * on screen and the row in the database disagreed until something refetched.
 * Skipping it is what keeps the two saying the same thing. The tracker editor
 * used to reach the server this way for `signal` and no longer does — it sends
 * an explicit `null` now, which is a REMOVAL — and keeping the two spellings
 * apart is exactly this function's job, because they are the two answers that
 * look alike in TypeScript and mean opposite things on the wire.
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
