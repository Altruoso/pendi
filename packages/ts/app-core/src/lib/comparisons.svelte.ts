// Tracker comparisons: one named metric two friends — or a circle — agreed to
// watch side by side. Every participant binds ONE of their own trackers, so the
// only series that leaves an account is the one its owner picked; a watcher
// binds nothing and only reads, which is how sharing stops having to be a trade.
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
// window this store is holding or has settled for that comparison, then
// reconcile the entity itself.
//
// The pure readings over a comparison (whose row is whose, who is in, which
// comparisons belong to a relationship, what color a line takes) live next door
// in comparison-view.ts, where this package's plugin-free vitest can reach them.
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

// ── The store ────────────────────────────────────────────────────────────────

class ComparisonsStore {
	#list = $state<TrackerComparison[] | undefined>(undefined);
	/** Started-once marker for the lazy first read; the dedupe itself lives on
	 *  `#listRefreshing`, which both paths now share. */
	#listStarted = false;
	#cache = new SvelteMap<string, TrackerComparison | null>();
	#inflight = new Set<string>();
	/** Keyed `id|from|to`, mirroring tracker-state's series cache. */
	#series = new SvelteMap<string, ComparisonSeriesResponse | null>();
	#seriesInflight = new Set<string>();
	/** Windows whose refetch was asked for WHILE one was already in flight, from
	 *  either of the two directions that can want one: a live event (a log we
	 *  would otherwise never draw) and `#bumpGen`, which condemns the running
	 *  request and so owes the window a replacement. The running fetch re-runs
	 *  for these when it lands. */
	#seriesDirty = new Set<string>();
	/** Windows whose read has FINISHED, however it finished. Reactive, because a
	 *  surface reads it to tell a failure from a load still in flight — the same
	 *  marker media-comparisons keeps for a position (`#progressSettled`), and it
	 *  is here for the same reason: without it a failed window is
	 *  indistinguishable from one still loading, so the chart could only hold its
	 *  skeleton over a request that is never coming back. */
	#seriesSettled = new SvelteSet<string>();
	/**
	 * Per-comparison generation, bumped whenever what we hold for it is thrown
	 * away (`#forget`, `#invalidateSeries`). Every request captures it before it
	 * goes out and re-checks it after, so a response that was already in flight
	 * cannot write back state the user has since moved past — the mechanism that
	 * stops a left comparison from being resurrected by its own pending sync.
	 */
	#generation = new Map<string, number>();
	/**
	 * The members already known to be contributing, keyed `comparisonId|userId`
	 * the way `#series` is — the memory that keeps `#announceUpgrades` to one
	 * line per person. Union-only while a comparison is held, so an out-of-order
	 * response cannot take somebody back out of it; swept by prefix in `#forget`.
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
	 * Move a comparison past whatever we hold for it — and **owe every read
	 * already in flight for it a replacement.**
	 *
	 * That second half is the whole reason this is a method rather than a `+ 1`.
	 * A bump CONDEMNS an in-flight request: it lands, fails the `gen !==` guard,
	 * writes no answer, and its `finally` cannot settle it either, because a read
	 * whose generation moved says nothing about the current one. So without
	 * queueing, whoever bumped has silently taken a window's only request away
	 * and left the surface an unexplained blank with nothing left to ask again —
	 * the exact defect `#fetchProgress`'s queue exists to close in the sibling
	 * store, arrived at from the other side.
	 *
	 * Putting it HERE rather than at each caller is deliberate. Four paths bump
	 * (`#absorb` for the user's own write, `#invalidateSeries`, `retrySeries`,
	 * `#forget`), they are not obviously the same act, and three of them owe the
	 * replacement. The fourth is `#forget`, which bumps first and clears
	 * `#seriesDirty` afterwards — so it cancels what this queued, which is
	 * exactly right: there is nothing to re-read for a comparison the viewer is
	 * no longer in.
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
		// The first load IS a refresh — same request, same guard, same dedupe. They
		// used to be separate paths with a flag each, neither checking the other, so
		// on a cold store the two could overlap; and if the first-load read then
		// FAILED after a refresh had already succeeded, its catch wiped a good list
		// to empty. One path cannot race itself.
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
					// **Two settled ways for there to be nothing here, and everything else
					// is a FAILURE that stays uncached so a later read retries.**
					//
					// A 404 — the server's one answer for a comparison that was deleted,
					// one the viewer declined or left, and one whose friendship has
					// lapsed. Without this branch the entry stayed uncached and the page
					// spun on its loader for the rest of the session; `null` is what
					// makes it say "Not here anymore". Same defect, same shape and same
					// fix as media-comparisons.svelte.ts, which mirrors this store.
					//
					// And a mode with no comparison backend at all. Neither is offline,
					// a 5xx or a blip — caching `null` for one of those would announce a
					// comparison as ended because the train went into a tunnel.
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
		// The settled marker earns its place twice, and it is the same pair of
		// reasons `#progressSettled` earns its own next door:
		//
		//  1. **It stops a re-render re-firing a dead endpoint.** A read that
		//     failed with anything but a `ServerRequiredError` writes nothing, so
		//     without this every re-render of the chart would ask again — and the
		//     surface, seeing `undefined` either way, would hold its skeleton over
		//     it for the rest of the session.
		//  2. **It lets a WRITE restart a failed read.** `update`, `accept` and
		//     `bind` all go through `#invalidateSeries`, which clears it, and none
		//     of them fetches a window itself — so this line is what turns their
		//     invalidation into the next read.
		if (!this.#seriesSettled.has(key) && !this.#seriesInflight.has(key))
			void this.#fetchSeries(key);
		return this.#series.get(key);
	}

	/** Whether the read for ONE window has finished, however it finished — the
	 *  distinction a surface needs to tell a chart that failed from one still
	 *  loading. The invariant every site here keeps: **a settled window with no
	 *  cached answer means that read failed.** */
	seriesSettled(id: string, from: string, to: string): boolean {
		return this.#seriesSettled.has(`${id}|${from}|${to}`);
	}

