import { SIZE_SPANS, spanToSize } from './sizes.js';
import type { BoardLayout, WidgetSize } from './types.js';

const KEY = 'pendi_board_layout';

// The default board reproduces today's home: the day doorway across the top,
// then to-dos (left) and the wellbeing donut (right), in a 2-column grid.
function defaultLayout(): BoardLayout {
	return {
		version: 1,
		widgets: [
			{ uid: 'w-your-day', type: 'your-day', size: 'wide', x: 0, y: 0, w: 2, h: 1 },
			{ uid: 'w-todos', type: 'todos', size: 'tall', x: 0, y: 1, w: 1, h: 2 },
			{ uid: 'w-wellbeing', type: 'wellbeing', size: 'tall', x: 1, y: 1, w: 1, h: 2 }
		]
	};
}

const newUid = () => `w-${crypto.randomUUID().slice(0, 8)}`;

type GeomNode = { id?: string; x?: number; y?: number; w?: number; h?: number };

/**
 * The home widget board's layout — a per-device localStorage store (mirrors
 * `prefs.svelte.ts`). gridstack owns geometry at runtime; this is the canonical
 * record (so future per-placement config + server-sync travel with it). Unknown
 * widget types are dropped on load, so retiring a type can't brick a saved board.
 */
class BoardLayoutStore {
	current = $state<BoardLayout>(defaultLayout());

	init(knownTypes: ReadonlySet<string>) {
		try {
			const raw = localStorage.getItem(KEY);
			if (!raw) return;
			const parsed = JSON.parse(raw) as BoardLayout;
			if (parsed?.version === 1 && Array.isArray(parsed.widgets)) {
				const widgets = parsed.widgets.filter(
					(w) => w && typeof w.type === 'string' && knownTypes.has(w.type)
				);
				if (widgets.length) this.current = { version: 1, widgets };
			}
		} catch {
			/* a broken record just means the default board */
		}
	}

	private persist() {
		try {
			localStorage.setItem(KEY, JSON.stringify(this.current));
		} catch {
			/* session-only is fine */
		}
	}

	add(type: string, size: WidgetSize) {
		const { w, h } = SIZE_SPANS[size];
		const y = this.current.widgets.reduce((m, p) => Math.max(m, p.y + p.h), 0);
		this.current.widgets = [...this.current.widgets, { uid: newUid(), type, size, x: 0, y, w, h }];
		this.persist();
	}

	remove(uid: string) {
		this.current.widgets = this.current.widgets.filter((p) => p.uid !== uid);
		this.persist();
	}

	resize(uid: string, size: WidgetSize) {
		const { w, h } = SIZE_SPANS[size];
		this.current.widgets = this.current.widgets.map((p) =>
			p.uid === uid ? { ...p, size, w, h } : p
		);
		this.persist();
	}

	/** Write gridstack geometry back after a drag/resize — never reorders the
	 *  array (so the keyed #each never fights gridstack). */
	applyGeometry(nodes: GeomNode[]) {
		let changed = false;
		this.current.widgets = this.current.widgets.map((p) => {
			const n = nodes.find((nn) => nn.id === p.uid);
			if (!n) return p;
			const x = n.x ?? p.x;
			const y = n.y ?? p.y;
			const w = n.w ?? p.w;
			const h = n.h ?? p.h;
			if (x === p.x && y === p.y && w === p.w && h === p.h) return p;
			changed = true;
			return { ...p, x, y, w, h, size: spanToSize(w, h) };
		});
		if (changed) this.persist();
	}

	reset() {
		this.current = defaultLayout();
		this.persist();
	}
}

export const boardLayout = new BoardLayoutStore();
