import {
	SIZE_SPANS,
	spanToSize,
	GRID_BY_TYPE,
	type Dashboard,
	type DashboardState,
	type DashboardType,
	type DashboardSyncPort,
	type PlacedWidget,
	type WidgetSize
} from '@pendi/widget-sdk';

// The board persistence contract + grid config live in the neutral
// @pendi/widget-sdk; re-exported so `./dashboards.svelte.js` importers resolve.
export { GRID_BY_TYPE };
export type { Dashboard, DashboardState, DashboardType, DashboardSyncPort };

// The bare cache keys are the LEGACY unscoped ones from before owner tracking. Once
// an owner adopts the store every key is namespaced `<base>:<owner>`, so two
// accounts sharing a browser can never read each other's boards.
const KEY = 'pendi_dashboards';
// The ACTIVE board is per-device and never synced — a phone must not inherit the
// desktop board picked on a laptop — and pinned PER FORM FACTOR, so a choice made at
// one width never freezes the others.
const ACTIVE_KEY = 'pendi_dashboards_active';
// The default-set VERSION this device last seeded with: a user who deliberately
// clears a board must not be re-seeded on every load, yet a bumped default set has
// to reach already-seeded devices exactly once.
const SEED_KEY = 'pendi_dashboards_seeded';
// Bump when defaultWidgets() changes: that is what buys the one top-up/reflow pass
// in seedEmptyBoards.
const SEED_VERSION = '5';
// The store always intends a Home board for all three.
const DEVICE_TYPES: DashboardType[] = ['mobile', 'tablet', 'desktop'];
const newId = () => crypto.randomUUID().slice(0, 8);
const newUid = () => `w-${crypto.randomUUID().slice(0, 8)}`;

/** An explicit board pick at one form factor: which board, and WHEN. The
 *  timestamp arbitrates on breakpoint crossings — a pick made just now at one
 *  width must not lose to a pin left at another width weeks ago. */
type ActivePin = { id: string; at: number };
type ActivePins = Partial<Record<DashboardType, ActivePin>>;
function readActivePins(key: string, dashboards: Dashboard[]): ActivePins {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return {};
		if (raw.startsWith('{')) {
			const parsed = JSON.parse(raw) as Record<string, unknown>;
			const pins: ActivePins = {};
			for (const k of Object.keys(parsed) as DashboardType[]) {
				const v = parsed[k];
				// An un-timestamped entry (the earlier {factor: id} shape) reads as
				// infinitely old, so any explicit new pick outranks it.
				if (typeof v === 'string') pins[k] = { id: v, at: 0 };
				else if (v && typeof v === 'object' && typeof (v as ActivePin).id === 'string')
					pins[k] = { id: (v as ActivePin).id, at: Number((v as ActivePin).at) || 0 };
			}
			return pins;
		}
		// A legacy single-id pin is filed under THIS device's factor, so the first
		// load after the upgrade still shows what the user was looking at; every
		// other width resolves by type.
		const board = dashboards.find((d) => d.id === raw);
		return board ? { [deviceFactor()]: { id: raw, at: 0 } } : {};
	} catch {
		return {};
	}
}
function writeActivePin(key: string, factor: DashboardType, id: string, dashboards: Dashboard[]) {
	try {
		const pins = { ...readActivePins(key, dashboards), [factor]: { id, at: Date.now() } };
		localStorage.setItem(key, JSON.stringify(pins));
	} catch {
		/* session-only is fine */
	}
}
/** Drop every factor's pin that points at a deleted board. */
function scrubPins(key: string, id: string, dashboards: Dashboard[]) {
	try {
		const pins = readActivePins(key, dashboards);
		for (const k of Object.keys(pins) as DashboardType[]) {
			if (pins[k]?.id === id) delete pins[k];
		}
		localStorage.setItem(key, JSON.stringify(pins));
	} catch {
		/* session-only is fine */
	}
}

/** This device's form factor from the viewport — the fallback when no board is
 *  pinned at this width. */
function deviceFactor(): DashboardType {
	if (typeof window === 'undefined' || !window.matchMedia) return 'mobile';
	if (window.matchMedia('(min-width: 1024px)').matches) return 'desktop';
	if (window.matchMedia('(min-width: 768px)').matches) return 'tablet';
	return 'mobile';
}

