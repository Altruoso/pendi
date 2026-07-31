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

// The board persistence contract + grid config now live in the neutral
// @pendi/widget-sdk. Re-exported here so existing `./dashboards.svelte.js`
// imports (board.svelte, the catalog barrel) keep resolving unchanged.
export { GRID_BY_TYPE };
export type { Dashboard, DashboardState, DashboardType, DashboardSyncPort };

// Local cache keys. The bare names are the LEGACY unscoped keys from before
// owner tracking; once an owner adopts the store (a signed-in account, or the
// on-device profile) every key is namespaced `<base>:<owner>` so two accounts
// sharing a browser can never read each other's boards — a new signup must get
// its own fresh default, not whatever the previous account left cached.
const KEY = 'pendi_dashboards';
// The ACTIVE board is per-device and never synced: a phone must not inherit the
// desktop board you picked on a laptop. Pins live PER FORM FACTOR — one choice
// for phone width, one for tablet, one for desktop — so a board picked at one
// width never freezes the others: crossing a breakpoint lands on THAT width's
// pin when you made one, else the board matching the width.
const ACTIVE_KEY = 'pendi_dashboards_active';
// Records the default-set VERSION this device last topped up empty boards with, so
// a user who later deliberately clears a board isn't re-seeded on every load — yet
// a bumped default set (e.g. tablet/desktop finally get their own layouts) reaches
// already-seeded devices exactly once.
const SEED_KEY = 'pendi_dashboards_seeded';
// Bump when defaultWidgets() changes so empty boards get one fresh top-up pass —
// and boards still holding an UNTOUCHED older default get reflowed to it once
// (see seedEmptyBoards). v3: dense desktop/tablet homes; v4: 7-column desktop;
// v5: mobile morning-glance stack (wellbeing strip, digest above the motivator).
const SEED_VERSION = '5';
// Every device factor gets its own Home board; the store always intends all three.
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
		// Legacy single-id pin (it used to win at EVERY width): file it under THIS
		// device's current factor, so the first load after the upgrade keeps showing
		// exactly what the user was looking at; other widths resolve by type.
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

/** This device's form factor from the viewport — the fallback when you haven't
 *  pinned a board on THIS device. Desktop ≥1024, tablet ≥768, else mobile. */
function deviceFactor(): DashboardType {
	if (typeof window === 'undefined' || !window.matchMedia) return 'mobile';
	if (window.matchMedia('(min-width: 1024px)').matches) return 'desktop';
	if (window.matchMedia('(min-width: 768px)').matches) return 'tablet';
	return 'mobile';
}

/** Fallback order when no board matches the factor exactly: degrade to the
 *  NEAREST form factor, never straight to mobile — a 900px window with only a
 *  mobile and a desktop board should show the desktop one (the shell already
 *  renders wide types with the sidebar from 768px up), not the phone board. */
const NEAREST: Record<DashboardType, DashboardType[]> = {
	desktop: ['desktop', 'tablet', 'mobile'],
	tablet: ['tablet', 'desktop', 'mobile'],
	mobile: ['mobile', 'tablet', 'desktop']
};

/** Which board THIS device shows AT THIS WIDTH: the pin you made at this form
 *  factor if the board still exists, else the nearest width-matching board,
 *  else the first. Never inherited via server sync. */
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

// A dense, useful-out-of-the-box home so a signed-in user lands on a real
// dashboard — not two oversized cards — and never has to know to "+ Add". Tuned
// PER TYPE to FILL its grid: the widest widget is 3 columns, so on the 7-col
// desktop the OLD all-`panel`/`canvas` seed could only sit 2 across; these use
// small tiles + a couple of 2×2 anchors so each grid reads as the multi-column
// board it is (desktop fills 7 columns, tablet 4, phone a comfortable 2-up stack).
// Every widget renders well at every size (registry: ALL_SIZES), so a 1×1 tile is
// a real, legible card. Extra widgets (tree …) stay one "+ Add" away.
function defaultWidgets(type: DashboardType): PlacedWidget[] {
	if (type === 'desktop')
		// 7 cols: three 2×2 anchors + a tall to-dos fill the top band across all
		// seven; a strip of three wides + a tile fills the next — so the grid reads
		// as the wide 7-column board it is, never sitting half-empty.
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
		// 4 cols: two 2×2 anchors, a 4-across tile strip, two more anchors.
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
	// mobile — 2 cols: the morning glance up top (your day, the weather/todos tile
	// pair, the wellbeing strip, the digest) so it fits about two viewports; the
	// motivator closes the stack as a small tile.
	return [
		w('your-day', 'wide', 0, 0, 2, 1),
		w('weather', 'tile', 0, 1, 1, 1),
		w('todos', 'tile', 1, 1, 1, 1),
		w('wellbeing', 'wide', 0, 2, 2, 1),
		w('day-digest', 'block', 0, 3, 2, 2),
		w('motivator', 'tile', 0, 5, 1, 1)
	];
}

