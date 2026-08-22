import type { Tracker, UpdateTrackerRequest } from '@pendi/types';

/**
 * Apply a wire patch to a cached tracker with the SERVER's own merge semantics —
 * the whole of the store's agreement with the server about what a patch means,
 * in a plain module so it is testable without a rune compiler in the way.
 * ({@link applyTodoPatch} is the same function for the same reason.)
 *
 * **`undefined` and `null` look alike in TypeScript and are opposite answers on
 * the wire, and telling them apart is this function's job.**
 *
 * `undefined` is "I didn't touch this": the payload builders spread optional
 * fields, and `JSON.stringify` drops such a key before the request leaves the
 * browser, so the server never hears it and the stored value survives. A spread
 * writes it into the cached row anyway, and the row on screen then disagrees
 * with the row in the database until something refetches.
 *
 * `null` is a REMOVAL, and the key is DELETED rather than set — which is what
 * "no goal", "no unit" and "not derived" look like everywhere else. A stored null
 * is a row {@link Tracker} does not describe, and each nullable field misreads it
 * differently: `memberCriterion` gates on `target !== undefined`, so a null reads
 * as "goal set" and refuses the shared default a real absence takes; `sameUnit`
 * reaches for `u.trim()` on any non-undefined unit and THROWS; a null `signal` is
 * merely falsy until something re-parses the row, and the server erases that key
 * outright, so the cache would describe a row that exists nowhere.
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