/** Fallback order when no board matches the factor exactly: degrade to the NEAREST
 *  form factor, never straight to mobile — a 900px window holding only a mobile and
 *  a desktop board should show the desktop one, not the phone board. */
const NEAREST: Record<DashboardType, DashboardType[]> = {
	desktop: ['desktop', 'tablet', 'mobile'],
	tablet: ['tablet', 'desktop', 'mobile'],
	mobile: ['mobile', 'tablet', 'desktop']
};

/** Which board THIS device shows AT THIS WIDTH. Never inherited via server sync. */
function resolveActiveId(dashboards: Dashboard[], pins: ActivePins): string {
	const factor = deviceFactor();
	const pinned = pins[factor];
	if (pinned && dashboards.some((d) => d.id === pinned.id)) return pinned.id;
	for (const t of NEAREST[factor]) {
		const hit = dashboards.find((d) => d.type === t);
		if (hit) return hit.id;
	}
	return dashboards[0].id;
}

const w = (
	id: string,
	size: WidgetSize,
	x: number,
	y: number,
	ww: number,
	hh: number
): PlacedWidget => ({ uid: `w-${id}`, type: id, size, x, y, w: ww, h: hh });

// A dense home, so nobody has to know to "+ Add". Tuned PER TYPE to FILL its grid:
// the widest widget is 3 columns, so a 7-column board seeded with panels alone sits
// half-empty. Every widget renders well at every size (registry: ALL_SIZES).
function defaultWidgets(type: DashboardType): PlacedWidget[] {
	if (type === 'desktop')
		return [
			w('your-day', 'block', 0, 0, 2, 2),
			w('wellbeing', 'block', 2, 0, 2, 2),
			w('day-digest', 'block', 4, 0, 2, 2),
			w('todos', 'tall', 6, 0, 1, 2),
			w('weather', 'wide', 0, 2, 2, 1),
			w('make-room', 'wide', 2, 2, 2, 1),
			w('motivator', 'wide', 4, 2, 2, 1),
			w('media', 'tile', 6, 2, 1, 1)
		];
	if (type === 'tablet')
		return [
			w('your-day', 'block', 0, 0, 2, 2),
			w('wellbeing', 'block', 2, 0, 2, 2),
			w('weather', 'tile', 0, 2, 1, 1),
			w('todos', 'tile', 1, 2, 1, 1),
			w('make-room', 'tile', 2, 2, 1, 1),
			w('motivator', 'tile', 3, 2, 1, 1),
			w('day-digest', 'block', 0, 3, 2, 2),
			w('media', 'block', 2, 3, 2, 2)
		];
	// mobile: the morning glance up top, so it fits about two viewports.
	return [
		w('your-day', 'wide', 0, 0, 2, 1),
		w('weather', 'tile', 0, 1, 1, 1),
		w('todos', 'tile', 1, 1, 1, 1),
		w('wellbeing', 'wide', 0, 2, 2, 1),
		w('day-digest', 'block', 0, 3, 2, 2),
		w('motivator', 'tile', 0, 5, 1, 1)
	];
}

// Every seed ever shipped. A board still matching one byte-for-byte was auto-seeded
// and never arranged, so a reflow destroys nothing. ADD an entry here on the next
// reflow — rewriting one makes the boards it identifies unrecognisable as untouched.
function legacyDefaultWidgets(type: DashboardType): PlacedWidget[][] {
	if (type === 'desktop')
		return [
			// pre-v3
			[
				w('your-day', 'panel', 0, 0, 3, 2),
				w('wellbeing', 'canvas', 3, 0, 3, 3),
				w('motivator', 'banner', 0, 2, 3, 1),
				w('day-digest', 'panel', 0, 3, 3, 2)
			],
			// v3 — the dense 6-column home
			[
				w('your-day', 'block', 0, 0, 2, 2),
				w('wellbeing', 'block', 2, 0, 2, 2),
				w('day-digest', 'block', 4, 0, 2, 2),
				w('weather', 'wide', 0, 2, 2, 1),
				w('todos', 'tile', 2, 2, 1, 1),
				w('make-room', 'tile', 3, 2, 1, 1),
				w('motivator', 'tile', 4, 2, 1, 1),
				w('media', 'tile', 5, 2, 1, 1)
			]
		];
	if (type === 'tablet')
		return [
			[
				w('your-day', 'wide', 0, 0, 2, 1),
				w('wellbeing', 'block', 2, 0, 2, 2),
				w('motivator', 'wide', 0, 1, 2, 1),
				w('day-digest', 'block', 0, 2, 2, 2)
			]
		];
	return [
		// pre-v3
		[
			w('your-day', 'wide', 0, 0, 2, 1),
			w('motivator', 'wide', 0, 1, 2, 1),
			w('wellbeing', 'block', 0, 2, 2, 2),
			w('day-digest', 'block', 0, 4, 2, 2)
		],
		// v3/v4 — the tile-pair stack
		[
			w('your-day', 'wide', 0, 0, 2, 1),
			w('weather', 'tile', 0, 1, 1, 1),
			w('todos', 'tile', 1, 1, 1, 1),
			w('wellbeing', 'block', 0, 2, 2, 2),
			w('motivator', 'wide', 0, 4, 2, 1),
			w('day-digest', 'block', 0, 5, 2, 2)
		]
	];
}

