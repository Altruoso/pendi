// Tracker comparisons: one named metric two friends — or a circle — agreed to
// watch side by side. docs/COMPARISONS.md is the doc of record; the pure
// readings over a comparison live in comparison-view.ts, where this package's
// plugin-free vitest can reach them.
//
// Writes are NOT optimistic — every mutation here is a consent act whose real
// answer is the server's row, and guessing at one would show somebody as "in"
// before they were. `leave` is the exception, because the page navigates away.
//
// `comparison.changed` is coarse by design (see RealtimeEvent): membership,
// settings and "someone logged" all arrive as the same id, so the response is
// the same either way.
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { toast } from 'svelte-sonner';
import type {
	AcceptComparisonRequest,
	BindComparisonTrackerRequest,
	ComparisonSeriesResponse,
	CreateComparisonRequest,
	InviteToComparisonRequest,
	TrackerComparison,
	UpdateComparisonRequest
} from '@pendi/types';
import { api, ServerRequiredError } from './api.js';
import { isGone } from './api-errors.js';
import { auth } from './auth.svelte.js';
import { contributingIds, newlyComparing, reconcileList } from './comparison-view.js';
import { connectLive, onLive } from './live.js';

/** How long a burst of live events is allowed to coalesce before the entity is
 *  re-read. The SERIES refetch is not debounced — that one is the live graph. */
const SYNC_DEBOUNCE_MS = 400;

class ComparisonsStore {
	#list = $state<TrackerComparison[] | undefined>(undefined);
	/** Started-once marker for the lazy first read; the dedupe itself is
	 *  `#listRefreshing`, which both paths share. */
	#listStarted = false;
	#cache = new SvelteMap<string, TrackerComparison | null>();
	#inflight = new Set<string>();
	/** Keyed `id|from|to`, mirroring tracker-state's series cache. */
	#series = new SvelteMap<string, ComparisonSeriesResponse | null>();
	#seriesInflight = new Set<string>();
	/** Windows whose refetch was asked for WHILE one was in flight, from either
	 *  direction that can want one: a live event, and `#bumpGen`, which condemns
	 *  the running request and so owes the window a replacement. */
	#seriesDirty = new Set<string>();
	/** Windows whose read has FINISHED, however it finished. Reactive, because
	 *  without it a failed window is indistinguishable from one still loading and
	 *  the chart holds its skeleton over a request that is never coming back. */
	#seriesSettled = new SvelteSet<string>();
	/**
	 * Per-comparison generation, bumped whenever what we hold for it is thrown
	 * away. Every request captures it before it goes out and re-checks it after, so
	 * a response already in flight cannot write back state the user has moved past
	 * — what stops a left comparison being resurrected by its own pending sync.
	 */
	#generation = new Map<string, number>();
	/**
	 * Members already known to be contributing, keyed `comparisonId|userId`. UNION
	 * only while a comparison is held, so an out-of-order response cannot take
	 * somebody back out of it; swept by prefix in `#forget`.
	 */
	#announced = new Set<string>();
	#listRefreshing = false;
	#listRefreshDirty = false;
	#started = false;
	#unsubs: Array<() => void> = [];
	#syncTimers = new Map<string, ReturnType<typeof setTimeout>>();

