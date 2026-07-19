import { beforeEach, describe, expect, it } from 'vitest';
import type { DashboardState } from '@pendi/widget-sdk';
import { DashboardStore } from './dashboards.svelte.js';

// Minimal Map-backed localStorage — node has none, and the store treats a
// missing (throwing) storage as session-only, which would turn every
// persistence assertion below into a vacuous pass.
let storage: Map<string, string>;
function installStorage() {
	storage = new Map<string, string>();
	const stub = {
		getItem: (k: string) => (storage.has(k) ? storage.get(k)! : null),
		setItem: (k: string, v: string) => void storage.set(k, String(v)),
		removeItem: (k: string) => void storage.delete(k),
		clear: () => storage.clear(),
		key: (i: number) => [...storage.keys()][i] ?? null,
		get length() {
			return storage.size;
		}
	};
	Object.defineProperty(globalThis, 'localStorage', { value: stub, configurable: true });
}

const TYPES: ReadonlySet<string> = new Set([
	'your-day',
	'wellbeing',
	'day-digest',
	'todos',
	'weather',
	'make-room',
	'motivator',
	'media'
]);

const boardIds = (s: DashboardState) => s.dashboards.map((d) => d.id).sort();
const hasBoard = (s: DashboardState, id: string) => s.dashboards.some((d) => d.id === id);
const DEFAULT_IDS = ['home-desktop', 'home-mobile', 'home-tablet'];
const clone = (s: DashboardState) => JSON.parse(JSON.stringify(s)) as DashboardState;

/** A board another identity left behind — the thing that must never leak. */
function foreignState(): DashboardState {
	return {
		version: 1,
		dashboards: [
			{
				id: 'a-board',
				name: 'Alpha',
				type: 'mobile',
				widgets: [{ uid: 'w-1', type: 'todos', size: 'tile', x: 0, y: 0, w: 1, h: 1 }]
			}
		],
		activeId: 'a-board'
	};
}

