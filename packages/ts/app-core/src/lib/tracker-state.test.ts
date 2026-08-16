import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tracker } from '@pendi/types';
// The REAL error the client throws for a non-OK response, so what these tests
// hand the store is the shape the store will actually meet — `status` and all —
// rather than a stand-in that happens to satisfy whatever the code checks.
import { PendiApiError } from '@pendi/client';

/**
 * `trackerState.resolve` at the seam where a widget's stored tracker id meets a
 * server that no longer has it. (`tracker-deltas.test.ts` next door is about the
 * TAP path — that logging a day sends a delta rather than a lost update — and
 * says nothing about how a read FAILS.)
 *
 * `resolve` promises three answers: `undefined` while it is still resolving,
 * `null` when the tracker is missing or deleted, and the row otherwise — and the
 * Tracker widget (internally `heatmap`) branches on exactly that difference.
 * With an id configured, `undefined` draws a pulsing placeholder
 * (`heatmap.widget.svelte:455`) while `null` falls through to the warm, tappable
 * "Set up a tracker" invitation that opens the picker (`:462`, whose own comment
 * already reads "Unconfigured or deleted").
 *
 * So a Tracker widget pointing at a deleted tracker used to pulse forever, and
 * now lands on the invitation — the same shape of win as the media-comparison
 * page's `null` branch: a UI branch that was written but unreachable. Settling
 * also stops the dead request being re-issued on every re-render, which is the
 * lesser half.
 *
 * That render is the ONLY place the two answers differ. Every other caller
 * collapses them — `trackers-section.svelte` falls back with `?? raw`,
 * `start-comparison-modal.svelte` tests truthiness, and the heatmap's own editor
 * and config surfaces reach through `?.` — which is why the distinction is
 * pinned here, on the store that decides it.
 *
 * A deleted tracker is a 404 (`tracker.controller.ts` throws `NotFoundException`
 * when the row is gone). Everything else that can reject is a FAILURE and must
 * stay uncached — caching `null` for a 5xx or a lost connection would blank a
 * heatmap whose tracker is perfectly fine.
 *
 * Plugin-free vitest, so `$state` is the identity and the singleton deps are
 * mocked — the `tracker-deltas.test.ts` pattern.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		getTracker: vi.fn<(id: string) => Promise<Tracker | null>>()
	};
});

class ServerRequiredError extends Error {}

vi.mock('./api.js', () => ({
	ServerRequiredError,
	api: { getTracker: (id: string) => h.getTracker(id) }
}));

const ID = 'tr1';

const tracker = (): Tracker =>
	({
		id: ID,
		name: 'Water',
		source: 'manual',
		createdAt: '2026-08-01T00:00:00.000Z',
		data: { counts: {} }
	}) as Tracker;

/** A fresh module per test — `trackerState` is a singleton holding its own cache. */
async function freshStore() {
	vi.resetModules();
	const { trackerState } = await import('./tracker-state.svelte.js');
	return trackerState;
}

beforeEach(() => {
	vi.clearAllMocks();
	h.getTracker.mockResolvedValue(tracker());
});

describe('resolving one tracker', () => {
	/** The third state, and the one that makes the other two mean something: the
	 *  same call that answers `null` for a 404 and stays `undefined` on a failure
	 *  does hand back the row when the server has it. */
	it('settles with the tracker when the server has it, and asks once', async () => {
		const store = await freshStore();

		expect(store.resolve(ID)).toBeUndefined();
		await vi.waitFor(() => expect(store.resolve(ID)?.name).toBe('Water'));

		store.resolve(ID);
		expect(h.getTracker).toHaveBeenCalledTimes(1);
	});

	it('settles as null for a 404, so a deleted tracker is not re-read forever', async () => {
		const store = await freshStore();
		h.getTracker.mockRejectedValue(
			new PendiApiError(404, 'Pendi API 404 Not Found for /tracker/tr1', {
				detail: 'Tracker not found'
			})
		);

		store.resolve(ID);
		await vi.waitFor(() => expect(store.resolve(ID)).toBeNull());

		// And that is the ANSWER, not a gap: re-reading it asks nobody.
		store.resolve(ID);
		expect(h.getTracker).toHaveBeenCalledTimes(1);
	});

	/**
	 * The other half of the same rule, and the one a fix keyed on the error CLASS
	 * rather than on its status would get wrong: a 5xx is the same
	 * `PendiApiError`, and it means the read failed, not that the tracker was
	 * deleted.
	 *
	 * The retry is what proves the entry stayed uncached. `#inflight` is only
	 * cleared in the `finally`, so a second request cannot go out until the first
	 * has settled — and a cached answer would short-circuit `resolve` before it
	 * ever asked again.
	 */
	it('leaves a 5xx uncached, so a later read retries instead of blanking the widget', async () => {
		const store = await freshStore();
		h.getTracker.mockRejectedValue(
			new PendiApiError(503, 'Pendi API 503 Service Unavailable for /tracker/tr1')
		);

		store.resolve(ID);
		await vi.waitFor(() => {
			expect(store.resolve(ID)).toBeUndefined();
			expect(h.getTracker).toHaveBeenCalledTimes(2);
		});
	});

	/** Offline is not deleted either. This is the shape a failed `fetch` actually
	 *  throws, and it carries no status at all. */
	it('leaves a network failure uncached', async () => {
		const store = await freshStore();
		h.getTracker.mockRejectedValue(new TypeError('Failed to fetch'));

		store.resolve(ID);
		await vi.waitFor(() => {
			expect(store.resolve(ID)).toBeUndefined();
			expect(h.getTracker).toHaveBeenCalledTimes(2);
		});
	});
});
