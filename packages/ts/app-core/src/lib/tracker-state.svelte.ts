// A tracker's meta + dated series live ON the tracker entity, not on a dashboard
// placement, so every widget pointing at the same tracker id shares ONE live
// series. `@pendi/widgets` cannot reach the API client, so app-core owns this
// store and threads the read/write ports into the widget context.
//
// Writes leave by TWO doors — a signed delta for a tap, the whole blob for an
// edit. `bump` states the split; docs/BOT.md §"Logging a tracker" argues it.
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
// A plain module, so it is importable by a test this `.svelte.ts` file is not.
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
	// Keyed `id|from|to`.
	#series = new SvelteMap<string, Record<string, number>>();
	#seriesInflight = new Set<string>();
	// Keyed `system|metric|ref|from|to`, so every mini and widget over one signal
	// shares a single fetch and one `invalidateSignal` refreshes them together.
	#signalSeries = new SvelteMap<string, Record<string, number>>();
	#signalSeriesInflight = new Set<string>();
	#groups = $state<TrackerGroup[] | undefined>(undefined);
	#groupsLoading = false;
	// Keyed `id|date`, holding the signed SUM of every tap since the last flush.
	#deltas = new SvelteMap<string, number>();
	#deltaTimers = new SvelteMap<string, ReturnType<typeof setTimeout>>();
	// A delta flush already on the wire, so a wholesale write of the same tracker
	// can wait for it instead of racing it (see `#flushOne`).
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
					// Two SETTLED ways to be missing — a deleted row and a mode with no
					// tracker backend — and everything else is a failure left uncached so
					// a later read retries. Caching `null` for an offline blip or a 5xx
					// would replace a live heatmap with the widget's "Set up a tracker"
					// invitation; never settling leaves it pulsing on `undefined` forever
					// and re-issuing the dead request on every render.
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

	/** The per-day counts for a `derived` tracker over [from,to], computed from the
	 *  ambient signal and stored nowhere. `undefined` while loading. */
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
					// Cache empty ONLY when there is no backend to retry against, or a
					// transient failure becomes a permanently blank track. As `resolve`.
					if (err instanceof ServerRequiredError) this.#series.set(key, {});
				} finally {
					this.#seriesInflight.delete(key);
				}
			})();
		}
		return this.#series.get(key);
	}

	/** The same, for an ambient SIGNAL rather than a tracker. */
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

	invalidateSeries(id: string): void {
		for (const key of [...this.#series.keys()]) {
			if (key.startsWith(`${id}|`)) this.#series.delete(key);
		}
	}

	/** After an ambient capture, drop every cached series that could reflect it.
	 *  ALL derived tracker series go, not only the matching ones: any tracker's
	 *  spec may fold this ref and the store cannot cheaply know which. */
	invalidateSignal(system: TrackerSystem, ref?: string): void {
		const prefix = `${system}|`;
		for (const key of [...this.#signalSeries.keys()]) {
			if (!key.startsWith(prefix)) continue;
			// system|metric|ref|from|to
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

	signalRefs(system: TrackerSystem): Promise<Array<{ id: string; label: string }>> {
		return api.listSignalRefs(system).catch(() => []);
	}

	/** Sent straight out, unlike the series writes below. */
	async updateMeta(id: string, patch: UpdateTrackerRequest): Promise<void> {
		const current = this.#cache.get(id);
		if (current) this.#cache.set(id, applyTrackerPatch(current, patch));
		this.#syncList(id, patch);
		if (patch.signal !== undefined || patch.source !== undefined) this.invalidateSeries(id);
		try {
			const t = await api.updateTracker(id, patch);
			// The row that just came back carries the PRE-write series, so a still-dirty
			// tracker keeps its optimistic `data`: otherwise the pending flush persists
			// the stale blob and loses the just-logged day.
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
	 * A TAP: move today (or `date`) by `delta`, optimistically and debounced.
	 *
	 * **A tap sends a signed DELTA where `setCount`/`setData` send the whole
	 * series, and only one of the two is safe here.** Deltas COMMUTE, so a tap in
	 * this tab, one on the phone and a `/track` in a chat bot all land in any
	 * order; sending a tap as a blob is a lost update, two taps both reading 3 and
	 * both writing 4. An EDIT is genuinely replacement-shaped — it is also the only
	 * way to remove a day — so it keeps the blob door. docs/BOT.md §"Logging a
	 * tracker" argues it.
	 *
	 * The date is always passed EXPLICITLY, so which calendar day a tap belongs to
	 * is settled here rather than by a timezone offset the server interprets.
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

	/** One call per day moved, carrying the SUM of every tap since the last flush
	 *  (three taps are one `+3`). */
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

	/** Removes what it returns, as `[date, sum]` pairs. */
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

	#hasPendingDelta(id: string): boolean {
		const prefix = `${id}|`;
		for (const key of this.#deltas.keys()) if (key.startsWith(prefix)) return true;
		return false;
	}

	/** The server's post-write total, which may include somebody else's increments.
	 *  Skipped when a NEWER tap for the same day is already queued: that flush will
	 *  settle it, and an older total in the meantime bounces the number on screen. */
	#adoptLogged(id: string, res: { date: string; value: number }): void {
		if (this.#deltas.has(`${id}|${res.date}`)) return;
		const t = this.#cache.get(id);
		if (!t) return;
		const counts = { ...t.data.counts };
		if (res.value <= 0) delete counts[res.date];
		else counts[res.date] = res.value;
		this.#setLocal(id, { ...t.data, counts });
	}

	/** Held back while anything else is still pending for the tracker: a refetch
	 *  mid-flight replaces an optimistic count still on its way to being true. */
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

	/** `<= 0` deletes the day rather than storing a zero. */
	setCount(id: string, date: string, value: number): void {
		const t = this.#cache.get(id);
		if (!t) return;
		const counts = { ...t.data.counts };
		if (value <= 0 || !Number.isFinite(value)) delete counts[date];
		else counts[date] = value;
		this.#writeData(id, { ...t.data, counts });
	}

	setData(id: string, data: TrackerData): void {
		const t = this.#cache.get(id);
		if (!t) return;
		this.#writeData(id, data);
	}

	/** The optimistic half both doors share: no write is scheduled. */
	#setLocal(id: string, data: TrackerData): void {
		const t = this.#cache.get(id);
		if (!t) return;
		this.#cache.set(id, { ...t, data });
		// The list rows feed the Trackers manager's minis and trends, so an
		// optimistic log has to show there too, not only on widgets reading
		// `resolve()`.
		this.#syncList(id, { data });
	}

	#writeData(id: string, data: TrackerData): void {
		this.#ensureFlushHook();
		const t = this.#cache.get(id);
		if (!t) return;
		this.#setLocal(id, data);
		// `data` came from the optimistic cache, which already contains every
		// un-flushed tap, so the queued deltas are folded into this blob and
		// dropping them is what stops each tap being counted twice. One already on
		// the WIRE cannot be recalled and is waited for in `#flushOne` instead.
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
			// A delta already on the wire would land AFTER this blob and add itself to
			// a series that already counts it, so let it settle and then send the cache
			// as it stands.
			if (inflight) await inflight.catch(() => {});
			// The mirror of `#writeData`'s drop, for the other order: a tap that
			// arrived after this blob was scheduled is already in the cache about to be
			// sent, so leaving it queued sends it twice.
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
			// Deltas first, so the blob that follows carries the same totals.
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
