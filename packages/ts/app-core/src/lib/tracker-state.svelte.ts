// A tracker's meta + dated series live ON the tracker entity (the DB row), NOT on
// a dashboard placement — so every widget that points at the same tracker id, on
// any dashboard or device, shares ONE live series. The @pendi/widgets package
// can't reach the API client, so app-core owns this store and threads read
// (`resolveTracker` / `listTrackers`) + write (`logTracker` / `setTrackerData` /
// `updateTracker` / `createTracker` / `deleteTracker`) ports into the widget
// context. Mirrors tree-state.svelte.ts: a SvelteMap cache (a widget reading in a
// `$derived` re-renders the instant the series changes) + optimistic write with an
// 800 ms debounce + flush on page-hide, so rapid logging never hammers the API yet
// the last change still lands on close.
//
// Writes leave by TWO doors, because a tap and an edit are different operations:
// a tap sends a signed DELTA (`logTracker`), which commutes, so this tab, a phone
// widget and a chat bot can all log the same second without erasing each other;
// an edit sends the whole `data` blob WHOLESALE (never nested-MERGEd), which is
// replacement-shaped by design and the only way to truly delete a day. `bump`
// documents the split in full, and docs/BOT.md carries the reasoning.
import { SvelteMap } from 'svelte/reactivity';
import type {
	Tracker,
	TrackerData,
	TrackerGroup,
	TrackerSystem,
	CreateTrackerRequest,
	CreateTrackerGroupRequest,
	UpdateTrackerRequest,
	UpdateTrackerGroupRequest
} from '@pendi/types';
import { api, ServerRequiredError } from './api.js';
import { isGone } from './api-errors.js';
// The store's agreement with the server about what a patch MEANS — in a plain
// module so it can be tested on its own (`tracker-patch.test.ts`).
import { applyTrackerPatch } from './tracker-patch.js';

const SAVE_DEBOUNCE_MS = 800;

