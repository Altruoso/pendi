// A tracker's meta + dated series live ON the tracker entity (the DB row), NOT on
// a dashboard placement — so every widget that points at the same tracker id, on
// any dashboard or device, shares ONE live series. The @pendi/widgets package
// can't reach the API client, so app-core owns this store and threads read
// (`resolveTracker` / `listTrackers`) + write (`logTracker` / `setTrackerData` /
// `updateTracker` / `createTracker` / `deleteTracker`) ports into the widget
// context. Mirrors tree-state.svelte.ts: a SvelteMap cache (a widget reading in a
// `$derived` re-renders the instant the series changes) + optimistic write with an
// 800 ms debounce + flush on page-hide, so rapid logging never hammers the API yet
// the last change still lands on close. The whole `data` blob is written WHOLESALE
// (never nested-MERGEd) so removing a day truly deletes it.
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

const SAVE_DEBOUNCE_MS = 800;

/**
 * Apply a wire patch to a cached tracker with the SERVER's own merge semantics.
 *
 * An absent key leaves the stored value — that part is just a spread. `target`
 * is the one that isn't: `null` means the user CLEARED the daily goal, and a
 * plain spread would write that null into a `Tracker`, whose `target` is a
 * number or nothing at all. The optimistic row would then disagree with the row
 * the server sends back, and a `t.target ?? shared` fallback would read the
 * cleared goal as still set. Deleting the key is what "no goal" has always
 * looked like everywhere else.
 */
function applyTrackerPatch(t: Tracker, patch: Partial<Tracker> | UpdateTrackerRequest): Tracker {
	const { target, ...rest } = patch;
	const next = { ...t, ...rest } as Tracker;
	if (target === null) delete next.target;
	else if (target !== undefined) next.target = target;
	return next;
}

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
					// No tracker backend in this mode: leave uncached so a later read retries,
					// unless the server is simply required (then treat as missing).
					if (err instanceof ServerRequiredError) this.#cache.set(id, null);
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

	/** Add `delta` to a day's value (defaults to today; +1 by default). Clamped at
	 *  0 — dropping to 0 deletes the day. Optimistic + debounced. */
	bump(id: string, date: string = todayISO(), delta = 1): void {
		const t = this.#cache.get(id);
		if (!t) return;
		const next = Math.max(0, (t.data.counts[date] ?? 0) + delta);
		this.setCount(id, date, next);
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

	#writeData(id: string, data: TrackerData): void {
		this.#ensureFlushHook();
		const t = this.#cache.get(id);
		if (!t) return;
		this.#cache.set(id, { ...t, data });
		// Keep the list snapshot in step with the cache: list rows feed the
		// Trackers manager's minis/trends, so an optimistic day log must show
		// there too, not only on widgets reading `resolve()`.
		this.#syncList(id, { data });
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
		// Fire-and-forget: the optimistic cache is locally authoritative; a failed
		// write is swallowed and a later resolve re-reads the server.
		void api.updateTracker(id, { data: t.data }).catch(() => {});
	}

	#syncList(id: string, patch: Partial<Tracker> | UpdateTrackerRequest): void {
		if (this.#list === undefined) return;
		this.#list = this.#list.map((t) => (t.id === id ? applyTrackerPatch(t, patch) : t));
	}

	#ensureFlushHook(): void {
		if (this.#listening || typeof document === 'undefined') return;
		this.#listening = true;
		const flushAll = () => {
			for (const id of [...this.#timers.keys()]) this.#flushOne(id);
		};
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden') flushAll();
		});
		window.addEventListener('pagehide', flushAll);
	}
}

export const trackerState = new TrackerStateStore();
