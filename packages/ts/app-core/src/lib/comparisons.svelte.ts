// Tracker comparisons: one named metric two friends — or a circle — agreed to
// watch side by side. Every participant binds ONE of their own trackers, so the
// only series that leaves an account is the one its owner picked.
//
// Same idiom as tracker-state.svelte.ts: a SvelteMap cache (anything reading in
// a `$derived` re-renders the instant a refetch lands) + a lazily-loaded list.
// Writes are NOT optimistic — every mutation here is a consent act (accepting,
// binding, leaving) whose real answer is the server's row, and guessing at one
// would show somebody as "in" before they were. The exception is `leave`, which
// drops the row locally first because the page navigates away from it.
//
// `comparison.changed` is what makes an open chart live. The event is coarse by
// design (see RealtimeEvent) — membership, settings and "someone logged" all
// arrive as the same id — so the response is the same either way: refetch every
// cached window for that comparison, then reconcile the entity itself.
//
// The pure readings over a comparison (whose row is whose, who is in, which
// comparisons belong to a relationship, what color a line takes) live next door
// in comparison-view.ts, where this package's plugin-free vitest can reach them.
import { SvelteMap } from 'svelte/reactivity';
import type {
	BindComparisonTrackerRequest,
	ComparisonSeriesResponse,
	CreateComparisonRequest,
	InviteToComparisonRequest,
	TrackerComparison,
	UpdateComparisonRequest
} from '@pendi/types';
import { api, ServerRequiredError } from './api.js';
import { connectLive, onLive } from './live.js';

/** How long a burst of live events is allowed to coalesce before the entity is
 *  re-read. The SERIES refetch is not debounced — that one is the live graph. */
const SYNC_DEBOUNCE_MS = 400;

// ── The store ────────────────────────────────────────────────────────────────

class ComparisonsStore {
	#list = $state<TrackerComparison[] | undefined>(undefined);
	#listLoading = false;
	#cache = new SvelteMap<string, TrackerComparison | null>();
	#inflight = new Set<string>();
	/** Keyed `id|from|to`, mirroring tracker-state's series cache. */
	#series = new SvelteMap<string, ComparisonSeriesResponse | null>();
	#seriesInflight = new Set<string>();
	#started = false;
	#unsubs: Array<() => void> = [];
	#syncTimers = new Map<string, ReturnType<typeof setTimeout>>();

