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
// Bump when defaultWidgets() changes so empty boards get one fresh top-up pass.
const SEED_VERSION = '2';
// Every device factor gets its own Home board; the store always intends all three.
const DEVICE_TYPES: DashboardType[] = ['mobile', 'tablet', 'desktop'];
const newId = () => crypto.randomUUID().slice(0, 8);
const newUid = () => `w-${crypto.randomUUID().slice(0, 8)}`;

/** An explicit board pick at one form factor: which board, and WHEN. The
 *  timestamp arbitrates on breakpoint crossings — a pick made just now at one
 *  width must not lose to a pin left at another width weeks ago. */
type ActivePin = { id: string; at: number };
type ActivePins = Partial<Record<DashboardType, ActivePin>>;
function readActivePins(dashboards: Dashboard[]): ActivePins {
	try {
		const raw = localStorage.getItem(ACTIVE_KEY);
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
function writeActivePin(factor: DashboardType, id: string, dashboards: Dashboard[]) {
	try {
		const pins = { ...readActivePins(dashboards), [factor]: { id, at: Date.now() } };
		localStorage.setItem(ACTIVE_KEY, JSON.stringify(pins));
	} catch {
		/* session-only is fine */
	}
}
/** Drop every factor's pin that points at a deleted board. */
function scrubPins(id: string, dashboards: Dashboard[]) {
	try {
		const pins = readActivePins(dashboards);
		for (const k of Object.keys(pins) as DashboardType[]) {
			if (pins[k]?.id === id) delete pins[k];
		}
		localStorage.setItem(ACTIVE_KEY, JSON.stringify(pins));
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

// A focused, useful-out-of-the-box home so a new user never faces an empty board
// and has to know to "+ Add": the day itself, a warm line, the wellbeing balance,
// and the "this day" digest. Everything else (weather, to-dos, tree, make-room …)
// stays one "+ Add" away. Tuned PER TYPE so each fills its grid (a 2×1 looks full
// on a 2-col phone but tiny on a 6-col desktop).
function defaultWidgets(type: DashboardType): PlacedWidget[] {
	const w = (
		id: string,
		size: WidgetSize,
		x: number,
		y: number,
		ww: number,
		hh: number
	): PlacedWidget => ({ uid: `w-${id}`, type: id, size, x, y, w: ww, h: hh });
	if (type === 'desktop')
		return [
			w('your-day', 'panel', 0, 0, 3, 2),
			w('wellbeing', 'canvas', 3, 0, 3, 3),
			w('motivator', 'banner', 0, 2, 3, 1),
			w('day-digest', 'panel', 0, 3, 3, 2)
		];
	if (type === 'tablet')
		return [
			w('your-day', 'wide', 0, 0, 2, 1),
			w('wellbeing', 'block', 2, 0, 2, 2),
			w('motivator', 'wide', 0, 1, 2, 1),
			w('day-digest', 'block', 0, 2, 2, 2)
		];
	return [
		w('your-day', 'wide', 0, 0, 2, 1),
		w('motivator', 'wide', 0, 1, 2, 1),
		w('wellbeing', 'block', 0, 2, 2, 2),
		w('day-digest', 'block', 0, 4, 2, 2)
	];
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
class DashboardStore {
	state = $state<DashboardState>(defaultState());
	private started = false;
	private knownTypes: ReadonlySet<string> = new Set();
	private port: DashboardSyncPort | null = null;
	private syncLoaded = false;
	/** True only after we've reconciled with the server (loaded its board, or
	 *  seeded an empty one). Until then we NEVER push to the server — otherwise a
	 *  fresh device (empty localStorage → default board) would save that default
	 *  and clobber another device's real board before its load lands. */
	private serverReconciled = false;
	/** Boards created BEFORE the reconcile landed — the load's wholesale replace
	 *  unions these in (and pushes) instead of silently deleting a just-made view. */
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
	 *  the one-time server load can't clobber their change. */
	readonly ready: Promise<void> = new Promise((r) => (this.resolveReady = r));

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
				const pins = readActivePins(this.state.dashboards);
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
						writeActivePin(factor, current, this.state.dashboards);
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
			const raw = localStorage.getItem(KEY);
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
					activeId: resolveActiveId(dashboards, readActivePins(dashboards))
				};
			}
		} catch {
			/* a broken record just means the default dashboard */
		}
		// One-time upgrade of a legacy single-id pin to the per-factor shape —
		// persisted NOW, filed under this width, so a later read at another width
		// can't re-file it there and re-glue one board to every width.
		try {
			const rawPin = localStorage.getItem(ACTIVE_KEY);
			if (rawPin && !rawPin.startsWith('{'))
				localStorage.setItem(ACTIVE_KEY, JSON.stringify(readActivePins(this.state.dashboards)));
		} catch {
			/* session-only is fine */
		}
	}

	private persist() {
		this.dirty = true;
		try {
			localStorage.setItem(KEY, JSON.stringify(this.state));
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
		if (typeof document !== 'undefined') {
			const flush = () => this.flushSave();
			document.addEventListener('visibilitychange', () => {
				if (document.visibilityState === 'hidden') flush();
			});
			window.addEventListener('pagehide', flush);
		}
		void port
			.load()
			.then((remote) => {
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
							: resolveActiveId(dashboards, readActivePins(dashboards))
					};
					try {
						localStorage.setItem(KEY, JSON.stringify(this.state));
					} catch {
						/* cache best-effort */
					}
					this.serverReconciled = true;
					if (pendingLocal.length) {
						this.dirty = true;
						this.queueSave();
					}
				} else {
					// Reconciled with an empty server — seed it from this device (and
					// flush any change made meanwhile).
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
			.finally(() => this.resolveReady());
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
			void this.port?.save(this.state).catch(() => {});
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
		void this.port.save(this.state).catch(() => {});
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
		try {
			// Bounded too: a hung request must not hang the caller's navigation.
			// The request itself isn't cancelled — it may still land.
			await bounded(this.port.save(this.state), 5000);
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
	 *  2. TOP UP any board that has NO widgets with the current default essentials,
	 *     so a legacy/empty board isn't a blank home a new user must know to
	 *     populate. Gated by the default-set VERSION (per device): it runs once per
	 *     new default set, so a board the user deliberately emptied is re-seeded at
	 *     most once when the defaults improve — never on every load.
	 *
	 *  Runs after the server reconcile and pushes any change like a normal edit
	 *  (queueSave gates on reconcile). A non-empty (customized) board is untouched. */
	private seedEmptyBoards() {
		let changed = false;
		let boards = [...this.state.dashboards];
		// 1) Add any missing device board, laid out for its grid.
		for (const type of DEVICE_TYPES) {
			if (boards.some((d) => d.type === type)) continue;
			boards.push({ id: `home-${type}`, name: 'Home', type, widgets: defaultWidgets(type) });
			changed = true;
		}
		// 2) Version-gated top-up of empty boards.
		let canSeed = false;
		try {
			canSeed = localStorage.getItem(SEED_KEY) !== SEED_VERSION;
		} catch {
			// No storage → we can't remember we ran, so don't risk re-seeding (stays false).
		}
		if (canSeed) {
			boards = boards.map((d) => {
				if (d.widgets.length > 0) return d;
				changed = true;
				return { ...d, widgets: defaultWidgets(d.type) };
			});
			try {
				localStorage.setItem(SEED_KEY, SEED_VERSION);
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
			writeActivePin(deviceFactor(), id, this.state.dashboards);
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
		writeActivePin(deviceFactor(), id, this.state.dashboards);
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
		scrubPins(id, this.state.dashboards);
		if (this.state.activeId === id) {
			this.state.activeId = resolveActiveId(
				this.state.dashboards,
				readActivePins(this.state.dashboards)
			);
		}
		this.persist();
	}

	private updateActive(fn: (ws: PlacedWidget[]) => PlacedWidget[]) {
		this.state.dashboards = this.state.dashboards.map((d) =>
			d.id === this.state.activeId ? { ...d, widgets: fn(d.widgets) } : d
		);
	}

	add(type: string, size: WidgetSize, config?: Record<string, unknown>): string {
		const { w, h } = SIZE_SPANS[size];
		const uid = newUid();
		this.updateActive((ws) => {
			const y = ws.reduce((m, p) => Math.max(m, p.y + p.h), 0);
			return [...ws, { uid, type, size, x: 0, y, w, h, ...(config ? { config } : {}) }];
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