/** True when a board's widgets are byte-for-byte one of its type's auto-seeds — i.e.
 *  it was never customized, so a reflow can destroy no arrangement. */
function isUntouchedDefault(board: Dashboard): boolean {
	const eq = (a: PlacedWidget, b: PlacedWidget) =>
		a.uid === b.uid &&
		a.type === b.type &&
		a.size === b.size &&
		a.x === b.x &&
		a.y === b.y &&
		a.w === b.w &&
		a.h === b.h;
	return legacyDefaultWidgets(board.type).some(
		(seed) =>
			seed.length === board.widgets.length &&
			seed.every((sw) => board.widgets.some((cw) => eq(sw, cw)))
	);
}

// One Home board per device type, each laid out for its grid, so the active board
// always fits the screen it resolves on.
function defaultState(): DashboardState {
	const home = (type: DashboardType): Dashboard => ({
		id: `home-${type}`,
		name: 'Home',
		type,
		widgets: defaultWidgets(type)
	});
	const dashboards: Dashboard[] = [home('mobile'), home('tablet'), home('desktop')];
	const factor = deviceFactor();
	const active = dashboards.find((d) => d.type === factor) ?? dashboards[0];
	return { version: 1, dashboards, activeId: active.id };
}

type GeomNode = { id?: string; x?: number; y?: number; w?: number; h?: number };

/**
 * The user's dashboards — a per-device localStorage store (mirrors prefs). The
 * on-disk shape is the future on-wire shape, so server-sync is a non-breaking
 * migration. Unknown widget types are dropped on load.
 */
export class DashboardStore {
	state = $state<DashboardState>(defaultState());
	private started = false;
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive private bookkeeping, never rendered
	private knownTypes: ReadonlySet<string> = new Set();
	private port: DashboardSyncPort | null = null;
	private syncLoaded = false;
	/** The identity this cache belongs to (`user:<id>` / `local`), set by
	 *  {@link adopt}. NULL until adopted — legacy unscoped keys, so a surface that
	 *  never adopts (e.g. BYOK) behaves exactly as before. */
	private owner: string | null = null;
	/** Bumped on every owner change. Async work captures the epoch it was issued
	 *  under and bails if the store has moved on, so a stale in-flight load can never
	 *  write one identity's boards into another's state, namespace, or server row. */
	private epoch = 0;
	private flushHooked = false;
	/** True only once we have reconciled with the server (loaded its board, or seeded
	 *  an empty one). Until then we NEVER push: a fresh device's default board would
	 *  clobber another device's real one before its load lands. */
	private serverReconciled = false;
	/** Boards created BEFORE the reconcile landed — the load's wholesale replace
	 *  unions these in (and pushes) instead of silently deleting a just-made view. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive private bookkeeping, never rendered
	private pendingLocalIds = new Set<string>();
	/** True once the user explicitly picked/created a board this session — the server
	 *  load then keeps that choice instead of re-resolving it away. */
	private userPicked = false;
	/** True once THIS session changed something. An untouched session never pushes: a
	 *  stale tab flushing its boot snapshot on hide/close would erase boards saved
	 *  from another device in the meantime. */
	private dirty = false;
	private saveTimer: ReturnType<typeof setTimeout> | undefined;
	private mqls: MediaQueryList[] = [];
	private resolveReady!: () => void;
	/** Resolves once the server board has loaded (or failed to). A caller mutating the
	 *  board right after mount awaits this so the one-time load cannot clobber the
	 *  change. Re-created on adoption, so it always tracks the CURRENT owner's load. */
	ready: Promise<void> = new Promise((r) => (this.resolveReady = r));