	/** Open the live wiring (idempotent, app-lifetime — several pages call it). */
	start(): void {
		if (this.#started) return;
		this.#started = true;
		connectLive();
		this.#unsubs.push(onLive('comparison.changed', (ev) => this.#onChanged(ev.comparisonId)));
	}

	/** The comparisons the viewer takes part in, pending ones included.
	 *  `undefined` while the first load is in flight. Reactive. */
	list(): TrackerComparison[] | undefined {
		if (this.#list === undefined && !this.#listLoading) {
			this.#listLoading = true;
			void (async () => {
				try {
					const rows: TrackerComparison[] = await api.listTrackerComparisons();
					this.#list = rows;
					for (const c of rows) this.#cache.set(c.id, c);
				} catch {
					// No comparison backend in this mode (or a blip): an empty list is a
					// calm empty section, never an error screen.
					this.#list = [];
				} finally {
					this.#listLoading = false;
				}
			})();
		}
		return this.#list;
	}

	/** One comparison — `undefined` while resolving, `null` when it is gone (or
	 *  the viewer is no longer in it). Safe inside a `$derived`. */
	get(id: string): TrackerComparison | null | undefined {
		if (this.#cache.has(id)) return this.#cache.get(id);
		if (!this.#inflight.has(id)) {
			this.#inflight.add(id);
			void (async () => {
				try {
					this.#cache.set(id, await api.getTrackerComparison(id));
				} catch (err) {
					// Leave a transient failure uncached so a later read retries; only a
					// mode with no server at all is a settled "there is nothing here".
					if (err instanceof ServerRequiredError) this.#cache.set(id, null);
				} finally {
					this.#inflight.delete(id);
				}
			})();
		}
		return this.#cache.get(id);
	}

	/** The chart payload for [from,to] — reactive, cached and deduped, so a card
	 *  and the full view over the same window share one fetch. `undefined` while
	 *  loading. Safe inside a `$derived`. */
	series(id: string, from: string, to: string): ComparisonSeriesResponse | null | undefined {
		const key = `${id}|${from}|${to}`;
		if (this.#series.has(key)) return this.#series.get(key);
		if (!this.#seriesInflight.has(key)) void this.#fetchSeries(key);
		return this.#series.get(key);
	}

	async #fetchSeries(key: string): Promise<void> {
		if (this.#seriesInflight.has(key)) return;
		this.#seriesInflight.add(key);
		const [id, from, to] = key.split('|');
		try {
			const tz = new Date().getTimezoneOffset();
			const res = await api.getTrackerComparisonSeries(id, from, to, tz);
			this.#series.set(key, res);
			// The response embeds the comparison, so a live chart keeps the member
			// list and the shared goal current for free — no second request.
			this.#absorb(res.comparison);
		} catch (err) {
			if (err instanceof ServerRequiredError) this.#series.set(key, null);
		} finally {
			this.#seriesInflight.delete(key);
		}
	}

	/** Put a freshly-read comparison into both caches. */
	#absorb(c: TrackerComparison): void {
		this.#cache.set(c.id, c);
		if (this.#list === undefined) return;
		this.#list = this.#list.some((x) => x.id === c.id)
			? this.#list.map((x) => (x.id === c.id ? c : x))
			: [...this.#list, c];
	}

	/** Forget a comparison the viewer is no longer part of. */
	#forget(id: string): void {
		this.#cache.set(id, null);
		if (this.#list !== undefined) this.#list = this.#list.filter((c) => c.id !== id);
		for (const key of [...this.#series.keys()]) {
			if (key.startsWith(`${id}|`)) this.#series.delete(key);
		}
	}

	#onChanged(id: string): void {
		// The graph first: every window anyone currently has open refetches now,
		// undebounced, because that IS the live update someone is watching.
		for (const key of [...this.#series.keys()]) {
			if (key.startsWith(`${id}|`)) void this.#fetchSeries(key);
		}
		// Then reconcile the entity itself, coalescing a burst.
		clearTimeout(this.#syncTimers.get(id));
		this.#syncTimers.set(
			id,
			setTimeout(() => {
				this.#syncTimers.delete(id);
				void this.#sync(id);
			}, SYNC_DEBOUNCE_MS)
		);
	}

	async #sync(id: string): Promise<void> {
		try {
			this.#absorb(await api.getTrackerComparison(id));
		} catch {
			// Either we were removed from it (or it was deleted), or the request
			// blipped. The list is authoritative about what we are still in, so ask
			// it rather than guessing which of the two happened.
			await this.refreshList();
		}
	}

	/** Re-read the list from the server (also re-primes every entity cache). */
	async refreshList(): Promise<void> {
		try {
			const rows: TrackerComparison[] = await api.listTrackerComparisons();
			const live = new Set(rows.map((c) => c.id));
			for (const c of rows) this.#cache.set(c.id, c);
			// Anything we held that the server no longer lists is gone for us.
			for (const id of [...this.#cache.keys()]) if (!live.has(id)) this.#forget(id);
			this.#list = rows;
		} catch {
			/* transient — the next event or action retries */
		}
	}

	// ── Mutations ──────────────────────────────────────────────────────────────

	async create(input: CreateComparisonRequest): Promise<TrackerComparison> {
		const c = await api.createTrackerComparison(input);
		this.#absorb(c);
		return c;
	}

	async update(id: string, patch: UpdateComparisonRequest): Promise<TrackerComparison> {
		const c = await api.updateTrackerComparison(id, patch);
		this.#absorb(c);
		// The shared goal draws a line across the chart and the unit labels its
		// axis, so every open window has to be re-read, not just the entity.
		this.#invalidateSeries(id);
		return c;
	}

	async remove(id: string): Promise<void> {
		await api.deleteTrackerComparison(id);
		this.#forget(id);
	}

	/** Accept an offer by naming which of YOUR trackers counts here — the two are
	 *  one act, because an acceptance without a series is not consent to
	 *  anything. */
	async accept(id: string, input: BindComparisonTrackerRequest): Promise<TrackerComparison> {
		const c = await api.acceptTrackerComparison(id, input);
		this.#absorb(c);
		this.#invalidateSeries(id);
		return c;
	}

	async decline(id: string): Promise<void> {
		await api.declineTrackerComparison(id);
		this.#forget(id);
	}

	async leave(id: string): Promise<void> {
		// Dropped locally first: the page that calls this navigates away from a
		// comparison the viewer is no longer in, and a row that lingers behind the
		// transition reads as "that didn't work".
		this.#forget(id);
		try {
			await api.leaveTrackerComparison(id);
		} catch {
			// Put it back rather than pretend — a failed leave that looks like a
			// success is the one outcome nobody can act on.
			await this.refreshList();
			throw new Error('leave failed');
		}
	}

	/** Swap which of your trackers is bound. Same shape as accepting, because it
	 *  is the same statement made twice. */
	async bind(id: string, input: BindComparisonTrackerRequest): Promise<TrackerComparison> {
		const c = await api.bindTrackerComparisonTracker(id, input);
		this.#absorb(c);
		this.#invalidateSeries(id);
		return c;
	}

	async invite(id: string, input: InviteToComparisonRequest): Promise<TrackerComparison> {
		const c = await api.inviteToTrackerComparison(id, input);
		this.#absorb(c);
		return c;
	}

	#invalidateSeries(id: string): void {
		for (const key of [...this.#series.keys()]) {
			if (key.startsWith(`${id}|`)) this.#series.delete(key);
		}
	}
}

export const comparisons = new ComparisonsStore();