	#gen(id: string): number {
		return this.#generation.get(id) ?? 0;
	}

	/**
	 * Move a comparison past whatever we hold for it — and **owe every read already
	 * in flight for it a replacement.**
	 *
	 * That second half is why this is a method and not a `+ 1`. A bump CONDEMNS an
	 * in-flight request: it lands, fails the `gen !==` guard, writes no answer, and
	 * its `finally` cannot settle it either. Without queueing, whoever bumped has
	 * silently taken a window's only request away and left an unexplained blank
	 * with nothing to ask again. `#forget` is the one caller that owes nothing, and
	 * it clears `#seriesDirty` afterwards to cancel what this queued.
	 */
	#bumpGen(id: string): void {
		this.#generation.set(id, this.#gen(id) + 1);
		for (const key of this.#seriesInflight) {
			if (key.startsWith(`${id}|`)) this.#seriesDirty.add(key);
		}
	}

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
		// The first load IS a refresh — same request, same guard, same dedupe — so it
		// cannot race itself.
		if (this.#list === undefined && !this.#listStarted) {
			this.#listStarted = true;
			void this.refreshList();
		}
		return this.#list;
	}

	/** One comparison — `undefined` while resolving, `null` when it is gone (or
	 *  the viewer is no longer in it). Safe inside a `$derived`. */
	get(id: string): TrackerComparison | null | undefined {
		if (this.#cache.has(id)) return this.#cache.get(id);
		if (!this.#inflight.has(id)) {
			this.#inflight.add(id);
			const gen = this.#gen(id);
			void (async () => {
				try {
					const c = await api.getTrackerComparison(id);
					// Same resurrection guard as everywhere else: a read that was already
					// in flight when the user stepped out must not put the row back.
					if (gen === this.#gen(id)) this.#cache.set(id, c);
				} catch (err) {
					// **Two settled ways for there to be nothing here; everything else is a
					// FAILURE that stays uncached so a later read retries.** A 404 — the
					// server's one answer for deleted, declined, left, and a lapsed friendship
					// — where `null` is what makes the page say "Not here anymore" instead of
					// spinning forever. And a mode with no comparison backend. Neither is
					// offline, a 5xx or a blip: caching `null` for one of those would announce
					// a comparison as ended because the train went into a tunnel.
					if ((err instanceof ServerRequiredError || isGone(err)) && gen === this.#gen(id))
						this.#cache.set(id, null);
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
		// The settled marker earns its place twice:
		//
		//  1. **It stops a re-render re-firing a dead endpoint.** A read that failed
		//     with anything but a `ServerRequiredError` writes nothing, so the
		//     surface sees `undefined` either way and would ask forever.
		//  2. **It lets a WRITE restart a failed read.** `#invalidateSeries` clears
		//     it and fetches nothing itself, so this line is what turns an
		//     invalidation into the next read.
		if (!this.#seriesSettled.has(key) && !this.#seriesInflight.has(key))
			void this.#fetchSeries(key);
		return this.#series.get(key);
	}

	/** Whether the read for ONE window has finished, however it finished. The
	 *  invariant every site here keeps: **a settled window with no cached answer
	 *  means that read failed.** */
	seriesSettled(id: string, from: string, to: string): boolean {
		return this.#seriesSettled.has(`${id}|${from}|${to}`);
	}

	/**
	 * Ask for the chart again after a failed read. Awaited, so a caller can show
	 * that something is happening.
	 *
	 * It takes the COMPARISON rather than one window, because a surface draws two
	 * at once and a person pressing "Try again" is asking for the surface to work.
	 * A window still in FLIGHT is re-issued too, by the bump: it has no marker to
	 * be found by, and the bump has just condemned the request it had.
	 *
	 * **The markers STAY, and that is the whole difference from
	 * `#invalidateSeries`.** The failure notice is rendered FROM `seriesSettled`,
	 * so clearing it would unmount the notice — and with it the button being
	 * pressed — the instant the retry began. The cached ANSWERS stay for the
	 * matching reason: a settled window with no answer is what a surface here
	 * calls a failure, so blanking a good one makes a healthy read read as a
	 * failed one.
	 */
	async retrySeries(id: string): Promise<void> {
		// BEFORE the bump, so this half is decided by what was finished when the
		// person pressed the button rather than by what the bump has since queued. A
		// window can be in both halves — the markers stay through a retry — and
		// arriving twice costs one request, since `#fetchSeries` dedupes on flight.
		const keys = [...this.#seriesSettled].filter((k) => k.startsWith(`${id}|`));
		this.#bumpGen(id);
		await Promise.all(keys.map((k) => this.#fetchSeries(k)));
	}

	async #fetchSeries(key: string): Promise<void> {
		// A refetch asked for while one is in flight must be QUEUED, never dropped.
		// Dropping it loses the log that asked for it: the running request resolves
		// with pre-event data and nothing re-triggers, so a burst of logs in a circle
		// silently misses its tail until some unrelated event arrives.
		if (this.#seriesInflight.has(key)) {
			this.#seriesDirty.add(key);
			return;
		}
		this.#seriesInflight.add(key);
		const [id, from, to] = key.split('|');
		const gen = this.#gen(id);
		try {
			const tz = new Date().getTimezoneOffset();
			const res = await api.getTrackerComparisonSeries(id, from, to, tz);
			// Dropped or invalidated while this was in flight — this answer is about
			// a state the user has already left behind.
			if (gen !== this.#gen(id)) return;
			this.#series.set(key, res);
			// The response embeds the comparison, so a live chart keeps the member
			// list and the shared goal current for free — no second request.
			this.#absorb(res.comparison, gen);
		} catch (err) {
			// A mode with no comparison backend is a settled "nothing to draw here". It
			// is NOT the sentence for a 404: caching `null` there would tell the chart
			// there were no logs in the window, which is a different statement.
			if (err instanceof ServerRequiredError && gen === this.#gen(id)) this.#series.set(key, null);
			// A 404 means the comparison is gone for this viewer, and the ENTITY cache
			// can easily be older than that, since nothing re-reads it without a live
			// event. So ask the LIST, which is authoritative about what the viewer is
			// still in: it either forgets the comparison, and the page says "Not here
			// anymore" instead of blaming the chart, or leaves it standing and the
			// failure notice is then the true thing to say.
			//
			// It cannot loop: `refreshList` is deduped, and the marker set below stops
			// this window asking again.
			else if (isGone(err)) void this.refreshList();
		} finally {
			this.#seriesInflight.delete(key);
			// A queued refetch supersedes this answer, so the marker is left to the
			// run that actually replaces it. Settling here would flash the failure
			// notice under a request already on its way out.
			if (this.#seriesDirty.delete(key)) void this.#fetchSeries(key);
			// Only when this answer is still about the current state: a read whose
			// generation moved on says nothing about whether the CURRENT one settled.
			else if (gen === this.#gen(id)) this.#seriesSettled.add(key);
		}
	}

	/** Put a freshly-read comparison into both caches. `gen` is the generation
	 *  captured BEFORE the request that produced it; pass it for anything that
	 *  travelled over the network, and omit it only for a value the caller just
	 *  produced synchronously from a user's own action. */
	#absorb(c: TrackerComparison, gen?: number): void {
		if (gen !== undefined && gen !== this.#gen(c.id)) return;
		// No `gen` means the caller just produced this from the user's own action,
		// so it supersedes anything already in flight — including a whole-list read
		// that predates it and would otherwise delete a just-created comparison.
		if (gen === undefined) this.#bumpGen(c.id);
		this.#announceUpgrades(c);
		this.#cache.set(c.id, c);
		if (this.#list === undefined) return;
		this.#list = this.#list.some((x) => x.id === c.id)
			? this.#list.map((x) => (x.id === c.id ? c : x))
			: [...this.#list, c];
	}

	/** Forget a comparison the viewer is no longer part of.
	 *
	 *  Bumping the generation is the load-bearing half. Without it a `#sync` already
	 *  scheduled by a live event resolves just after "Stop watching" — the server
	 *  has not processed the leave yet, so it hands the row back, `#absorb` re-adds
	 *  it, and nothing is left to correct it, because the viewer no longer receives
	 *  its events. */
	#forget(id: string): void {
		this.#bumpGen(id);
		clearTimeout(this.#syncTimers.get(id));
		this.#syncTimers.delete(id);
		this.#cache.set(id, null);
		if (this.#list !== undefined) this.#list = this.#list.filter((c) => c.id !== id);
		for (const key of [...this.#series.keys()]) {
			if (key.startsWith(`${id}|`)) this.#series.delete(key);
		}
		// The markers go with the answers they describe, or their invariant ("settled
		// with no answer means the read failed") would say a comparison nobody is in
		// any more had failed to load.
		for (const key of [...this.#seriesSettled]) {
			if (key.startsWith(`${id}|`)) this.#seriesSettled.delete(key);
		}
		// Nothing to re-run for a comparison we are no longer in.
		for (const key of [...this.#seriesDirty]) {
			if (key.startsWith(`${id}|`)) this.#seriesDirty.delete(key);
		}
		// If the viewer is offered this one again it arrives fresh, and who is
		// contributing THEN is a different arrangement from the one this remembered.
		for (const key of [...this.#announced]) {
			if (key.startsWith(`${id}|`)) this.#announced.delete(key);
		}
	}

	#onChanged(id: string): void {
		// The graph first, undebounced, because that IS the live update someone is
		// watching. The SETTLED windows are in the set as well as the cached ones:
		// a window whose read failed holds no answer, so `#series` does not know
		// about it — and an event arriving is evidence the server is reachable
		// again, which is exactly when a failed read is worth repeating.
		for (const key of new Set([...this.#series.keys(), ...this.#seriesSettled])) {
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
		const gen = this.#gen(id);
		try {
			this.#absorb(await api.getTrackerComparison(id), gen);
		} catch {
			// Either we were removed from it (or it was deleted), or the request
			// blipped. The list is authoritative about what we are still in, so ask
			// it rather than guessing which of the two happened.
			await this.refreshList();
		}
	}

	/**
	 * Say out loud that somebody who was watching is now comparing alongside the
	 * viewer, BEFORE the row that proves it replaces the one that does not.
	 *
	 * The upgrade takes no fresh yes from anybody (see `newlyComparing`), but it
	 * adds a line to an open chart and refits its band — and a picture that
	 * reshapes itself with nothing said is the one way this feature could feel like
	 * something happening TO the viewer. It lives on the store because that is
	 * where both halves exist at the same instant, and the moment belongs to
	 * whoever is signed in, not to whoever has the chart open.
	 *
	 * **"Once" is `#announced`, not the diff.** A diff is only as stable as the
	 * cache, and this one writes any same-generation response in ARRIVAL order: a
	 * response that left the server BEFORE a bind can land after one that left
	 * after it, reverting the cached kind to `watcher` and re-arming a second
	 * identical toast. A union memory survives that; a stale row can only fail to
	 * add to it.
	 */
	#announceUpgrades(next: TrackerComparison): void {
		const me = auth.user?.id;
		if (!me) return;
		for (const u of newlyComparing(this.#cache.get(next.id), next, me)) {
			if (this.#announced.has(`${next.id}|${u.id}`)) continue;
			const first = u.name.trim().split(/\s+/)[0] || u.name;
			toast(`${first} is comparing alongside you now.`);
		}
		// Whether or not anything was said about them — a first read seeds this with
		// the people already in, so nobody is announced for having been there all
		// along. Deliberately given up: somebody who leaves, is re-invited as a
		// watcher and upgrades again gets no second line. A missed repeat is a
		// smaller harm than the same sentence twice.
		for (const id of contributingIds(next)) this.#announced.add(`${next.id}|${id}`);
	}

	/**
	 * `snapshot` is the generation map captured BEFORE the read went out, so
	 * `reconcileList` can tell which rows the user changed while it was in flight —
	 * the guard a whole-list write does not get for free.
	 */
	#primeList(rows: TrackerComparison[], snapshot: Map<string, number>): void {
		const moved = (id: string) => (snapshot.get(id) ?? 0) !== this.#gen(id);
		const { list, prime, forget } = reconcileList(rows, this.#cache, moved);
		// Prime before forgetting: `#forget` bumps generations, which would change
		// `moved`'s answers underneath a decision already made.
		for (const c of prime) {
			// A whole-list read carries upgrades too, and it is the path a live event
			// falls back to whenever the entity re-read 403s.
			this.#announceUpgrades(c);
			this.#cache.set(c.id, c);
		}
		for (const id of forget) this.#forget(id);
		this.#list = list;
	}

	/** Re-read the list from the server (also re-primes every entity cache).
	 *  Deduped like the series fetch: overlapping reads could otherwise land out
	 *  of order and let a staler list overwrite a fresher one. */
	async refreshList(): Promise<void> {
		if (this.#listRefreshing) {
			this.#listRefreshDirty = true;
			return;
		}
		this.#listRefreshing = true;
		const snapshot = new Map(this.#generation);
		try {
			this.#primeList(await api.listTrackerComparisons(), snapshot);
		} catch {
			// No comparison backend in this mode (or a blip). Fill in the calm empty
			// list ONLY when nothing has ever landed — a failure must never wipe a
			// list some earlier read already delivered.
			if (this.#list === undefined) this.#list = [];
		} finally {
			this.#listRefreshing = false;
			if (this.#listRefreshDirty) {
				this.#listRefreshDirty = false;
				void this.refreshList();
			}
		}
	}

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

	/**
	 * Accept an offer. Which body to send is decided by what you were INVITED as,
	 * which your own member row already carries (`invitedAs`): a participant names
	 * one of their own trackers in the same act, because an acceptance with no
	 * series is not consent to anything; a watcher sends `{}`, because saying yes
	 * to receiving somebody's days IS the whole of their consent.
	 *
	 * Omitting a tracker when you were invited to take part is refused by the
	 * server rather than quietly turning you into a watcher.
	 */
	async accept(id: string, input: AcceptComparisonRequest): Promise<TrackerComparison> {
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

	/** Say which of your trackers counts here — swapping the one you already put
	 *  in, or, if you were only watching, putting one in for the first time and
	 *  becoming a participant in the same act. There is no way back the other
	 *  way; someone who is done leaves. */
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

	/** Drop every cached window for a comparison whose shape just changed (a new
	 *  unit, a moved or removed goal, a member bound). The generation bump is what
	 *  stops a request that was already in flight from landing afterwards and
	 *  quietly back-filling the stale answer we just threw away. */
	#invalidateSeries(id: string): void {
		this.#bumpGen(id);
		for (const key of [...this.#series.keys()]) {
			if (key.startsWith(`${id}|`)) this.#series.delete(key);
		}
		// The marker has to go with the answer. A window that settled in failure
		// would otherwise keep the next read from ever starting, which is exactly
		// what these writes exist to trigger — none of them fetches a window
		// itself, so clearing the marker IS how their invalidation becomes a read.
		for (const key of [...this.#seriesSettled]) {
			if (key.startsWith(`${id}|`)) this.#seriesSettled.delete(key);
		}
	}
}

export const comparisons = new ComparisonsStore();
