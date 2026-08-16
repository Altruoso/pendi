// Watching together: one TITLE two friends — or a circle — agreed to follow
// side by side. Each participant binds their OWN playlist row for that title;
// a watcher binds nothing and only reads, which is how following along stops
// having to be a trade.
//
// Same idiom as comparisons.svelte.ts, which this deliberately mirrors rather
// than reinvents: a SvelteMap cache (anything reading in a `$derived` re-renders
// the instant a refetch lands) plus a lazily-loaded list. Writes are NOT
// optimistic — every mutation here is a consent act (accepting, binding,
// leaving) whose real answer is the server's row, and guessing at one would
// show somebody as "in" before they were. The exception is `leave`, which drops
// the row locally first because the page calling it navigates away.
//
// **Two differences from the tracker comparison store, both of them the
// feature's own shape rather than an omission:**
//
//  - **Progress is a POSITION, not a series**, so the cache is keyed by
//    comparison id alone. There is no window to key on and no `tz` to send:
//    `getMediaComparisonProgress` takes neither, because how far through a
//    title somebody is has no per-day shape (docs/WATCHING-TOGETHER.md,
//    §"Position, not pace").
//  - **There is no live wiring here YET, though the event now exists.**
//    `RealtimeEvent` carries `comparison.changed` for the TRACKER comparison and
//    **`media.comparison.changed`** — note the shape of the name, which is not
//    the `mediaComparison.changed` an earlier draft of this comment predicted —
//    for this one. Reusing the tracker's event was never an option: the two ids
//    come from different tables, so an id that collided would make one feature's
//    event refetch the other feature's row. The API publishes it now — on every
//    membership change, and on the two writes that move a position, a mark and
//    an untrack — so the missing half is exactly this one: until something here
//    subscribes, everything refreshes on the viewer's own writes and on mount.
//
//    Wiring it means a `start()` here like comparisons.svelte.ts's, composed
//    from what this store already has: `#invalidateProgress(id)` for a position
//    that moved, `#forget(id)` / `refreshList()` for membership. **Do not reach
//    for `#onChanged`** — that method is comparisons.svelte.ts's, the TRACKER
//    store, wired to `comparison.changed`. Grepping the name FINDS it, in the
//    store for the other table on the other event, which is the exact
//    cross-table mix-up the two separate events exist to prevent.
//
// The pure readings over a comparison — whose row is whose, who is in, and the
// two rules about what a viewer may be shown of everybody else's position —
// live next door in media-comparison-view.ts, where this package's plugin-free
// vitest can reach them.
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type {
	AcceptMediaComparisonRequest,
	BindMediaComparisonRequest,
	CreateMediaComparisonRequest,
	InviteToComparisonRequest,
	MediaCompanionsResponse,
	MediaComparison,
	MediaComparisonProgressResponse,
	UpdateMediaComparisonRequest
} from '@pendi/types';
import { api, ServerRequiredError } from './api.js';
import { isGone } from './api-errors.js';
import { reconcileList } from './comparison-view.js';

class MediaComparisonsStore {
	#list = $state<MediaComparison[] | undefined>(undefined);
	/** Started-once marker for the lazy first read; the dedupe itself lives on
	 *  `#listRefreshing`, which both paths share. */
	#listStarted = false;
	#cache = new SvelteMap<string, MediaComparison | null>();
	#inflight = new Set<string>();
	/** Keyed by comparison id alone — a position has no window. */
	#progress = new SvelteMap<string, MediaComparisonProgressResponse | null>();
	#progressInflight = new Set<string>();
	/** Ids whose position read has finished, however it finished. Reactive,
	 *  because a surface reads it to tell a failure from a load in flight. */
	#progressSettled = new SvelteSet<string>();
	/** "Who else is watching this", keyed `provider|externalId`. */
	#companions = new SvelteMap<string, MediaCompanionsResponse | null>();
	#companionsInflight = new Set<string>();
	/**
	 * Per-comparison generation, bumped whenever what we hold for it is thrown
	 * away. Every request captures it before it goes out and re-checks it after,
	 * so a response already in flight cannot write back state the user has since
	 * moved past — the mechanism that stops a left comparison from being
	 * resurrected by its own pending read.
	 */
	#generation = new Map<string, number>();
	#listRefreshing = false;
	#listRefreshDirty = false;