	/** The storage key for `base` under the current owner (legacy bare key
	 *  until someone adopts). */
	private k(base: string): string {
		return this.owner ? `${base}:${this.owner}` : base;
	}

	/**
	 * Bind the store to an identity — `user:<id>` when signed in, `local` for the
	 * on-device profile. Each owner gets its OWN namespaced cache (boards, pins, seed
	 * marker), so an account switch on a shared browser starts from ITS boards while
	 * the previous owner's cache stays intact for their return.
	 *
	 * A signed-in identity never takes over the pre-ownership unscoped cache: its
	 * provenance is unknown and it must not even FLASH before the load lands. It is
	 * PARKED aside (`<base>_legacy`) rather than deleted, so no later signup inherits
	 * it AND the one identity that legitimately owns it can still claim it — `local`,
	 * which has no server row to restore from and on a pre-ownership native install IS
	 * those boards.
	 *
	 * DELIBERATELY NO FLUSH of the previous owner. The sync port's save closure
	 * resolves its bearer per request, so a flush issued at switch time would write the
	 * PREVIOUS identity's boards under the NEW identity's session. At worst the last
	 * sub-second of edits is dropped; never cross-saved.
	 *
	 * Re-adopting the same owner is a no-op. A different owner re-arms server sync, so
	 * the configureSync that follows loads THAT owner's row.
	 */
	adopt(owner: string) {
		if (this.owner === owner) return;
		this.owner = owner;
		this.epoch++;
		clearTimeout(this.saveTimer);
		this.saveTimer = undefined;
		this.port = null;
		this.syncLoaded = false;
		this.serverReconciled = false;
		this.dirty = false;
		this.userPicked = false;
		this.pendingLocalIds.clear();
		// Settle the superseded generation's promise so nothing that captured it
		// awaits forever, then start a fresh one.
		this.resolveReady();
		this.ready = new Promise((r) => (this.resolveReady = r));
		let cached: DashboardState | null = null;
		try {
			const scoped = localStorage.getItem(this.k(KEY));
			if (scoped) {
				cached = JSON.parse(scoped) as DashboardState;
			} else if (owner === 'local') {
				// Claim the parked cache (preferred — it is the pre-ownership original),
				// else the still-unscoped one, into the local namespace.
				for (const base of [KEY, ACTIVE_KEY, SEED_KEY]) {
					const v = localStorage.getItem(`${base}_legacy`) ?? localStorage.getItem(base);
					if (v !== null) localStorage.setItem(`${base}:${owner}`, v);
					localStorage.removeItem(`${base}_legacy`);
					localStorage.removeItem(base);
				}
				const claimed = localStorage.getItem(this.k(KEY));
				if (claimed) cached = JSON.parse(claimed) as DashboardState;
			} else if (localStorage.getItem(KEY) !== null) {
				// Park it and start from defaults. Nothing of it is written under this
				// owner's keys, so an interrupted first reconcile can never resurrect
				// it as this owner's trusted cache.
				for (const base of [KEY, ACTIVE_KEY, SEED_KEY]) {
					const v = localStorage.getItem(base);
					if (v !== null) {
						localStorage.setItem(`${base}_legacy`, v);
						localStorage.removeItem(base);
					}
				}
			}
		} catch {
			cached = null;
		}
		if (cached?.version === 1 && Array.isArray(cached.dashboards) && cached.dashboards.length) {
			const dashboards = cached.dashboards.map((d) => ({
				...d,
				widgets: (d.widgets ?? []).filter(
					(w) =>
						w &&
						typeof w.type === 'string' &&
						// Before init() registers the catalog we can't judge types — keep
						// them; init()'s own load (or the server reconcile) filters later.
						(this.knownTypes.size === 0 || this.knownTypes.has(w.type))
				)
			}));
			this.state = {
				version: 1,
				dashboards,
				activeId: resolveActiveId(dashboards, readActivePins(this.k(ACTIVE_KEY), dashboards))
			};
		} else {
			this.state = defaultState();
		}
	}