/** Local `YYYY-MM-DD` (never UTC — a log belongs to the user's calendar day). */
function todayISO(): string {
	const d = new Date();
	const p = (n: number) => (n < 10 ? `0${n}` : `${n}`);
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

class TrackerStateStore {
	#cache = new SvelteMap<string, Tracker | null>();
	#inflight = new Set<string>();
	#list = $state<Tracker[] | undefined>(undefined);
	#listLoading = false;
	#timers = new SvelteMap<string, ReturnType<typeof setTimeout>>();
	#dirty = new Set<string>();
	#listening = false;
	// Derived-series cache (for `derived` trackers): keyed `id|from|to`. Reactive.
	#series = new SvelteMap<string, Record<string, number>>();
	#seriesInflight = new Set<string>();
	// Signal-keyed series cache (the reverse mini-views): keyed
	// `system|metric|ref|from|to`. Same reactive + dedup contract as `#series`,
	// so a rhythm row, a pursuit card and the Tracker widget over one signal all
	// share a single fetch — and one `invalidateSignal` refreshes them together.
	#signalSeries = new SvelteMap<string, Record<string, number>>();
	#signalSeriesInflight = new Set<string>();
	// Reusable groups cache.
	#groups = $state<TrackerGroup[] | undefined>(undefined);
	#groupsLoading = false;
	// Pending TAP deltas: keyed `id|date` (the same flat-key shape `#series` uses)
	// and holding the signed SUM of every tap since the last flush, coalesced
	// under the same 800 ms debounce as the wholesale write and sent through
	// `logTracker`. See "two doors" on `bump` for why taps skip the blob path.
	#deltas = new SvelteMap<string, number>();
	#deltaTimers = new SvelteMap<string, ReturnType<typeof setTimeout>>();
	// A delta flush that is already on the wire, so a wholesale write of the same
	// tracker can wait for it instead of racing it (see `#flushOne`).
	#deltaInflight = new SvelteMap<string, Promise<void>>();

	/** Synchronous read for widget render: `undefined` while resolving, `null` when
	 *  the tracker is missing/deleted, else the shared tracker. Safe inside a
	 *  `$derived` — re-runs when an optimistic write lands. */
	resolve(id: string): Tracker | null | undefined {
		if (this.#cache.has(id)) return this.#cache.get(id);
		if (!this.#inflight.has(id)) {
			this.#inflight.add(id);
			void (async () => {
				try {
					const t = await api.getTracker(id);
					this.#cache.set(id, t ?? null);
				} catch (err) {
					// Two settled ways to be missing, and everything else is a FAILURE
					// left uncached so a later read retries.
					//
					// A 404 is the deleted tracker, settling to the `null` this method's
					// contract already promises. It is the ONLY way that answer arrives
					// on the hosted path — `tracker.controller.ts` throws
					// `NotFoundException` for a row that is gone, so the `t ?? null`
					// above only ever fires for an adapter that returns no row at all.
					//
					// The Tracker widget draws its "Set up a tracker" invitation from
					// this `null`, and its LOADING pulse from `undefined`, so until this
					// branch existed a widget pointing at a deleted tracker pulsed
					// forever — and re-issued the dead request on every re-render, since
					// nothing ever settled.
					//
					// The other is a mode with no tracker backend. Neither is offline or
					// a 5xx: `null` there would replace a live heatmap with that same
					// invitation, asking somebody to set up a tracker they already have.
					if (err instanceof ServerRequiredError || isGone(err)) this.#cache.set(id, null);
				} finally {
					this.#inflight.delete(id);
				}
			})();
		}
		return this.#cache.get(id);
	}

	/** The user's trackers for pickers — `undefined` while loading. Reactive. */
	list(): Tracker[] | undefined {
		if (this.#list === undefined && !this.#listLoading) {
			this.#listLoading = true;
			void (async () => {
				try {
					const rows = await api.listTrackers();
					this.#list = rows;
					for (const t of rows) this.#cache.set(t.id, t);
				} catch {
					this.#list = [];
				} finally {
					this.#listLoading = false;
				}
			})();
		}
		return this.#list;
	}

	/** Create a tracker, prime the caches, and return it (so the caller can point a
	 *  placement's config at the new id). */
	async create(input: CreateTrackerRequest): Promise<Tracker | null> {
		try {
			const t = await api.createTracker(input);
			this.#cache.set(t.id, t);
			this.#list = [...(this.#list ?? []), t];
			return t;
		} catch {
			return null;
		}
	}

	/** The derived per-day series for a `derived` tracker over [from,to]. Reactive +
	 *  cached; `undefined` while loading, else the counts (server/native computes it
	 *  from the ambient signal — nothing stored). Safe inside a `$derived`. */
	series(id: string, from: string, to: string): Record<string, number> | undefined {
		const key = `${id}|${from}|${to}`;
		if (this.#series.has(key)) return this.#series.get(key);
		if (!this.#seriesInflight.has(key)) {
			this.#seriesInflight.add(key);
			void (async () => {
				try {
					const tz = new Date().getTimezoneOffset();
					this.#series.set(key, await api.getTrackerSeries(id, from, to, tz));
				} catch (err) {
					// Cache empty ONLY when there is no backend to retry against; a
					// transient failure is left uncached so a later render re-fetches
					// (never a permanently-blank track). Mirrors `resolve`.
					if (err instanceof ServerRequiredError) this.#series.set(key, {});
				} finally {
					this.#seriesInflight.delete(key);
				}
			})();
		}
		return this.#series.get(key);
	}

	/** The derived per-day series for an ambient SIGNAL (system + metric + optional
	 *  ref) over [from,to] — the reverse mini-views' data door. Reactive + cached +
	 *  deduped, SHARED with every other mini/widget on the same signal (one fetch,
	 *  one `invalidateSignal` refreshes all). Safe in a `$derived`; `undefined`
	 *  while loading. */
	signalSeries(
		system: TrackerSystem,
		metric: string,
		ref: string | undefined,
		from: string,
		to: string
	): Record<string, number> | undefined {
		const key = `${system}|${metric}|${ref ?? ''}|${from}|${to}`;
		if (this.#signalSeries.has(key)) return this.#signalSeries.get(key);
		if (!this.#signalSeriesInflight.has(key)) {
			this.#signalSeriesInflight.add(key);
			void (async () => {
				try {
					const tz = new Date().getTimezoneOffset();
					this.#signalSeries.set(
						key,
						await api.getSignalSeries({ system, metric, ref, from, to, tz })
					);
				} catch (err) {
					if (err instanceof ServerRequiredError) this.#signalSeries.set(key, {});
				} finally {
					this.#signalSeriesInflight.delete(key);
				}
			})();
		}
		return this.#signalSeries.get(key);
	}

	/** Drop a tracker's cached derived series (after a signal edit) so it refetches. */
	invalidateSeries(id: string): void {
		for (const key of [...this.#series.keys()]) {
			if (key.startsWith(`${id}|`)) this.#series.delete(key);
		}
	}

	/** After an ambient CAPTURE (a rhythm tick, an episode, a pursuit log, a mark),
	 *  drop every cached series that could reflect it: the matching signal minis (by
	 *  system, and by ref when given), PLUS all derived tracker series (a tracker's
	 *  spec may fold this ref and the store can't cheaply know which). Dependents
	 *  refetch lazily on their next render. */
	invalidateSignal(system: TrackerSystem, ref?: string): void {
		const prefix = `${system}|`;
		for (const key of [...this.#signalSeries.keys()]) {
			if (!key.startsWith(prefix)) continue;
			// key = system|metric|ref|from|to — match the ref segment when scoped.
			if (ref && key.split('|')[2] !== ref) continue;
			this.#signalSeries.delete(key);
		}
		this.#series.clear();
	}

	/** The user's reusable groups (for pickers/manager) — `undefined` while loading. */
	groups(): TrackerGroup[] | undefined {
		if (this.#groups === undefined && !this.#groupsLoading) {
			this.#groupsLoading = true;
			void (async () => {
				try {
					this.#groups = await api.listTrackerGroups();
				} catch {
					this.#groups = [];
				} finally {
					this.#groupsLoading = false;
				}
			})();
		}
		return this.#groups;
	}

	async createGroup(input: CreateTrackerGroupRequest): Promise<TrackerGroup | null> {
		try {
			const g = await api.createTrackerGroup(input);
			this.#groups = [...(this.#groups ?? []), g];
			return g;
		} catch {
			return null;
		}
	}

	async updateGroup(id: string, patch: UpdateTrackerGroupRequest): Promise<void> {
		try {
			const g = await api.updateTrackerGroup(id, patch);
			this.#groups = (this.#groups ?? []).map((x) => (x.id === id ? g : x));
			// A group edit changes every tracker that folds over it.
			this.#series.clear();
		} catch {
			/* best-effort */
		}
	}

	async removeGroup(id: string): Promise<void> {
		this.#groups = (this.#groups ?? []).filter((g) => g.id !== id);
		try {
			await api.deleteTrackerGroup(id);
		} catch {
			/* best-effort */
		}
	}

	/** Selectable refs for a system's picker (which show / person / rhythm). */
	signalRefs(system: TrackerSystem): Promise<Array<{ id: string; label: string }>> {
		return api.listSignalRefs(system).catch(() => []);
	}

	/** Patch meta (name/unit/color/target/source…) immediately (rare, not debounced). */
	async updateMeta(id: string, patch: UpdateTrackerRequest): Promise<void> {
		const current = this.#cache.get(id);
		if (current) this.#cache.set(id, applyTrackerPatch(current, patch));
		this.#syncList(id, patch);
		// A signal/source change means the derived series must be recomputed.
		if (patch.signal !== undefined || patch.source !== undefined) this.invalidateSeries(id);
		try {
			const t = await api.updateTracker(id, patch);
			// A debounced `data` write may still be pending; the server row we just got
			// back carries the PRE-write series, so keep the optimistic data while it's
			// dirty — otherwise the pending flush would persist the stale blob and lose
			// the just-logged day.
			const local = this.#cache.get(id);
			const merged = local && this.#dirty.has(id) ? ({ ...t, data: local.data } as Tracker) : t;
			this.#cache.set(id, merged);
			this.#syncList(id, merged);
			if (patch.signal !== undefined || patch.source !== undefined) this.invalidateSeries(id);
		} catch {
			/* optimistic cache stands; a later resolve re-reads */
		}
	}

	async remove(id: string): Promise<void> {
		this.#cache.set(id, null);
		this.#list = (this.#list ?? []).filter((t) => t.id !== id);
		try {
			await api.deleteTracker(id);
		} catch {
			/* best-effort */
		}
	}

	/**
	 * A TAP: move today (or `date`) by `delta`. Optimistic + debounced.
	 *
	 * **Why taps and edits go through different doors.** This one sends a signed
	 * DELTA (`POST /tracker/:id/log`), while `setCount`/`setData`/`setNote` below
	 * send the whole series. That is not duplication — the two are different
	 * operations and only one of them is safe here:
	 *
	 *   • A tap says "one more". Deltas COMMUTE, so a tap in this tab, a tap on
	 *     the phone and a `/track` in a chat bot all land, in any order.
	 *   • An edit says "this day is now 4". That is replacement-shaped by design,
	 *     and the whole blob is the honest way to express it (it is also the only
	 *     way to REMOVE a day).
	 *
	 * Sending a tap as a blob is a lost update: two taps both read 3, both write
	 * 4, and one of them is simply gone. With a widget, a browser tab and a bot
	 * able to log the same second, that race is ordinary rather than theoretical
	 * (docs/BOT.md, "Logging a tracker").
	 *
	 * The date is always passed EXPLICITLY, so which day a tap belongs to is
	 * settled here — by the user's own calendar day — rather than by a timezone
	 * offset the server has to interpret.
	 */
	bump(id: string, date: string = todayISO(), delta = 1): void {
		const t = this.#cache.get(id);
		if (!t) return;
		const prev = t.data.counts[date] ?? 0;
		const next = Math.max(0, prev + delta);
		// The EFFECTIVE move, not the requested one: undoing past zero shows no
		// change here, so it must not quietly decrement someone else's count.
		const moved = next - prev;

		const counts = { ...t.data.counts };
		if (next <= 0) delete counts[date];
		else counts[date] = next;
		this.#setLocal(id, { ...t.data, counts });
		if (moved === 0) return;

		this.#ensureFlushHook();
		const key = `${id}|${date}`;
		this.#deltas.set(key, (this.#deltas.get(key) ?? 0) + moved);
		clearTimeout(this.#deltaTimers.get(id));
		this.#deltaTimers.set(
			id,
			setTimeout(() => void this.#flushDeltas(id), SAVE_DEBOUNCE_MS)
		);
	}

	/** Send one tracker's coalesced deltas — one call per day moved, carrying the
	 *  SUM of every tap since the last flush (three taps are one `+3`). */
	async #flushDeltas(id: string): Promise<void> {
		clearTimeout(this.#deltaTimers.get(id));
		this.#deltaTimers.delete(id);
		const pending = this.#takeDeltas(id);
		if (pending.length === 0) return;

		const run = (async () => {
			for (const [date, delta] of pending) {
				if (delta === 0) continue;
				try {
					this.#adoptLogged(id, await api.logTracker(id, { date, delta }));
				} catch {
					// The taps never landed, so the optimistic count is a guess about a
					// write that did not happen.
					await this.#restoreAfterFailedLog(id);
					return;
				}
			}
		})();
		this.#deltaInflight.set(id, run);
		try {
			await run;
		} finally {
			if (this.#deltaInflight.get(id) === run) this.#deltaInflight.delete(id);
		}
	}

	/** Remove and return one tracker's queued deltas, as `[date, sum]` pairs. */
	#takeDeltas(id: string): Array<[string, number]> {
		const prefix = `${id}|`;
		const taken: Array<[string, number]> = [];
		for (const [key, sum] of [...this.#deltas]) {
			if (!key.startsWith(prefix)) continue;
			taken.push([key.slice(prefix.length), sum]);
			this.#deltas.delete(key);
		}
		return taken;
	}

	/** Is a tap for this tracker still waiting to be sent? */
	#hasPendingDelta(id: string): boolean {
		const prefix = `${id}|`;
		for (const key of this.#deltas.keys()) if (key.startsWith(prefix)) return true;
		return false;
	}

	/** Take the server's post-write value for a day — the authoritative answer,
	 *  which may include somebody else's increments. Skipped when a NEWER tap for
	 *  the same day is already queued: that flush will settle it, and adopting an
	 *  older total in the meantime would visibly bounce the number. */
	#adoptLogged(id: string, res: { date: string; value: number }): void {
		if (this.#deltas.has(`${id}|${res.date}`)) return;
		const t = this.#cache.get(id);
		if (!t) return;
		const counts = { ...t.data.counts };
		if (res.value <= 0) delete counts[res.date];
		else counts[res.date] = res.value;
		this.#setLocal(id, { ...t.data, counts });
	}

	/** Re-read a tracker whose deltas failed to land. Held back while anything
	 *  else is still pending for it — a refetch mid-flight would replace an
	 *  optimistic count that is still on its way to being true. */
	async #restoreAfterFailedLog(id: string): Promise<void> {
		if (this.#hasPendingDelta(id) || this.#dirty.has(id)) return;
		try {
			const t = await api.getTracker(id);
			if (!t) return;
			this.#cache.set(id, t);
			this.#syncList(id, t);
		} catch {
			// Offline / no backend: the optimistic count stands until the next read.
		}
	}

	/** Set a day's exact value (the retroactive/future editor). `<= 0` deletes it. */
	setCount(id: string, date: string, value: number): void {
		const t = this.#cache.get(id);
		if (!t) return;
		const counts = { ...t.data.counts };
		if (value <= 0 || !Number.isFinite(value)) delete counts[date];
		else counts[date] = value;
		this.#writeData(id, { ...t.data, counts });
	}

	/** Replace the whole series blob (bulk retroactive edit / import). */
	setData(id: string, data: TrackerData): void {
		const t = this.#cache.get(id);
		if (!t) return;
		this.#writeData(id, data);
	}

	/** Put a series into the caches WITHOUT scheduling a write — the optimistic
	 *  half both doors share. */
	#setLocal(id: string, data: TrackerData): void {
		const t = this.#cache.get(id);
		if (!t) return;
		this.#cache.set(id, { ...t, data });
		// Keep the list snapshot in step with the cache: list rows feed the
		// Trackers manager's minis/trends, so an optimistic day log must show
		// there too, not only on widgets reading `resolve()`.
		this.#syncList(id, { data });
	}

	#writeData(id: string, data: TrackerData): void {
		this.#ensureFlushHook();
		const t = this.#cache.get(id);
		if (!t) return;
		this.#setLocal(id, data);
		// A wholesale write REPLACES the series, and `data` was built from the
		// optimistic cache that already contains every un-flushed tap — so those
		// deltas are folded into this blob. Dropping them is what stops a tap
		// being counted twice; the queued ones would otherwise re-apply on top of
		// a blob that already includes them. (A delta already on the WIRE is
		// waited for in `#flushOne` instead — it can no longer be recalled.)
		this.#takeDeltas(id);
		clearTimeout(this.#deltaTimers.get(id));
		this.#deltaTimers.delete(id);
		this.#dirty.add(id);
		clearTimeout(this.#timers.get(id));
		this.#timers.set(
			id,
			setTimeout(() => this.#flushOne(id), SAVE_DEBOUNCE_MS)
		);
	}

	#flushOne(id: string): void {
		clearTimeout(this.#timers.get(id));
		this.#timers.delete(id);
		if (!this.#dirty.delete(id)) return;
		const t = this.#cache.get(id);
		if (!t) return;
		const inflight = this.#deltaInflight.get(id);
		// Fire-and-forget: the optimistic cache is locally authoritative; a failed
		// write is swallowed and a later resolve re-reads the server.
		void (async () => {
			// A delta already on the wire would land AFTER this blob and add itself
			// to a series that already counts it. Let it settle, then write the
			// cache as it stands — including whatever the server said that tap
			// totalled.
			if (inflight) await inflight.catch(() => {});
			// The mirror of the drop in `#writeData`, and needed in BOTH directions:
			// a tap that arrived after this blob was scheduled is already in the
			// cache we are about to send, so leaving it queued would send it twice —
			// once inside the blob and once as a delta on top of it. `#writeData`
			// covers edit-then-tap; this covers tap-arriving-before-the-blob-lands.
			this.#takeDeltas(id);
			clearTimeout(this.#deltaTimers.get(id));
			this.#deltaTimers.delete(id);
			const current = this.#cache.get(id) ?? t;
			await api.updateTracker(id, { data: current.data }).catch(() => {});
		})();
	}

	#syncList(id: string, patch: Partial<Tracker> | UpdateTrackerRequest): void {
		if (this.#list === undefined) return;
		this.#list = this.#list.map((t) => (t.id === id ? applyTrackerPatch(t, patch) : t));
	}

	#ensureFlushHook(): void {
		if (this.#listening || typeof document === 'undefined') return;
		this.#listening = true;
		const flushAll = () => {
			// Deltas first: a wholesale write folds in the ones still queued, so
			// sending them now means the blob that follows carries the same totals.
			for (const id of [...this.#deltaTimers.keys()]) void this.#flushDeltas(id);
			for (const id of [...this.#timers.keys()]) this.#flushOne(id);
		};
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden') flushAll();
		});
		window.addEventListener('pagehide', flushAll);
	}
}

export const trackerState = new TrackerStateStore();