	#gen(id: string): number {
		return this.#generation.get(id) ?? 0;
	}

	#bumpGen(id: string): void {
		this.#generation.set(id, this.#gen(id) + 1);
	}

	/** The titles the viewer is watching with somebody, pending offers included.
	 *  `undefined` while the first load is in flight. Reactive. */
	list(): MediaComparison[] | undefined {
		// The first load IS a refresh — same request, same guard, same dedupe.
		if (this.#list === undefined && !this.#listStarted) {
			this.#listStarted = true;
			void this.refreshList();
		}
		return this.#list;
	}

	/** One comparison — `undefined` while resolving, `null` when it is gone (or
	 *  the viewer is no longer in it). Safe inside a `$derived`. */
	get(id: string): MediaComparison | null | undefined {
		if (this.#cache.has(id)) return this.#cache.get(id);
		if (!this.#inflight.has(id)) {
			this.#inflight.add(id);
			const gen = this.#gen(id);
			void (async () => {
				try {
					const c = await api.getMediaComparison(id);
					if (gen === this.#gen(id)) this.#cache.set(id, c);
				} catch (err) {
					// **Two settled ways for there to be nothing here, and everything else
					// is a FAILURE that stays uncached so a later read retries.**
					//
					// A 404 is the one that carries this page's whole reason for
					// existing. The server answers it for a comparison that was deleted,
					// one the viewer declined or left, and one whose friendship has
					// lapsed — the same answer for all three, on purpose. Tapping an
					// older push for any of them lands on `/social/watch/<id>`, and
					// until this branch existed the entry stayed uncached and the page
					// held its skeleton for the rest of the session: the one outcome
					// that tells a person nothing at all. `null` is what makes it say
					// "This one isn't here any more."
					//
					// The other is a mode with no comparison backend at all. Neither is
					// offline, a 5xx or a blip — caching `null` for one of those would
					// announce a comparison as ended because the train went into a
					// tunnel.
					if ((err instanceof ServerRequiredError || isGone(err)) && gen === this.#gen(id))
						this.#cache.set(id, null);
				} finally {
					this.#inflight.delete(id);
				}
			})();
		}
		return this.#cache.get(id);
	}

	/**
	 * Where each participant has got to — reactive, cached and deduped, so a card
	 * and the full view over the same comparison share one fetch. `undefined`
	 * while loading.
	 *
	 * **The whole payload is per-viewer** — members hidden from the signed-in
	 * user are absent from both of its arrays — so this cache is only ever valid
	 * within one signed-in session. It is dropped wholesale on sign-out along
	 * with the rest of the store.
	 */
	progress(id: string): MediaComparisonProgressResponse | null | undefined {
		if (this.#progress.has(id)) return this.#progress.get(id);
		// The marker earns its place twice, and NEITHER reason is "it wakes this
		// derived on a retry" — `SvelteMap.has()` tracks the map's version on a
		// MISS (svelte/src/reactivity/map.js: "in case the Set ever gets this value
		// in the future"), so the successful read's own `#progress.set` wakes this
		// on its own, and `retryProgress` calls `#fetchProgress` directly anyway.
		// What it actually does:
		//
		//  1. **Stops a re-render re-firing a dead endpoint.** A read that failed
		//     with anything but a `ServerRequiredError` writes nothing, so without
		//     this every unrelated invalidation would fetch again.
		//  2. **Lets a WRITE restart a failed read.** `accept`, `bind` and a
		//     playlist edit all go through `#invalidateProgress`, which clears it —
		//     and none of them fetches anything itself, so this line is what turns
		//     their invalidation into the next read.
		if (!this.#progressSettled.has(id) && !this.#progressInflight.has(id)) {
			void this.#fetchProgress(id);
		}
		return undefined;
	}

	/** Whether the position read for one comparison has FINISHED, however it
	 *  finished — the same distinction `media.settled` draws, and for the same
	 *  reason: without it a failure is indistinguishable from still loading, and
	 *  a surface can only render a blank it cannot explain. */
	progressSettled(id: string): boolean {
		return this.#progressSettled.has(id);
	}

	/**
	 * Ask for the positions again after a failed read. Awaited, so a caller can
	 * show that something is happening.
	 *
	 * **It deliberately does NOT go through `#invalidateProgress`, and the one
	 * line of difference is the whole of it: the marker STAYS.** A surface
	 * renders its failure notice from `progressSettled`, so clearing it here
	 * unmounted the notice — and with it the very button being pressed, carrying
	 * its own `disabled` and its "Checking…" — the instant the retry began. The
	 * person got the explanation replaced by a blank column for the whole failure
	 * latency, which is precisely the silent blank the notice exists to end,
	 * re-created inside the retry. Under a full outage the sentence additionally
	 * flipped to blaming the playlist and back as the two reads settled.
	 *
	 * Leaving it set is correct in both outcomes, because `#fetchProgress`'s
	 * `finally` re-adds it under the same generation: on success `#progress.set`
	 * makes `progress()` defined and the notice goes away because there is data;
	 * on failure the `add` is a no-op on a value that never left, so the notice
	 * simply stays and the caller's own busy flag flips the label back.
	 *
	 * Nothing is lost by keeping it. The marker's job is to stop a re-render
	 * re-firing a dead endpoint, and this method does not consult it — it calls
	 * `#fetchProgress` directly, whose only guard is `#progressInflight`.
	 *
	 * **The cached answer is left alone too, and for the same class of reason.**
	 * The notice retries BOTH reads, so this is also called when the positions
	 * are fine and the PLAYLIST is what failed — and there the cached answer is
	 * good. Dropping it made `progress()` undefined for the length of the round
	 * trip, which a surface distinguishing the two failures can only read as the
	 * positions read having failed: the person tapped "Your playlist didn't
	 * load…" and watched it become "Couldn't load how far everyone has got.",
	 * a past-tense claim about a read that had succeeded, caused by a deletion
	 * rather than by anything the server said.
	 *
	 * It bought nothing on either branch. On the positions branch there is no
	 * entry to drop; on the playlist branch positions are not drawn anyway while
	 * the gate is `failed`. And it is not what makes the refetch happen — the
	 * generation bump is what stops a superseded read writing back, and
	 * `#progress.set` replaces the answer when its replacement lands.
	 *
	 * That leaves an invariant the surface depends on, and every site now keeps
	 * it: **a settled read with no cached answer means the read failed.** Both
	 * paths that drop the answer (`#invalidateProgress`, `#forget`) clear the
	 * marker in the same breath, and this one drops neither.
	 */
	async retryProgress(id: string): Promise<void> {
		this.#bumpGen(id);
		await this.#fetchProgress(id);
	}

	async #fetchProgress(id: string): Promise<void> {
		if (this.#progressInflight.has(id)) return;
		this.#progressInflight.add(id);
		const gen = this.#gen(id);
		try {
			const res = await api.getMediaComparisonProgress(id);
			// Dropped or invalidated while this was in flight — this answer is about
			// a state the user has already left behind.
			if (gen !== this.#gen(id)) return;
			this.#progress.set(id, res);
			// The response embeds the comparison, so a surface reading progress keeps
			// its member list current for free — no second request.
			this.#absorb(res.comparison, gen);
		} catch (err) {
			if (err instanceof ServerRequiredError && gen === this.#gen(id)) this.#progress.set(id, null);
		} finally {
			this.#progressInflight.delete(id);
			// Only when this answer is still about the current state: a read whose
			// generation moved on says nothing about whether the CURRENT one settled.
			if (gen === this.#gen(id)) this.#progressSettled.add(id);
		}
	}

	/**
	 * Which friends are also watching one title and are open to company on it.
	 *
	 * **Empty is the ORDINARY answer and never an error**, because the opt-in is
	 * symmetric: the server answers with nothing at all unless the viewer's own
	 * row for this title is `openToCompany` too. A caller meeting an empty list
	 * offers the switch, warmly, rather than reporting a failure — and a caller
	 * whose own row is closed should not ask in the first place, since the answer
	 * is empty by construction.
	 */
	companions(provider: string, externalId: string): MediaCompanionsResponse | null | undefined {
		const key = `${provider}|${externalId}`;
		if (this.#companions.has(key)) return this.#companions.get(key);
		if (!this.#companionsInflight.has(key)) void this.#fetchCompanions(key, provider, externalId);
		return this.#companions.get(key);
	}

	async #fetchCompanions(key: string, provider: string, externalId: string): Promise<void> {
		if (this.#companionsInflight.has(key)) return;
		this.#companionsInflight.add(key);
		try {
			this.#companions.set(key, await api.findMediaCompanions(provider, externalId));
		} catch (err) {
			if (err instanceof ServerRequiredError) this.#companions.set(key, null);
		} finally {
			this.#companionsInflight.delete(key);
		}
	}

	/**
	 * Forget the cached answer for one title — after the switch is turned on or
	 * off, and after a comparison over it is created, since `MediaCompanion`
	 * carries the existing comparison's id and that has just changed.
	 */
	invalidateCompanions(provider: string, externalId: string): void {
		this.#companions.delete(`${provider}|${externalId}`);
	}

	/** Put a freshly-read comparison into both caches. `gen` is the generation
	 *  captured BEFORE the request that produced it; pass it for anything that
	 *  travelled over the network, and omit it only for a value the caller just
	 *  produced synchronously from a user's own action. */
	#absorb(c: MediaComparison, gen?: number): void {
		if (gen !== undefined && gen !== this.#gen(c.id)) return;
		// No `gen` means the caller just produced this from the user's own action,
		// so it supersedes anything already in flight — including a whole-list read
		// that predates it and would otherwise delete a just-created comparison.
		if (gen === undefined) this.#bumpGen(c.id);
		this.#cache.set(c.id, c);
		if (this.#list === undefined) return;
		this.#list = this.#list.some((x) => x.id === c.id)
			? this.#list.map((x) => (x.id === c.id ? c : x))
			: [...this.#list, c];
	}

	/** Forget a comparison the viewer is no longer part of.
	 *
	 *  Bumping the generation is the load-bearing half: without it a read already
	 *  in flight resolves a moment after the user taps "Stop watching", the
	 *  server has not processed the leave yet, and a comparison they just left
	 *  sits on their friend and circle pages for the rest of the session. */
	#forget(id: string): void {
		this.#bumpGen(id);
		this.#cache.set(id, null);
		this.#progress.delete(id);
		this.#progressSettled.delete(id);
		if (this.#list !== undefined) this.#list = this.#list.filter((c) => c.id !== id);
	}

	/**
	 * Fold a freshly-read list into the caches. `snapshot` is the generation map
	 * captured BEFORE the read went out, so `reconcileList` can tell which rows
	 * the user changed while it was in flight — the guard a whole-list write does
	 * not get for free, and the one path through which a declined offer would
	 * otherwise come back.
	 */
	#primeList(rows: MediaComparison[], snapshot: Map<string, number>): void {
		const moved = (id: string) => (snapshot.get(id) ?? 0) !== this.#gen(id);
		const { list, prime, forget } = reconcileList(rows, this.#cache, moved);
		// Prime before forgetting: `#forget` bumps generations, which would change
		// `moved`'s answers underneath a decision already made.
		for (const c of prime) this.#cache.set(c.id, c);
		for (const id of forget) this.#forget(id);
		this.#list = list;
	}

	/** Re-read the list from the server (also re-primes every entity cache).
	 *  Deduped: overlapping reads could otherwise land out of order and let a
	 *  staler list overwrite a fresher one. */
	async refreshList(): Promise<void> {
		if (this.#listRefreshing) {
			this.#listRefreshDirty = true;
			return;
		}
		this.#listRefreshing = true;
		const snapshot = new Map(this.#generation);
		try {
			this.#primeList(await api.listMediaComparisons(), snapshot);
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

	/** Start one, binding your own copy in the same act. The TITLE is derived
	 *  server-side from `mediaId`, so nothing here restates it. */
	async create(input: CreateMediaComparisonRequest): Promise<MediaComparison> {
		const c = await api.createMediaComparison(input);
		this.#absorb(c);
		// The discovery answer for this title now has an "open it" to offer where
		// it previously had an invitation.
		this.invalidateCompanions(c.provider, c.externalId);
		return c;
	}

	/** Refresh the shared DISPLAY — a stale title, or art the creator's row
	 *  lacked. Steward only, enforced server-side. The title's identity is not
	 *  patchable at all: a different title is a different comparison. */
	async update(id: string, patch: UpdateMediaComparisonRequest): Promise<MediaComparison> {
		const c = await api.updateMediaComparison(id, patch);
		this.#absorb(c);
		return c;
	}

	async remove(id: string): Promise<void> {
		const gone = this.#cache.get(id);
		await api.deleteMediaComparison(id);
		this.#forget(id);
		if (gone) this.invalidateCompanions(gone.provider, gone.externalId);
	}

	/**
	 * Accept an offer.
	 *
	 * Which body to send is decided by what you were INVITED as, which your own
	 * member row already carries before you answer (`invitedAs`): a participant
	 * names their own copy of the title in the same act, because an acceptance
	 * that shows nothing is not consent to anything; a watcher sends `{}`,
	 * because there is nothing of theirs to name and saying yes to receiving how
	 * far somebody has got IS the whole of their consent.
	 *
	 * Sending a `mediaId` when you were invited to watch is the upgrade, and it
	 * is always yours to make. Omitting one when you were invited to take part is
	 * refused by the server rather than quietly turning you into a watcher.
	 */
	async accept(id: string, input: AcceptMediaComparisonRequest): Promise<MediaComparison> {
		const c = await api.acceptMediaComparison(id, input);
		this.#absorb(c);
		this.#invalidateProgress(id);
		return c;
	}

	async decline(id: string): Promise<void> {
		await api.declineMediaComparison(id);
		this.#forget(id);
	}

	async leave(id: string): Promise<void> {
		const gone = this.#cache.get(id);
		// Dropped locally first: the page that calls this navigates away from a
		// comparison the viewer is no longer in, and a row that lingers behind the
		// transition reads as "that didn't work".
		this.#forget(id);
		try {
			await api.leaveMediaComparison(id);
			if (gone) this.invalidateCompanions(gone.provider, gone.externalId);
		} catch {
			// Put it back rather than pretend — a failed leave that looks like a
			// success is the one outcome nobody can act on.
			//
			// **Re-absorbed from the row we still hold, NOT re-read.** The dominant
			// cause of a failed leave is an unreachable server, and `refreshList`
			// cannot repair this one: its own catch only fills a list that has never
			// landed, so it cannot repopulate a `#cache` entry `#forget` has just set
			// to `null`. Offline, that left the page saying "This one isn't here any
			// more" under a toast saying the opposite, with a comparison the person
			// still belongs to invisible for the rest of the session. `#absorb`
			// without a generation supersedes anything in flight, which is exactly
			// what an undo of a local drop needs.
			if (gone) this.#absorb(gone);
			else await this.refreshList();
			throw new Error('leave failed');
		}
	}

	/** Point your row at your own copy of the title. There is nothing to CHOOSE —
	 *  a playlist holds at most one row per title — so this is a confirmation,
	 *  and the case it genuinely repairs is a binding left dangling by untracking
	 *  the title and adding it back, which mints a new row id. */
	async bind(id: string, input: BindMediaComparisonRequest): Promise<MediaComparison> {
		const c = await api.bindMediaComparisonMedia(id, input);
		this.#absorb(c);
		this.#invalidateProgress(id);
		return c;
	}

	async invite(id: string, input: InviteToComparisonRequest): Promise<MediaComparison> {
		const c = await api.inviteToMediaComparison(id, input);
		this.#absorb(c);
		return c;
	}

	/**
	 * The viewer's own playlist row moved (they marked an episode), so every
	 * position they are showing has changed.
	 *
	 * **Called from `media-store.patch`, which is the one write path for a
	 * tracked row** — every shelf, the backlog's "mark watched" and the detail
	 * dialog all go through it, so hooking any single component would have left
	 * the others stale. There is no server event for this feature to hear it
	 * from (see the header), and `#progress` is a singleton nothing else evicts,
	 * so without this every position freezes after the first read — including the
	 * viewer's OWN, which is what the spoiler gate measures against. That is the
	 * feature failing at the exact moment it matters: a friend stays behind a lid
	 * the viewer has already caught up to.
	 */
	invalidateForMedia(mediaId: string): void {
		for (const [id, c] of this.#cache) {
			if (c && c.members.some((m) => m.mediaId === mediaId)) this.#invalidateProgress(id);
		}
	}

	/** Drop the cached position for a comparison whose numbers just changed. The
	 *  generation bump is what stops a request already in flight from landing
	 *  afterwards and quietly back-filling the stale answer we just threw away. */
	#invalidateProgress(id: string): void {
		this.#bumpGen(id);
		this.#progress.delete(id);
		// The marker has to go with the answer, or a read that settled in failure
		// would keep the next one from ever starting.
		this.#progressSettled.delete(id);
	}
}

export const mediaComparisons = new MediaComparisonsStore();