// The exact seeds shipped BEFORE the v3 dense homes. A board whose widgets still
// match one byte-for-byte was auto-seeded and never arranged, so it's safe to
// reflow to the new layout; anything the user moved/resized/added to won't match
// and is left alone. Add a new entry here (not a rewrite) on the next reflow.
function legacyDefaultWidgets(type: DashboardType): PlacedWidget[][] {
	if (type === 'desktop')
		return [
			// pre-v3: the original 2-across panel/canvas seed.
			[
				w('your-day', 'panel', 0, 0, 3, 2),
				w('wellbeing', 'canvas', 3, 0, 3, 3),
				w('motivator', 'banner', 0, 2, 3, 1),
				w('day-digest', 'panel', 0, 3, 3, 2)
			],
			// v3: the dense 6-column home, superseded by the 7-column layout above.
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
		// pre-v3: the original four-widget stack.
		[
			w('your-day', 'wide', 0, 0, 2, 1),
			w('motivator', 'wide', 0, 1, 2, 1),
			w('wellbeing', 'block', 0, 2, 2, 2),
			w('day-digest', 'block', 0, 4, 2, 2)
		],
		// v3/v4: the tile-pair stack, superseded by the v5 morning-glance layout.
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

/** True when a board's widgets are byte-for-byte one of the older auto-seeds for
 *  its type — i.e. it was never customized, so reflowing it to the new default
 *  can't destroy any arrangement the user made. */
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

// A fresh user gets one Home board per device type, each laid out for its grid, so
// the active board (resolved per device from the viewport) always fits the screen.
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
	 *  {@link adopt}. Null until adopted — legacy unscoped keys, so surfaces
	 *  that never adopt (e.g. BYOK) behave exactly as before. */
	private owner: string | null = null;
	/** Bumped on every owner change. Async work started for one owner (the
	 *  server load, a debounced save's completion) captures the epoch it was
	 *  issued under and bails if the store has moved on — a stale in-flight
	 *  load must never write one identity's boards into another's state,
	 *  namespace, or server row. */
	private epoch = 0;
	private flushHooked = false;
	/** True only after we've reconciled with the server (loaded its board, or
	 *  seeded an empty one). Until then we NEVER push to the server — otherwise a
	 *  fresh device (empty localStorage → default board) would save that default
	 *  and clobber another device's real board before its load lands. */
	private serverReconciled = false;
	/** Boards created BEFORE the reconcile landed — the load's wholesale replace
	 *  unions these in (and pushes) instead of silently deleting a just-made view. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive private bookkeeping, never rendered
	private pendingLocalIds = new Set<string>();
	/** True once the user explicitly picked/created a board this session — the
	 *  server load then keeps that choice instead of re-resolving it away. */
	private userPicked = false;
	/** True once THIS session actually changed something. Untouched sessions never
	 *  push: a stale tab flushing its boot snapshot on hide/close would erase
	 *  boards saved from another device in the meantime. */
	private dirty = false;
	private saveTimer: ReturnType<typeof setTimeout> | undefined;
	private mqls: MediaQueryList[] = [];
	private resolveReady!: () => void;
	/** Resolves once the server board has loaded (or failed to). Callers that mutate
	 *  the board right after mount (e.g. planting a freshly grown tree) await this so
	 *  the one-time server load can't clobber their change. Re-created when a new
	 *  owner adopts the store, so it always tracks the CURRENT owner's load. */
	ready: Promise<void> = new Promise((r) => (this.resolveReady = r));

	/** The storage key for `base` under the current owner (legacy bare key
	 *  until someone adopts). */
	private k(base: string): string {
		return this.owner ? `${base}:${this.owner}` : base;
	}

	/**
	 * Bind the store to an identity — `user:<id>` when signed in, `local` for
	 * the on-device profile. Each owner has its OWN namespaced cache (boards,
	 * pins, seed marker), so a new signup or an account switch on a shared
	 * browser starts from ITS boards — a fresh default for a brand-new account,
	 * never the previous account's — while the previous owner's cache stays
	 * intact for their return.
	 *
	 * The pre-ownership unscoped cache is never taken over by a signed-in
	 * identity: its provenance is unknown (often another account's on a shared
	 * browser), it must not even FLASH before the server load lands, and the
	 * identity's own server row is authoritative anyway. It is PARKED aside
	 * (`<base>_legacy`), so no later signup can inherit it either. Only the
	 * `local` profile may claim the parked/legacy cache: it is the one identity
	 * with no server row to restore from, and on a pre-ownership NATIVE install
	 * that cache IS its boards — parking (never deleting) is what lets them
	 * survive even when an account signs in first.
	 *
	 * Deliberately NO flush of the previous owner here: the sync port's save
	 * closure resolves its bearer token per request, so a flush issued at
	 * switch time would write the PREVIOUS identity's boards under the NEW
	 * identity's session. The debounce and the visibility/pagehide flushes
	 * already covered the old owner while their token was live; at worst the
	 * final sub-second of edits at an explicit account switch is dropped —
	 * never cross-saved.
	 *
	 * Re-adopting the same owner is a no-op. A different owner re-arms server
	 * sync, so the configureSync that follows loads THAT owner's row.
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
		// Settle the superseded generation's promise (no-op if already settled)
		// so nothing that captured it awaits forever, then start a fresh one.
		this.resolveReady();
		this.ready = new Promise((r) => (this.resolveReady = r));
		let cached: DashboardState | null = null;
		try {
			const scoped = localStorage.getItem(this.k(KEY));
			if (scoped) {
				cached = JSON.parse(scoped) as DashboardState;
			} else if (owner === 'local') {
				// Claim the parked (preferred: it is the pre-ownership original) or
				// still-unscoped legacy cache into the local namespace.
				for (const base of [KEY, ACTIVE_KEY, SEED_KEY]) {
					const v = localStorage.getItem(`${base}_legacy`) ?? localStorage.getItem(base);
					if (v !== null) localStorage.setItem(`${base}:${owner}`, v);
					localStorage.removeItem(`${base}_legacy`);
					localStorage.removeItem(base);
				}
				const claimed = localStorage.getItem(this.k(KEY));
				if (claimed) cached = JSON.parse(claimed) as DashboardState;
			} else if (localStorage.getItem(KEY) !== null) {
				// Signed-in identity + unscoped legacy cache: park it (see docstring)
				// and start from defaults. Nothing of it is written under this
				// owner's keys, so an interrupted first reconcile can never
				// resurrect it as this owner's trusted cache.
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
		// The active board follows the viewport LIVE: crossing a breakpoint
		// re-resolves exactly like a reload would (an explicit per-device pin
		// still wins) — dragging the window from phone to desktop width flips
		// the shell to the sidebar without a refresh.
		if (typeof window !== 'undefined' && window.matchMedia) {
			const reresolve = () => {
				if (!this.state.dashboards.length) return;
				const factor = deviceFactor();
				const pins = readActivePins(this.k(ACTIVE_KEY), this.state.dashboards);
				const next = resolveActiveId(this.state.dashboards, pins);
				if (next === this.state.activeId) return;
				// Recency arbitration (wide bands only): crossing a breakpoint must not
				// undo a FRESHER explicit pick made at another width — switch boards at
				// 900px, maximize, watch it snap back to a stale old pin = the bug. When
				// the current board was explicitly picked more recently than anything
				// pinned at the destination width, the fresh choice travels: it becomes
				// this width's pin instead of being reverted. The phone band (<768) is
				// exempt so narrow windows always land on width-appropriate content.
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
		// One-time upgrade of a legacy single-id pin to the per-factor shape —
		// persisted NOW, filed under this width, so a later read at another width
		// can't re-file it there and re-glue one board to every width.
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
		// Flush any pending debounced save when the app backgrounds or closes, so a
		// last change (e.g. picking a tree's sky/ground) isn't lost before its 800 ms
		// timer fires. `visibilitychange→hidden` is the reliable signal (the page is
		// still alive, so the request can complete); `pagehide` covers reload/close.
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
		// The load may still be in flight when a different identity adopts the
		// store (same-tab logout → login). Everything below bails on an epoch
		// mismatch: a stale load must never write the previous identity's boards
		// into the new one's state, namespace, or (via the reconcile flags +
		// queued save) server row. The resolver is captured so the stale load
		// settles ITS generation's `ready`, not the new owner's.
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
					// Boards created HERE while the load was in flight aren't in the
					// server copy — union them in (and push below) instead of silently
					// deleting the view the user just made.
					const pendingLocal = this.state.dashboards.filter(
						(d) => this.pendingLocalIds.has(d.id) && !server.some((s) => s.id === d.id)
					);
					const dashboards = [...server, ...pendingLocal];
					// The active board is per-device — resolve from THIS device's pin +
					// viewport, never from the synced remote.activeId (that's another
					// device's choice and would e.g. force the desktop board onto a phone).
					// One exception: a board the user explicitly picked while the request
					// was in flight stays put — the load must not undo a switch it raced.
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
					// Reconciled with an empty server row — seed it from this device
					// (and flush any change made meanwhile). Safe: under an owner the
					// scoped cache holds only that owner's own writes (a pre-ownership
					// cache is parked in adopt(), never carried into a namespace), and
					// a brand-new account arrives here holding the promised defaults.
					this.serverReconciled = true;
					this.dirty = true;
					this.queueSave();
				}
				// Now that we've reconciled with the real board, top up any empty one
				// with the default essentials (once) so nobody lands on a blank home.
				this.seedEmptyBoards();
				this.pendingLocalIds.clear();
			})
			.catch(() => {
				// Offline / load failed: stay on the local board and keep `serverReconciled`
				// false so we don't risk pushing a stale local board over the real one.
			})
			.finally(() => resolveReady());
	}

	/** Debounced push of the whole board to the server (when sync is configured).
	 *  No-op until we've reconciled with the server, so a fresh device's default
	 *  board can't overwrite the real one during the initial load window — and
	 *  no-op while this session hasn't changed anything, so it can't clobber
	 *  newer boards saved from another device with a stale snapshot. */
	private queueSave() {
		if (!this.port || !this.serverReconciled || !this.dirty) return;
		clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => {
			const epoch = this.epoch;
			void this.port
				?.save(this.state)
				.then(() => {
					// Saved: this session is clean again, so an idle tab's visibility
					// flush stops re-pushing the same snapshot forever — and a later
					// owner switch has nothing stale left to be tempted by.
					if (epoch === this.epoch) this.dirty = false;
				})
				.catch(() => {});
		}, 800);
	}

	/** Save the board right now, cancelling any pending debounce — used when the app
	 *  backgrounds/closes so the latest change reaches the server. Synchronous
	 *  fire-and-forget on purpose: a pagehide handler can't await, the request
	 *  (keepalive) must be ISSUED before the document is torn down. */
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

	/** Awaitable {@link flushSave} for callers about to leave the page ON PURPOSE
	 *  (e.g. navigating to the Tree Studio): resolves when the write settles, so a
	 *  just-added widget is on the server before the navigation — the return
	 *  trip's reconcile would drop anything unsynced. The `ready` wait is bounded
	 *  so a click right after mount can't hang navigation; check `port` FIRST —
	 *  in never-synced modes (local/BYOK) `configureSync` never runs and `ready`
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
			// Bounded too: a hung request must not hang the caller's navigation.
			// The request itself isn't cancelled — it may still land. `dirty` only
			// clears on the save actually resolving, never on the timeout.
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

	/** Make sure the home is never blank on any width. Two parts:
	 *
	 *  1. GUARANTEE a Home board for every device type. A state saved by an older
	 *     build (or another device) can lack the tablet/desktop board entirely,
	 *     which strands those widths on a blank or foreign board. This is always
	 *     safe — the store always intends all three — so it isn't gated.
	 *  2. TOP UP any EMPTY board, and REFLOW any board still holding an untouched
	 *     older default, to the current default set. Gated by the default-set
	 *     VERSION (per device): it runs once per new set, so a board the user
	 *     deliberately emptied is re-seeded — and a stale default layout upgraded —
	 *     at most once when the defaults improve, never on every load.
	 *
	 *  Runs after the server reconcile and pushes any change like a normal edit
	 *  (queueSave gates on reconcile). A board the user ACTUALLY arranged (moved,
	 *  resized, or added to) matches no default signature and is left untouched. */
	private seedEmptyBoards() {
		let changed = false;
		let boards = [...this.state.dashboards];
		// 1) Add any missing device board, laid out for its grid.
		for (const type of DEVICE_TYPES) {
			if (boards.some((d) => d.type === type)) continue;
			boards.push({ id: `home-${type}`, name: 'Home', type, widgets: defaultWidgets(type) });
			changed = true;
		}
		// 2) Version-gated seed pass: top up an EMPTY board, and reflow one still
		//    holding an UNTOUCHED older default to the current layout (so the dense v3
		//    home reaches already-seeded devices exactly once). A board the user
		//    actually arranged never matches isUntouchedDefault, so it stays put.
		let canSeed = false;
		try {
			canSeed = localStorage.getItem(this.k(SEED_KEY)) !== SEED_VERSION;
		} catch {
			// No storage → we can't remember we ran, so don't risk re-seeding (stays false).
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
		// Created before the server reconcile landed → the load must union it in
		// rather than replace it away.
		if (!this.serverReconciled) this.pendingLocalIds.add(id);
		// Adding a board switches to it at this width on this device.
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
	 * Place a new widget in the FIRST GAP it fits, scanning row by row — not at
	 * `max(y + h)`, which is what this did before.
	 *
	 * The board runs `float: true`, so nothing compacts upward to close a hole. A
	 * board with any gap in it therefore appended every new widget below the last
	 * row, which on a 2-column phone is several screens down: the palette closed,
	 * the board did not visibly change, and the widget read as "not added" (it was,
	 * just off-screen). Filling the first hole keeps the add where the user can see
	 * it; the caller scrolls to it as well, because a gap can still be below the
	 * fold on a long board.
	 */
	add(type: string, size: WidgetSize, config?: Record<string, unknown>): string {
		const { w, h } = SIZE_SPANS[size];
		const uid = newUid();
		this.updateActive((ws) => {
			const cols = GRID_BY_TYPE[this.active.type].columns;
			// Clamp to the board: a span wider than the grid can never fit, and
			// scanning for it would run to the bottom and place it there anyway.
			const pw = Math.min(w, cols);
			const hits = (x: number, y: number) =>
				ws.some((p) => x < p.x + p.w && p.x < x + pw && y < p.y + p.h && p.y < y + h);
			const bottom = ws.reduce((m, p) => Math.max(m, p.y + p.h), 0);
			// First free cell, scanning left-to-right then down; a new row below the
			// last one is always free, so the fallback is the old behaviour.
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

	/** Merge a patch into a placement's per-placement config (e.g. the media
	 *  widget's chosen library item id) and persist it — durable in localStorage
	 *  and, when sync is configured, mirrored to the server (config rides the wire). */
	setConfig(uid: string, patch: Record<string, unknown>) {
		this.updateActive((ws) =>
			ws.map((p) => (p.uid === uid ? { ...p, config: { ...p.config, ...patch } } : p))
		);
		this.persist();
	}

	/** Like {@link setConfig}, but for a placement on WHICHEVER board holds it —
	 *  active board first (the seeded default uids repeat across the Home boards,
	 *  so an ambiguous uid resolves to the board the user is looking at). Returns
	 *  false when no board holds the uid. Used by the Tree Studio return trip,
	 *  which must fill the exact widget it was launched from even if the active
	 *  board re-resolved while the user was away. */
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