	init(knownTypes: ReadonlySet<string>) {
		this.knownTypes = knownTypes;
		if (this.started) return;
		this.started = true;
		// The active board follows the viewport LIVE, so dragging a window from phone
		// to desktop width flips the shell to the sidebar without a refresh.
		if (typeof window !== 'undefined' && window.matchMedia) {
			const reresolve = () => {
				if (!this.state.dashboards.length) return;
				const factor = deviceFactor();
				const pins = readActivePins(this.k(ACTIVE_KEY), this.state.dashboards);
				const next = resolveActiveId(this.state.dashboards, pins);
				if (next === this.state.activeId) return;
				// Recency arbitration, wide bands only: a board picked more recently than
				// anything pinned at the destination width TRAVELS — it becomes that
				// width's pin rather than being reverted to a months-old one. The phone
				// band (<768) is exempt, so a narrow window always lands on
				// width-appropriate content.
				const current = this.state.activeId;
				if (factor !== 'mobile' && this.state.dashboards.some((d) => d.id === current)) {
					const currentAt = Math.max(
						0,
						...Object.values(pins)
							.filter((p): p is ActivePin => !!p && p.id === current)
							.map((p) => p.at)
					);
					const destAt = pins[factor]?.at ?? -1;
					if (currentAt > 0 && currentAt > destAt) {
						writeActivePin(this.k(ACTIVE_KEY), factor, current, this.state.dashboards);
						return;
					}
				}
				this.state.activeId = next;
			};
			// Keep references to the MediaQueryLists for the listeners' lifetime —
			// some engines have GC'd unreferenced lists, silently dropping the events.
			this.mqls = ['(min-width: 1024px)', '(min-width: 768px)'].map((q) => window.matchMedia(q));
			for (const m of this.mqls) m.addEventListener('change', reresolve);
		}
		try {
			const raw = localStorage.getItem(this.k(KEY));
			if (!raw) return;
			const parsed = JSON.parse(raw) as DashboardState;
			if (parsed?.version === 1 && Array.isArray(parsed.dashboards) && parsed.dashboards.length) {
				const dashboards = parsed.dashboards.map((d) => ({
					...d,
					widgets: (d.widgets ?? []).filter(
						(w) => w && typeof w.type === 'string' && knownTypes.has(w.type)
					)
				}));
				this.state = {
					version: 1,
					dashboards,
					activeId: resolveActiveId(dashboards, readActivePins(this.k(ACTIVE_KEY), dashboards))
				};
			}
		} catch {
			/* a broken record just means the default dashboard */
		}
		// Upgrade a legacy single-id pin to the per-factor shape NOW, filed under this
		// width — otherwise a later read at another width re-files it there and
		// re-glues one board to every width.
		try {
			const rawPin = localStorage.getItem(this.k(ACTIVE_KEY));
			if (rawPin && !rawPin.startsWith('{'))
				localStorage.setItem(
					this.k(ACTIVE_KEY),
					JSON.stringify(readActivePins(this.k(ACTIVE_KEY), this.state.dashboards))
				);
		} catch {
			/* session-only is fine */
		}
	}

	private persist() {
		this.dirty = true;
		try {
			localStorage.setItem(this.k(KEY), JSON.stringify(this.state));
		} catch {
			/* session-only is fine */
		}
		this.queueSave();
	}