	/**
	 * Ask for the chart again after a failed read. Awaited, so a caller can show
	 * that something is happening.
	 *
	 * It takes the COMPARISON rather than one window, because a surface draws two
	 * of them at once — the Today rows read a fixed fortnight while Looking back
	 * reads whichever window the control is on — and a person pressing "Try
	 * again" is asking for the surface to work, not for one of two requests they
	 * cannot see. Every window this store has already settled goes again, and one
	 * still in FLIGHT is re-issued too, by the bump below: it has no marker to be
	 * found by, and the bump has just condemned the request it had, so leaving it
	 * alone would strand the very window the person is looking at. That is the
	 * ordinary case here, not a corner — the two windows fail independently, so a
	 * chart that failed fast puts this button on screen while the fortnight is
	 * still out.
	 *
	 * **The markers STAY, and that is the whole of the difference from
	 * `#invalidateSeries`.** The failure notice is rendered FROM `seriesSettled`,
	 * so clearing it here would unmount the notice — and with it the button being
	 * pressed, carrying its own `disabled` and its "Checking…" — the instant the
	 * retry began, re-creating inside the retry exactly the unexplained blank the
	 * notice exists to end. Leaving them set is right in both outcomes:
	 * `#fetchSeries`'s `finally` re-adds each one under the same generation, and
	 * on success `#series.set` makes `series()` defined, so the notice goes away
	 * because there is data rather than because the marker was taken away from
	 * under it.
	 *
	 * The cached ANSWERS are left alone too. A window that succeeded is still
	 * good, and blanking it for the length of a round trip would make a healthy
	 * read read as a failed one — a settled window with no answer is precisely
	 * what a surface here calls a failure. Nothing is bought by dropping them
	 * either: the generation bump is what stops a superseded read writing back,
	 * and `#series.set` replaces each answer when its replacement lands.
	 */
	async retrySeries(id: string): Promise<void> {
		// Read the settled keys BEFORE the bump, so this half is decided by what was
		// finished when the person pressed the button rather than by what the bump
		// has since queued.
		//
		// A window can be in BOTH halves, and that is ordinary here rather than a
		// corner: the markers stay through a retry (see above), so a second press
		// while the first is still out finds the same key settled AND in flight.
		// Two failed windows draw two notices with independent busy flags, so two
		// presses are one tap apart. `#seriesDirty` is a set and `#fetchSeries`
		// dedupes on `#seriesInflight`, so arriving twice costs one request.
		const keys = [...this.#seriesSettled].filter((k) => k.startsWith(`${id}|`));
		this.#bumpGen(id);
		await Promise.all(keys.map((k) => this.#fetchSeries(k)));
	}

	async #fetchSeries(key: string): Promise<void> {
		// A refetch asked for while one is in flight must be QUEUED, never dropped.
		// Dropping it loses the log that asked for it: the running request resolves
		// with pre-event data and nothing re-triggers, so in a circle where several
		// people log within a second the "live" chart silently misses the tail of
		// every burst until the next unrelated event.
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
			// A mode with no comparison backend is a settled "there is nothing to
			// draw here", and `null` is how the surfaces already read that — they
			// draw nothing at all for it. It is NOT the sentence for a 404: caching
			// `null` for one would tell this chart there were no logs in the window,
			// which is a different statement from the comparison being gone.
			if (err instanceof ServerRequiredError && gen === this.#gen(id)) this.#series.set(key, null);
			// A 404 is the server's one answer for a comparison that was deleted,
			// one the viewer declined or left, and one whose friendship has lapsed —
			// and the ENTITY cache can easily be older than that, since nothing
			// re-reads it unless a live event arrives. So ask the LIST, which is
			// authoritative about what the viewer is still in: it either forgets the
			// comparison, and the page says "Not here anymore" instead of blaming the
			// chart, or leaves it standing, and the surface's failure notice is then
			// the true thing to say. This is the same reconcile `#sync` falls back to,
			// reached here because the series read is the one that noticed.
			//
			// It cannot loop. `refreshList` is deduped, and the marker set just below
			// stops this window asking again. Two paths clear that marker —
			// `#invalidateSeries`, which only runs on a write the viewer just made,
			// and `#forget`, which drops the comparison; and after a `#forget` every
			// caller of `series()` is gated on holding one, so nothing asks.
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
	 *  Bumping the generation is the load-bearing half. Without it a `#sync`
	 *  already scheduled by a live event resolves a moment after the user taps
	 *  "Stop watching" — the server has not processed the leave yet, so it hands
	 *  back the row, `#absorb` re-adds it, and a comparison the user just left
	 *  sits in their friend and circle sections for the rest of the session with
	 *  nothing left to correct it, because they no longer receive its events. */
	#forget(id: string): void {
		this.#bumpGen(id);
		clearTimeout(this.#syncTimers.get(id));
		this.#syncTimers.delete(id);
		this.#cache.set(id, null);
		if (this.#list !== undefined) this.#list = this.#list.filter((c) => c.id !== id);
		for (const key of [...this.#series.keys()]) {
			if (key.startsWith(`${id}|`)) this.#series.delete(key);
		}
		// The markers go with the answers they describe, or a window that settled
		// in failure would keep the next read from ever starting — and the
		// invariant a surface reads them by ("settled with no answer means the read
		// failed") would say a comparison nobody is in any more had failed to load.
		for (const key of [...this.#seriesSettled]) {
			if (key.startsWith(`${id}|`)) this.#seriesSettled.delete(key);
		}
		// Nothing to re-run for a comparison we are no longer in.
		for (const key of [...this.#seriesDirty]) {
			if (key.startsWith(`${id}|`)) this.#seriesDirty.delete(key);
		}
		// Nothing left to keep quiet about either. If the viewer is ever offered
		// this one again it arrives fresh, and who is contributing THEN is a
		// different arrangement from the one this remembered.
		for (const key of [...this.#announced]) {
			if (key.startsWith(`${id}|`)) this.#announced.delete(key);
		}
	}

	#onChanged(id: string): void {
		// The graph first: every window anyone currently has open refetches now,
		// undebounced, because that IS the live update someone is watching.
		//
		// The SETTLED windows are in that set as well as the cached ones, and they
		// are the half that has to be spelled out: a window whose read failed holds
		// no answer, so `#series` does not know about it at all — and since the
		// marker is what stops a re-render asking again, this event is one of the
		// few things left that can restart it. An event arriving is also evidence
		// the server is reachable again, which is exactly when a failed read is
		// worth repeating.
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
	 * The upgrade is theirs to make and takes no fresh yes from anybody — see
	 * `newlyComparing` for why that is right — but it adds a line to an open
	 * chart and refits its band, and a picture that reshapes itself with nothing
	 * said is the one way this feature could feel like something happening TO the
	 * viewer. So it becomes a moment instead: one warm line, per person, once.
	 *
	 * It lives on the store rather than on a page because that is where both
	 * halves of the comparison exist at the same instant, and because the moment
	 * belongs to whoever is signed in, not to whoever happens to have the chart
	 * open — the live event arrives wherever they are.
	 *
	 * **"Once" is `#announced`, not the diff, and that is the load-bearing part.**
	 * A diff against the cache is only as stable as the cache, and this one writes
	 * any same-generation response in ARRIVAL order: with two windows open, a
	 * response that left the server BEFORE the bind can land after one that left
	 * after it, quietly reverting the cached kind to `watcher` and re-arming the
	 * comparison for a second identical toast on the next fresh read. Remembering
	 * who is already contributing survives that, because the memory is a union and
	 * a stale row can only fail to add to it.
	 */
	#announceUpgrades(next: TrackerComparison): void {
		const me = auth.user?.id;
		if (!me) return;
		for (const u of newlyComparing(this.#cache.get(next.id), next, me)) {
			if (this.#announced.has(`${next.id}|${u.id}`)) continue;
			const first = u.name.trim().split(/\s+/)[0] || u.name;
			toast(`${first} is comparing alongside you now.`);
		}
		// Everyone contributing in THIS answer is known from here on, whether or
		// not anything was said about them — a first read seeds it with the people
		// already in, so nobody is announced for having been there all along.
		//
		// The one thing this deliberately gives up: somebody who leaves, is invited
		// back as a watcher and upgrades a second time gets no second line, because
		// the set is only emptied when the comparison is dropped (`#forget`). A
		// missed repeat is a smaller harm than the same sentence twice, and this
		// cannot grow without bound — it holds one entry per member of a held
		// comparison and nothing else.
		for (const id of contributingIds(next)) this.#announced.add(`${next.id}|${id}`);
	}

	/**
	 * Fold a freshly-read list into the caches. `snapshot` is the generation map
	 * captured BEFORE the read went out, so `reconcileList` can tell which rows
	 * the user changed while it was in flight — the guard a whole-list write does
	 * not get for free, and the one path through which a declined offer used to
	 * come back (see reconcileList's own doc).
	 */
	#primeList(rows: TrackerComparison[], snapshot: Map<string, number>): void {
		const moved = (id: string) => (snapshot.get(id) ?? 0) !== this.#gen(id);
		const { list, prime, forget } = reconcileList(rows, this.#cache, moved);
		// Prime before forgetting: `#forget` bumps generations, which would change
		// `moved`'s answers underneath a decision already made.
		for (const c of prime) {
			// A whole-list read carries upgrades too, and it is the path a live event
			// falls back to whenever the entity re-read 403s — so the moment has to be
			// noticed here as well, or the one case where the news arrives by list
			// refresh is the one case nobody is told about.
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

	/**
	 * Accept an offer.
	 *
	 * Which body to send is decided by what you were INVITED as, which your own
	 * member row already carries before you answer (`invitedAs`): a participant
	 * names one of their own trackers in the same act, because an acceptance with
	 * no series is not consent to anything; a watcher sends `{}`, because there
	 * is nothing of theirs to name and saying yes to receiving somebody's days IS
	 * the whole of their consent.
	 *
	 * Sending a tracker when you were invited to watch is the upgrade, and it is
	 * always yours to make. Omitting one when you were invited to take part is
	 * refused by the server rather than quietly turning you into a watcher.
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
