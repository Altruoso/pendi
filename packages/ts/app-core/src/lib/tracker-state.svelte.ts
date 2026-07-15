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
				} catch {
					this.#series.set(key, {});
				} finally {
					this.#seriesInflight.delete(key);
				}
			})();
		}
		return this.#series.get(key);
	}

	/** Drop a tracker's cached derived series (after a signal edit) so it refetches. */
	invalidateSeries(id: string): void {
		for (const key of [...this.#series.keys()]) {
			if (key.startsWith(`${id}|`)) this.#series.delete(key);
		}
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
		if (current) this.#cache.set(id, { ...current, ...patch } as Tracker);
		this.#syncList(id, patch);
		// A signal/source change means the derived series must be recomputed.
		if (patch.signal !== undefined || patch.source !== undefined) this.invalidateSeries(id);
		try {
			const t = await api.updateTracker(id, patch);
			this.#cache.set(id, t);
			this.#syncList(id, t);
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

	#syncList(id: string, patch: Partial<Tracker>): void {
		if (this.#list === undefined) return;
		this.#list = this.#list.map((t) => (t.id === id ? ({ ...t, ...patch } as Tracker) : t));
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