	/**
	 * Wire up server sync (idempotent). Loads the server copy once — if present it
	 * wins (last-write-wins across devices); if absent, the local board seeds the
	 * server. Unknown widget types are dropped (a retired type can't break a board).
	 */
	configureSync(port: DashboardSyncPort) {
		this.port = port;
		if (this.syncLoaded) return;
		this.syncLoaded = true;
		// Flush a pending debounced save when the app backgrounds or closes, so a last
		// change is not lost before its 800 ms timer fires. `visibilitychange→hidden`
		// is the reliable signal — the page is still alive, so the request can
		// complete; `pagehide` covers reload/close.
		if (typeof document !== 'undefined' && !this.flushHooked) {
			// Once per app lifetime, not per configureSync — adopting a new owner
			// re-arms sync, and re-registering here would stack duplicate flushes.
			this.flushHooked = true;
			const flush = () => this.flushSave();
			document.addEventListener('visibilitychange', () => {
				if (document.visibilityState === 'hidden') flush();
			});
			window.addEventListener('pagehide', flush);
		}
		// The load may still be in flight when a different identity adopts the store
		// (same-tab logout → login), so everything below bails on an epoch mismatch.
		// The resolver is captured too, so a stale load settles ITS generation's
		// `ready` rather than the new owner's.
		const epoch = this.epoch;
		const resolveReady = this.resolveReady;
		void port
			.load()
			.then((remote) => {
				if (epoch !== this.epoch) return;
				const server = (remote?.dashboards ?? [])
					.filter((d) => d && Array.isArray(d.widgets))
					.map((d) => ({
						...d,
						widgets: d.widgets.filter((w) => w && this.knownTypes.has(w.type))
					}));
				if (server.length) {
					// Boards made HERE while the load was in flight are not in the server
					// copy — union them in (and push below) rather than deleting a view
					// the user just made.
					const pendingLocal = this.state.dashboards.filter(
						(d) => this.pendingLocalIds.has(d.id) && !server.some((s) => s.id === d.id)
					);
					const dashboards = [...server, ...pendingLocal];
					// The active board is per-device: resolve it from THIS device's pin +
					// viewport, never from `remote.activeId`, which is another device's
					// choice and would force e.g. the desktop board onto a phone. One
					// exception — a board picked while the request was in flight stays
					// put, because the load must not undo a switch it raced.
					const keep = this.userPicked && dashboards.some((d) => d.id === this.state.activeId);
					this.state = {
						version: 1,
						dashboards,
						activeId: keep
							? this.state.activeId
							: resolveActiveId(dashboards, readActivePins(this.k(ACTIVE_KEY), dashboards))
					};
					try {
						localStorage.setItem(this.k(KEY), JSON.stringify(this.state));
					} catch {
						/* cache best-effort */
					}
					this.serverReconciled = true;
					if (pendingLocal.length) {
						this.dirty = true;
						this.queueSave();
					}
				} else {
					// An empty server row: seed it from this device. Safe because a scoped
					// cache holds only its own owner's writes (adopt() parks the
					// pre-ownership one rather than carrying it into a namespace), so a
					// brand-new account arrives here holding the promised defaults.
					this.serverReconciled = true;
					this.dirty = true;
					this.queueSave();
				}
				this.seedEmptyBoards();
				this.pendingLocalIds.clear();
			})
			.catch(() => {
				// Offline / load failed: stay on the local board, and leave
				// `serverReconciled` false so nothing pushes over the real one.
			})
			.finally(() => resolveReady());
	}