describe('dashboard cache ownership (cross-account isolation)', () => {
	beforeEach(installStorage);

	it('a new account never renders nor server-seeds the legacy cache — it is parked', async () => {
		storage.set('pendi_dashboards', JSON.stringify(foreignState()));
		const store = new DashboardStore();
		store.init(TYPES);
		// Pre-adopt (legacy behavior): the unscoped cache renders.
		expect(boardIds(store.state)).toEqual(['a-board']);

		store.adopt('user:new');
		// Defaults immediately — not even a flash of the other account's boards…
		expect(boardIds(store.state)).toEqual(DEFAULT_IDS);
		// …and the legacy cache is PARKED: gone from the unscoped key (no later
		// signup can inherit it) and NOT written under this owner's key (an
		// interrupted reconcile can't resurrect it as trusted).
		expect(storage.has('pendi_dashboards')).toBe(false);
		expect(storage.has('pendi_dashboards_legacy')).toBe(true);
		expect(storage.has('pendi_dashboards:user:new')).toBe(false);

		const saves: DashboardState[] = [];
		store.configureSync({
			load: async () => null,
			save: async (s) => {
				saves.push(clone(s as DashboardState));
			}
		});
		await store.ready;
		await store.flush();
		expect(boardIds(store.state)).toEqual(DEFAULT_IDS);
		expect(saves.length).toBeGreaterThan(0);
		for (const s of saves) {
			expect(s.dashboards.some((d) => d.id === 'a-board')).toBe(false);
		}
	});

	it('an interrupted first reconcile cannot resurrect the parked cache next session', async () => {
		storage.set('pendi_dashboards', JSON.stringify(foreignState()));
		const s1 = new DashboardStore();
		s1.init(TYPES);
		s1.adopt('user:new');
		// Session 1 ends here: no configureSync ever completed (tab closed /
		// offline). Session 2, same storage:
		const s2 = new DashboardStore();
		s2.init(TYPES);
		s2.adopt('user:new');
		expect(boardIds(s2.state)).toEqual(DEFAULT_IDS);
		const saves: DashboardState[] = [];
		s2.configureSync({
			load: async () => null,
			save: async (s) => {
				saves.push(clone(s as DashboardState));
			}
		});
		await s2.ready;
		await s2.flush();
		expect(saves.length).toBeGreaterThan(0);
		for (const s of saves) {
			expect(s.dashboards.some((d) => d.id === 'a-board')).toBe(false);
		}
	});

	it('switching identities swaps caches; each owner keeps their own boards', async () => {
		const store = new DashboardStore();
		store.init(TYPES);

		store.adopt('user:a');
		store.configureSync({
			load: async () => foreignState(), // A's own server row
			save: async () => {}
		});
		await store.ready;
		// A's server board is live (plus the guaranteed per-device Home boards
		// the post-reconcile seed always adds — pre-existing behavior).
		expect(hasBoard(store.state, 'a-board')).toBe(true);

		// B signs in on the same browser: fresh defaults, never A's boards.
		store.adopt('user:b');
		expect(boardIds(store.state)).toEqual(DEFAULT_IDS);
		const bSaves: DashboardState[] = [];
		store.configureSync({
			load: async () => null,
			save: async (s) => {
				bSaves.push(clone(s as DashboardState));
			}
		});
		await store.ready;
		await store.flush();
		expect(bSaves.length).toBeGreaterThan(0);
		for (const s of bSaves) {
			expect(s.dashboards.some((d) => d.id === 'a-board')).toBe(false);
		}

		// A returns: their cache is intact.
		store.adopt('user:a');
		expect(hasBoard(store.state, 'a-board')).toBe(true);
	});

	it('adopting a new owner fires no save through the previous port (token cross-save)', async () => {
		// The port's save closure resolves its bearer per request, so any save
		// issued AT switch time would carry the old boards under the new
		// identity's session. adopt() must therefore never flush.
		const store = new DashboardStore();
		store.init(TYPES);
		store.adopt('user:a');
		const saves: DashboardState[] = [];
		store.configureSync({
			load: async () => null,
			save: async (s) => {
				saves.push(clone(s as DashboardState));
			}
		});
		await store.ready;
		await store.flush();
		const settled = saves.length;

		store.add('todos', 'tile'); // dirty again, debounce pending
		store.adopt('user:b');
		expect(saves.length).toBe(settled); // nothing fired synchronously at switch
		await new Promise((r) => setTimeout(r, 1000));
		expect(saves.length).toBe(settled); // and the pending debounce was cancelled
	});

	it("a stale in-flight load of the previous owner cannot write into the new owner's world", async () => {
		const store = new DashboardStore();
		store.init(TYPES);
		store.adopt('user:a');
		let resolveA!: (s: DashboardState) => void;
		store.configureSync({
			load: () => new Promise<DashboardState>((r) => (resolveA = r)),
			save: async () => {}
		});

		// Same-tab logout → login as B while A's load hangs.
		store.adopt('user:b');
		const bSaves: DashboardState[] = [];
		store.configureSync({
			load: async () => null,
			save: async (s) => {
				bSaves.push(clone(s as DashboardState));
			}
		});
		await store.ready;

		// A's load finally lands — it must be ignored on every channel.
		resolveA(foreignState());
		await new Promise((r) => setTimeout(r, 1000));
		expect(hasBoard(store.state, 'a-board')).toBe(false);
		const bCache = storage.get('pendi_dashboards:user:b');
		if (bCache)
			expect((JSON.parse(bCache) as DashboardState).dashboards).not.toContainEqual(
				expect.objectContaining({ id: 'a-board' })
			);
		for (const s of bSaves) {
			expect(s.dashboards.some((d) => d.id === 'a-board')).toBe(false);
		}
	});

	it('the on-device profile claims the legacy cache whichever order identities arrive', () => {
		// Local-first: the pre-ownership NATIVE cache is the local profile's
		// boards, and it has no server row that could restore them — the claim
		// must keep them, and an account round trip must not destroy them.
		storage.set('pendi_dashboards', JSON.stringify(foreignState()));
		const localFirst = new DashboardStore();
		localFirst.init(TYPES);
		localFirst.adopt('local');
		expect(boardIds(localFirst.state)).toEqual(['a-board']);
		localFirst.adopt('user:b');
		expect(boardIds(localFirst.state)).toEqual(DEFAULT_IDS);
		localFirst.adopt('local');
		expect(boardIds(localFirst.state)).toEqual(['a-board']);

		// Account-first: the account PARKS the cache (never renders or seeds
		// it), and the local profile still finds it afterwards.
		installStorage();
		storage.set('pendi_dashboards', JSON.stringify(foreignState()));
		const accountFirst = new DashboardStore();
		accountFirst.init(TYPES);
		accountFirst.adopt('user:b');
		expect(boardIds(accountFirst.state)).toEqual(DEFAULT_IDS);
		accountFirst.adopt('local');
		expect(boardIds(accountFirst.state)).toEqual(['a-board']);
	});

	it('re-adopting the same owner is a no-op (edits survive)', () => {
		const store = new DashboardStore();
		store.init(TYPES);
		store.adopt('user:a');
		store.add('todos', 'tile');
		const before = JSON.stringify(store.state);
		store.adopt('user:a');
		expect(JSON.stringify(store.state)).toBe(before);
	});

	it('a server-backed board becomes the owner cache and survives an empty re-reconcile', async () => {
		// After a load that found real boards, the scoped cache is the owner's
		// own: a LATER empty server response (e.g. the row was wiped server-side)
		// re-seeds from this device instead of resetting — the pre-ownership
		// offline-preservation behavior, kept for the same owner.
		const store = new DashboardStore();
		store.init(TYPES);
		store.adopt('user:a');
		store.configureSync({ load: async () => foreignState(), save: async () => {} });
		await store.ready;
		expect(hasBoard(store.state, 'a-board')).toBe(true);

		// Same owner, next session (fresh store instance, same storage).
		const next = new DashboardStore();
		next.init(TYPES);
		next.adopt('user:a');
		expect(hasBoard(next.state, 'a-board')).toBe(true);
		const saves: DashboardState[] = [];
		next.configureSync({
			load: async () => null,
			save: async (s) => {
				saves.push(clone(s as DashboardState));
			}
		});
		await next.ready;
		await next.flush();
		expect(saves.some((s) => s.dashboards.some((d) => d.id === 'a-board'))).toBe(true);
	});
});
