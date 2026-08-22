// Watching together: one TITLE two friends — or a circle — agreed to follow side
// by side. docs/WATCHING-TOGETHER.md is the doc of record; the pure readings, and
// the two rules about what a viewer may be shown of anybody else's position, live
// in media-comparison-view.ts.
//
// Mirrors comparisons.svelte.ts deliberately rather than reinventing it, with two
// differences that are the feature's own shape:
//
//  - **Progress is a POSITION, not a series**, so the cache is keyed by comparison
//    id alone. There is no window to key on and no `tz` to send.
//  - **The live event is its OWN.** `media.comparison.changed`, not the tracker
//    store's `comparison.changed`: the two ids come from different tables, so a
//    collision would make one feature's event refetch the other's row. Both
//    stores spell the handler `#onChanged`, so grepping the name finds both.
//
// `invalidateForMedia` is not made redundant by that event: it answers the
// viewer's own write immediately rather than after a round trip, and it is the
// only thing that answers it at all when the stream is down.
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
import { connectLive, onLive } from './live.js';

/** How long a burst of live events is allowed to coalesce before the entity is
 *  re-read. The POSITION refetch is not debounced — that one is what somebody is
 *  watching. Same figure and same split as comparisons.svelte.ts. */
const SYNC_DEBOUNCE_MS = 400;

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
	/** Ids whose refetch was asked for WHILE one was in flight, from either
	 *  direction that can want one: a live event, and `#bumpGen`, which condemns
	 *  the running request and so owes the position a replacement. Dropping the
	 *  request instead strands it, because neither asker asks twice. */
	#progressDirty = new Set<string>();
	/** Ids whose position read has finished, however it finished. Reactive,
	 *  because a surface reads it to tell a failure from a load in flight. */
	#progressSettled = new SvelteSet<string>();
	/** "Who else is watching this", keyed `provider|externalId`. */
	#companions = new SvelteMap<string, MediaCompanionsResponse | null>();
	#companionsInflight = new Set<string>();
	/**
	 * Per-comparison generation, bumped whenever what we hold for it is thrown
	 * away. Every request captures it before it goes out and re-checks it after, so
	 * a response already in flight cannot write back state the user has moved past
	 * — what stops a left comparison being resurrected by its own pending read.
	 */
	#generation = new Map<string, number>();
	#listRefreshing = false;
	#listRefreshDirty = false;
	#started = false;
	#unsubs: Array<() => void> = [];
	#syncTimers = new Map<string, ReturnType<typeof setTimeout>>();

	#gen(id: string): number {
		return this.#generation.get(id) ?? 0;
	}

	/**
	 * Move a comparison past whatever we hold for it — and **owe a read already in
	 * flight for it a replacement.**
	 *
	 * That second half is why this is a method and not a `+ 1`. A bump CONDEMNS an
	 * in-flight request: it lands, fails the `gen !==` guard, writes no answer, and
	 * its `finally` cannot settle it either. Without queueing, whoever bumped has
	 * silently taken the position's only request away, and the column sits blank
	 * with NO notice under it — the marker was never set. `#forget` is the one
	 * caller that owes nothing, and it clears `#progressDirty` afterwards.
	 */
	#bumpGen(id: string): void {
		this.#generation.set(id, this.#gen(id) + 1);
		if (this.#progressInflight.has(id)) this.#progressDirty.add(id);
	}

	/** Open the live wiring (idempotent, app-lifetime). On THIS feature's event;
	 *  see the header for why the two stores' events cannot be one. */
	start(): void {
		if (this.#started) return;
		this.#started = true;
		connectLive();
		this.#unsubs.push(onLive('media.comparison.changed', (ev) => this.#onChanged(ev.comparisonId)));
	}

	/**
	 * One live event, for a comparison that moved. Coarse by design: membership,
	 * the shared display and "somebody marked an episode" all arrive as the same
	 * bare id, because a finer one would broadcast WHICH member just watched
	 * something to everybody on the stream.
	 */
	#onChanged(id: string): void {
		// Positions first, undebounced, because that IS the live update somebody is
		// watching. Refetched in place rather than invalidated, so a friend's row does
		// not blank for a round trip every time anybody marks an episode. Only for a
		// comparison this store has actually read positions for.
		if (this.#progressSettled.has(id) || this.#progressInflight.has(id)) {
			void this.#fetchProgress(id);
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
			this.#absorb(await api.getMediaComparison(id), gen);
		} catch {
			// Either we were removed from it (or it was ended), or the request
			// blipped. The list is authoritative about what we are still in, so ask
			// it rather than guessing which of the two happened.
			await this.refreshList();
		}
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
					// **Two settled ways for there to be nothing here; everything else is a
					// FAILURE that stays uncached so a later read retries.**
					//
					// A 404 carries this page's whole reason for existing: the server answers
					// it for deleted, declined, left and a lapsed friendship alike, and an
					// older push for any of them lands on `/social/watch/<id>`. `null` is what
					// makes that page say "This one isn't here any more" instead of holding a
					// skeleton for the rest of the session. The other is a mode with no
					// comparison backend. Neither is offline, a 5xx or a blip — caching `null`
					// for one of those announces a comparison as ended because the train went
					// into a tunnel.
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
	 * and the full view share one fetch. `undefined` while loading.
	 *
	 * **The whole payload is per-viewer** — members hidden from the signed-in user
	 * are absent from both of its arrays — so this cache is only ever valid within
	 * one signed-in session, and is dropped wholesale on sign-out.
	 */
	progress(id: string): MediaComparisonProgressResponse | null | undefined {
		if (this.#progress.has(id)) return this.#progress.get(id);
		// The marker earns its place twice, and NEITHER reason is "it wakes this
		// derived on a retry" — `SvelteMap.has()` tracks the map's version on a MISS,
		// so a successful read's own `set` wakes it anyway. What it does:
		//
		//  1. **Stops a re-render re-firing a dead endpoint.** A read that failed with
		//     anything but a `ServerRequiredError` writes nothing.
		//  2. **Lets a WRITE restart a failed read.** `#invalidateProgress` clears it
		//     and fetches nothing itself, so this line is what turns an invalidation
		//     into the next read.
		if (!this.#progressSettled.has(id) && !this.#progressInflight.has(id)) {
			void this.#fetchProgress(id);
		}
		return undefined;
	}

	/** Whether the position read has FINISHED, however it finished. Without the
	 *  distinction a failure is indistinguishable from still loading, and a surface
	 *  can only render a blank it cannot explain. */
	progressSettled(id: string): boolean {
		return this.#progressSettled.has(id);
	}

	/**
	 * Ask for the positions again after a failed read. Awaited, so a caller can show
	 * that something is happening.
	 *
	 * **Deliberately NOT `#invalidateProgress`: the marker STAYS.** A surface
	 * renders its failure notice from `progressSettled`, so clearing it here
	 * unmounts the notice — and with it the very button being pressed, carrying its
	 * own `disabled` and its "Checking…" — the instant the retry begins.
	 *
	 * **The cached answer stays too.** This is also called when the positions are
	 * fine and the PLAYLIST is what failed, and there the answer is good: dropping
	 * it makes `progress()` undefined for a round trip, which a surface can only
	 * read as the positions read having failed. Nothing is bought either way — the
	 * generation bump is what stops a superseded read writing back.
	 *
	 * The invariant every site here keeps: **a settled read with no cached answer
	 * means the read failed.** Both paths that drop the answer clear the marker in
	 * the same breath; this one drops neither.
	 */
	async retryProgress(id: string): Promise<void> {
		this.#bumpGen(id);
		await this.#fetchProgress(id);
	}

	async #fetchProgress(id: string): Promise<void> {
		// A read asked for while one is in flight must be QUEUED, never dropped. Every
		// other caller arriving mid-flight has already moved the generation, so the
		// running read will be discarded on arrival — dropping the new request as well
		// leaves NOTHING: no answer, and no marker either, since `finally` only settles
		// a read whose generation still matches. A blank column with no notice under
		// it and nothing to make it ask again.
		if (this.#progressInflight.has(id)) {
			this.#progressDirty.add(id);
			return;
		}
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
			// A queued read supersedes this answer, so the marker is left to the run
			// that actually replaces it. Settling here would flash the failure notice
			// under a request already on its way out.
			if (this.#progressDirty.delete(id)) void this.#fetchProgress(id);
			// Only when this answer is still about the current state: a read whose
			// generation moved on says nothing about whether the CURRENT one settled.
			else if (gen === this.#gen(id)) this.#progressSettled.add(id);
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
	 * Which friends are also watching one title and are open to company on it.
	 *
	 * **Empty is the ORDINARY answer and never an error**, because the opt-in is
	 * symmetric: the server answers with nothing unless the viewer's own row for
	 * this title is `openToCompany` too. A caller whose own row is closed should
	 * not ask at all, the answer being empty by construction.
	 */
	invalidateCompanions(provider: string, externalId: string): void {
		this.#companions.delete(`${provider}|${externalId}`);
	}

	/** Forget the cached answer for one title. Also after a comparison over it is
	 *  created, since `MediaCompanion` carries the existing comparison's id. */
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
		clearTimeout(this.#syncTimers.get(id));
		this.#syncTimers.delete(id);
		this.#cache.set(id, null);
		this.#progress.delete(id);
		this.#progressSettled.delete(id);
		// Nothing to re-run for a comparison we are no longer in.
		this.#progressDirty.delete(id);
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
	 * The viewer's own playlist row moved, so every position they are showing has
	 * changed.
	 *
	 * **Called from `media-store.patch`, the one write path for a tracked row** —
	 * every shelf, the backlog and the detail dialog go through it, so hooking any
	 * single component would leave the others stale. `#progress` is a singleton
	 * nothing else evicts, so without this every position freezes after the viewer's
	 * own mark — their OWN included, which is what the spoiler gate measures
	 * against, leaving a friend behind a lid the viewer has already caught up to.
	 */
	invalidateForMedia(mediaId: string): void {
		for (const [id, c] of this.#cache) {
			if (c && c.members.some((m) => m.mediaId === mediaId)) this.#invalidateProgress(id);
		}
	}

	/** The generation bump is what stops a request already in flight from landing
	 *  afterwards and back-filling the stale answer this just threw away. */
	#invalidateProgress(id: string): void {
		this.#bumpGen(id);
		this.#progress.delete(id);
		// The marker goes with the answer, or a read that settled in failure would
		// keep the next one from ever starting.
		this.#progressSettled.delete(id);
		// `#bumpGen` already owes an in-flight read a replacement and queues one. This
		// fetches nothing of its own: a position nobody has open is not worth a
		// request, and the next render is the right moment to decide.
	}
}

export const mediaComparisons = new MediaComparisonsStore();