	/** Debounced push of the whole board. A no-op until the reconcile lands (a fresh
	 *  device's default must not overwrite the real board during the load window) and
	 *  while this session is clean (a stale snapshot must not clobber a newer board
	 *  saved from another device). */
	private queueSave() {
		if (!this.port || !this.serverReconciled || !this.dirty) return;
		clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => {
			const epoch = this.epoch;
			void this.port
				?.save(this.state)
				.then(() => {
					// Clean again, so an idle tab's visibility flush stops re-pushing
					// the same snapshot forever.
					if (epoch === this.epoch) this.dirty = false;
				})
				.catch(() => {});
		}, 800);
	}

	/** Save now, cancelling any pending debounce — for the app backgrounding or
	 *  closing. Fire-and-forget ON PURPOSE: a pagehide handler cannot await, so the
	 *  (keepalive) request only has to be ISSUED before the document is torn down. */
	private flushSave() {
		if (!this.port || !this.serverReconciled || !this.dirty) return;
		clearTimeout(this.saveTimer);
		this.saveTimer = undefined;
		const epoch = this.epoch;
		void this.port
			.save(this.state)
			.then(() => {
				if (epoch === this.epoch) this.dirty = false;
			})
			.catch(() => {});
	}

	/** Awaitable {@link flushSave} for a caller about to leave the page ON PURPOSE
	 *  (the Tree Studio): the return trip's reconcile drops anything unsynced, so a
	 *  just-added widget has to be on the server before the navigation. The `ready`
	 *  wait is bounded so a click right after mount cannot hang navigation, and `port`
	 *  is checked FIRST — in never-synced modes `configureSync` never runs, so `ready`
	 *  never resolves. */
	async flush(): Promise<void> {
		if (!this.port) return;
		const bounded = (p: Promise<unknown>, ms: number) =>
			Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))]);
		await bounded(this.ready, 2000);
		if (!this.serverReconciled || !this.dirty) return;
		clearTimeout(this.saveTimer);
		this.saveTimer = undefined;
		const epoch = this.epoch;
		try {
			// Bounded too, so a hung request cannot hang the navigation. The request
			// is not cancelled and may still land; `dirty` clears only on the save
			// resolving, never on the timeout.
			await bounded(
				this.port.save(this.state).then(() => {
					if (epoch === this.epoch) this.dirty = false;
				}),
				5000
			);
		} catch {
			/* best-effort — the pagehide flush and next debounce retry */
		}
	}

	/** Make sure the home is never blank at any width, in two parts:
	 *
	 *  1. GUARANTEE a Home board per device type — a state written by an older build
	 *     can lack the tablet/desktop board and strand those widths. Ungated.
	 *  2. TOP UP an EMPTY board and REFLOW one still holding an untouched older
	 *     default, gated on {@link SEED_VERSION} so it runs at most once per new
	 *     default set: a board deliberately emptied must not be re-seeded every load,
	 *     and a board actually arranged matches no default signature at all. */
	private seedEmptyBoards() {
		let changed = false;
		let boards = [...this.state.dashboards];
		for (const type of DEVICE_TYPES) {
			if (boards.some((d) => d.type === type)) continue;
			boards.push({ id: `home-${type}`, name: 'Home', type, widgets: defaultWidgets(type) });
			changed = true;
		}
		let canSeed = false;
		try {
			canSeed = localStorage.getItem(this.k(SEED_KEY)) !== SEED_VERSION;
		} catch {
			// No storage means no memory of having run, so never risk re-seeding.
		}
		if (canSeed) {
			boards = boards.map((d) => {
				if (d.widgets.length > 0 && !isUntouchedDefault(d)) return d;
				changed = true;
				return { ...d, widgets: defaultWidgets(d.type) };
			});
			try {
				localStorage.setItem(this.k(SEED_KEY), SEED_VERSION);
			} catch {
				/* best-effort */
			}
		}
		if (changed) {
			this.state.dashboards = boards;
			this.persist();
		}
	}

	get all(): Dashboard[] {
		return this.state.dashboards;
	}
	get active(): Dashboard {
		return (
			this.state.dashboards.find((d) => d.id === this.state.activeId) ?? this.state.dashboards[0]
		);
	}
	get grid() {
		return GRID_BY_TYPE[this.active.type];
	}

	setActive(id: string) {
		if (this.state.dashboards.some((d) => d.id === id)) {
			this.state.activeId = id;
			this.userPicked = true;
			// The choice sticks for THIS width only; other widths keep theirs.
			writeActivePin(this.k(ACTIVE_KEY), deviceFactor(), id, this.state.dashboards);
			this.persist();
		}
	}

	addDashboard(type: DashboardType) {
		const id = newId();
		const n = this.state.dashboards.filter((d) => d.type === type).length + 1;
		const name = `${type[0].toUpperCase()}${type.slice(1)}${n > 1 ? ` ${n}` : ''}`;
		this.state.dashboards = [
			...this.state.dashboards,
			{ id, name, type, widgets: defaultWidgets(type) }
		];
		this.state.activeId = id;
		this.userPicked = true;
		// Made before the reconcile landed, so the load must union it in rather than
		// replace it away.
		if (!this.serverReconciled) this.pendingLocalIds.add(id);
		writeActivePin(this.k(ACTIVE_KEY), deviceFactor(), id, this.state.dashboards);
		this.persist();
	}

	/** Rename a board in place (the switcher's inline edit) — autosaves. */
	rename(id: string, name: string) {
		const trimmed = name.trim();
		if (!trimmed) return;
		this.state.dashboards = this.state.dashboards.map((d) =>
			d.id === id ? { ...d, name: trimmed } : d
		);
		this.dirty = true;
		this.queueSave();
	}

	removeDashboard(id: string) {
		if (this.state.dashboards.length <= 1) return; // always keep one
		this.state.dashboards = this.state.dashboards.filter((d) => d.id !== id);
		this.pendingLocalIds.delete(id);
		scrubPins(this.k(ACTIVE_KEY), id, this.state.dashboards);
		if (this.state.activeId === id) {
			this.state.activeId = resolveActiveId(
				this.state.dashboards,
				readActivePins(this.k(ACTIVE_KEY), this.state.dashboards)
			);
		}
		this.persist();
	}

	private updateActive(fn: (ws: PlacedWidget[]) => PlacedWidget[]) {
		this.state.dashboards = this.state.dashboards.map((d) =>
			d.id === this.state.activeId ? { ...d, widgets: fn(d.widgets) } : d
		);
	}

	/**
	 * Place a new widget in the FIRST GAP it fits, never at `max(y + h)`. The board
	 * runs `float: true`, so nothing compacts upward to close a hole, and appending
	 * below the last row on a 2-column phone lands several screens down — an add that
	 * worked, reading as an add that failed. The caller scrolls to it as well, because
	 * a gap can be below the fold too.
	 */
	add(type: string, size: WidgetSize, config?: Record<string, unknown>): string {
		const { w, h } = SIZE_SPANS[size];
		const uid = newUid();
		this.updateActive((ws) => {
			const cols = GRID_BY_TYPE[this.active.type].columns;
			// Clamp to the board: a span wider than the grid fits nowhere, so scanning
			// for it just runs to the bottom.
			const pw = Math.min(w, cols);
			const hits = (x: number, y: number) =>
				ws.some((p) => x < p.x + p.w && p.x < x + pw && y < p.y + p.h && p.y < y + h);
			const bottom = ws.reduce((m, p) => Math.max(m, p.y + p.h), 0);
			// First free cell, left-to-right then down. A new row below the last one is
			// always free, so the scan always terminates somewhere.
			const spot = () => {
				for (let y = 0; y <= bottom; y++) {
					for (let x = 0; x + pw <= cols; x++) if (!hits(x, y)) return { x, y };
				}
				return { x: 0, y: bottom };
			};
			return [...ws, { uid, type, size, ...spot(), w: pw, h, ...(config ? { config } : {}) }];
		});
		this.persist();
		return uid;
	}

	remove(uid: string) {
		this.updateActive((ws) => ws.filter((p) => p.uid !== uid));
		this.persist();
	}

	resize(uid: string, size: WidgetSize) {
		const { w, h } = SIZE_SPANS[size];
		this.updateActive((ws) => ws.map((p) => (p.uid === uid ? { ...p, size, w, h } : p)));
		this.persist();
	}

	/** Merge a patch into a placement's own config and persist it. Config rides the
	 *  wire, so it is mirrored to the server wherever sync is configured. */
	setConfig(uid: string, patch: Record<string, unknown>) {
		this.updateActive((ws) =>
			ws.map((p) => (p.uid === uid ? { ...p, config: { ...p.config, ...patch } } : p))
		);
		this.persist();
	}

	/** Like {@link setConfig}, but for a placement on WHICHEVER board holds it, active
	 *  board first — the seeded default uids repeat across the Home boards, so an
	 *  ambiguous uid resolves to the board the user is looking at. False when no board
	 *  holds it. For the Tree Studio return trip, which must fill the widget it was
	 *  launched from even if the active board re-resolved while the user was away. */
	setConfigAnywhere(uid: string, patch: Record<string, unknown>): boolean {
		const holds = (d: Dashboard) => d.widgets.some((p) => p.uid === uid);
		const target = holds(this.active) ? this.active : this.state.dashboards.find(holds);
		if (!target) return false;
		this.state.dashboards = this.state.dashboards.map((d) =>
			d.id !== target.id
				? d
				: {
						...d,
						widgets: d.widgets.map((p) =>
							p.uid === uid ? { ...p, config: { ...p.config, ...patch } } : p
						)
					}
		);
		this.persist();
		return true;
	}

	/** Write gridstack geometry back after a drag/resize (no array reorder). */
	applyGeometry(nodes: GeomNode[]) {
		let changed = false;
		this.updateActive((ws) =>
			ws.map((p) => {
				const n = nodes.find((nn) => nn.id === p.uid);
				if (!n) return p;
				const x = n.x ?? p.x;
				const y = n.y ?? p.y;
				const w = n.w ?? p.w;
				const h = n.h ?? p.h;
				if (x === p.x && y === p.y && w === p.w && h === p.h) return p;
				changed = true;
				return { ...p, x, y, w, h, size: spanToSize(w, h) };
			})
		);
		if (changed) this.persist();
	}
}

export const dashboards = new DashboardStore();
