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
const newId = () => crypto.randomUUID().slice(0, 8);
const newUid = () => `w-${crypto.randomUUID().slice(0, 8)}`;

type ActivePins = Partial<Record<DashboardType, string>>;
function readActivePins(dashboards: Dashboard[]): ActivePins {
	try {
		const raw = localStorage.getItem(ACTIVE_KEY);
		if (!raw) return {};
		if (raw.startsWith('{')) return JSON.parse(raw) as ActivePins;
		// Legacy single-id pin: file it under its board's own type, so the old
		// choice survives at its home width without gluing the other widths.
		const board = dashboards.find((d) => d.id === raw);
		return board ? { [board.type]: raw } : {};
	} catch {
		return {};
	}
}
function writeActivePin(factor: DashboardType, id: string, dashboards: Dashboard[]) {
	try {
		const pins = { ...readActivePins(dashboards), [factor]: id };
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
			if (pins[k] === id) delete pins[k];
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

/** Which board THIS device shows AT THIS WIDTH: the pin you made at this form
 *  factor if the board still exists, else the board matching the factor, else
 *  a mobile board, else the first. Never inherited via server sync. */
function resolveActiveId(dashboards: Dashboard[], pins: ActivePins): string {
	const factor = deviceFactor();
	const pinned = pins[factor];
	if (pinned && dashboards.some((d) => d.id === pinned)) return pinned;
	return (
		dashboards.find((d) => d.type === factor)?.id ??
		dashboards.find((d) => d.type === 'mobile')?.id ??
		dashboards[0].id
	);
}

// The default layout is tuned PER TYPE so it fills its grid (a 2×1 looks full on
// a 2-col phone but tiny on a 6-col desktop) — the day across the top, then to-dos
// and the balance donut, sized to the room each grid affords.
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
			w('todos', 'panel', 0, 2, 3, 2),
			w('wellbeing', 'canvas', 3, 0, 3, 3),
			w('make-room', 'panel', 0, 4, 3, 2),
			w('motivator', 'banner', 3, 3, 3, 1),
			w('weather', 'wide', 3, 4, 2, 1),
			w('day-digest', 'panel', 3, 5, 3, 2)
		];
	if (type === 'tablet')
		return [
			w('your-day', 'wide', 0, 0, 2, 1),
			w('wellbeing', 'block', 2, 0, 2, 2),
			w('todos', 'block', 0, 1, 2, 2),
			w('make-room', 'block', 0, 3, 2, 2),
			w('motivator', 'wide', 2, 3, 2, 1),
			w('weather', 'wide', 2, 4, 2, 1),
			w('day-digest', 'block', 0, 5, 2, 2)
		];
	return [
		w('your-day', 'wide', 0, 0, 2, 1),
		w('todos', 'tall', 0, 1, 1, 2),
		w('wellbeing', 'tall', 1, 1, 1, 2),
		w('make-room', 'block', 0, 3, 2, 2),
		w('motivator', 'wide', 0, 5, 2, 1),
		w('weather', 'wide', 0, 6, 2, 1),
		w('day-digest', 'block', 0, 7, 2, 2)
	];
}

function defaultState(): DashboardState {
	return {
		version: 1,
		dashboards: [{ id: 'home', name: 'Home', type: 'mobile', widgets: defaultWidgets('mobile') }],
		activeId: 'home'
	};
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
	private saveTimer: ReturnType<typeof setTimeout> | undefined;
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
				const next = resolveActiveId(this.state.dashboards, readActivePins(this.state.dashboards));
				if (next !== this.state.activeId) this.state.activeId = next;
			};
			for (const q of ['(min-width: 1024px)', '(min-width: 768px)']) {
				window.matchMedia(q).addEventListener('change', reresolve);
			}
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
	}

	private persist() {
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
				const dashboards = (remote?.dashboards ?? [])
					.filter((d) => d && Array.isArray(d.widgets))
					.map((d) => ({
						...d,
						widgets: d.widgets.filter((w) => w && this.knownTypes.has(w.type))
					}));
				if (dashboards.length) {
					// The active board is per-device — resolve from THIS device's pin +
					// viewport, never from the synced remote.activeId (that's another
					// device's choice and would e.g. force the desktop board onto a phone).
					this.state = {
						version: 1,
						dashboards,
						activeId: resolveActiveId(dashboards, readActivePins(dashboards))
					};
					try {
						localStorage.setItem(KEY, JSON.stringify(this.state));
					} catch {
						/* cache best-effort */
					}
				}
				// Reconciled with the server — server pushes are now safe. If it had no
				// board, seed it from this device (and flush any change made meanwhile).
				this.serverReconciled = true;
				if (!dashboards.length) this.queueSave();
			})
			.catch(() => {
				// Offline / load failed: stay on the local board and keep `serverReconciled`
				// false so we don't risk pushing a stale local board over the real one.
			})
			.finally(() => this.resolveReady());
	}

	/** Debounced push of the whole board to the server (when sync is configured).
	 *  No-op until we've reconciled with the server, so a fresh device's default
	 *  board can't overwrite the real one during the initial load window. */
	private queueSave() {
		if (!this.port || !this.serverReconciled) return;
		clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => {
			void this.port?.save(this.state).catch(() => {});
		}, 800);
	}

	/** Save the board right now, cancelling any pending debounce — used when the app
	 *  backgrounds/closes so the latest change reaches the server. */
	private flushSave() {
		if (!this.port || !this.serverReconciled) return;
		clearTimeout(this.saveTimer);
		this.saveTimer = undefined;
		void this.port.save(this.state).catch(() => {});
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
		this.queueSave();
	}

	removeDashboard(id: string) {
		if (this.state.dashboards.length <= 1) return; // always keep one
		this.state.dashboards = this.state.dashboards.filter((d) => d.id !== id);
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
