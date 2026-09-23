import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HealthMetric, HealthPermissions } from './health-bridge.js';

/**
 * The seam between Pendi's own on/off switch and the OS permission decision.
 *
 * HealthKit presents its sheet only for types it has no decision on yet, and
 * gives no way to read that decision back. So a second request after the user
 * turned Pendi's switch off returns silently, and a screen that still offers
 * "Continue" promises a sheet that cannot appear. Android is the opposite —
 * Health Connect re-presents and reports the real grant set — so it keeps the
 * first-run flow.
 *
 * Plugin-free vitest, so `$state` is the identity and the singleton deps are
 * mocked — the `comparisons-store.test.ts` pattern.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		platform: 'ios' as 'ios' | 'android',
		requestPermissions: vi.fn<() => Promise<HealthPermissions>>(),
		checkPermissions: vi.fn<() => Promise<HealthPermissions>>(),
		openSettings: vi.fn<() => Promise<void>>(),
		deleteHealthSnapshot: vi.fn<() => Promise<void>>(),
		saveHealthSnapshot: vi.fn<() => Promise<void>>()
	};
});

vi.mock('./runtime.js', () => ({
	runtime: {
		mode: () => 'hosted',
		health: () => ({
			isAvailable: async () => ({ available: true, platform: h.platform }),
			requestPermissions: () => h.requestPermissions(),
			checkPermissions: () => h.checkPermissions(),
			openSettings: () => h.openSettings(),
			querySleep: async () => ({ sessions: [] }),
			queryWorkouts: async () => ({ workouts: [] }),
			queryAggregated: async () => ({ buckets: [] })
		})
	}
}));

vi.mock('./api.js', () => ({
	api: {
		deleteHealthSnapshot: () => h.deleteHealthSnapshot(),
		saveHealthSnapshot: () => h.saveHealthSnapshot(),
		getHealthSnapshot: async () => null
	}
}));

vi.mock('@pendi/engine', () => ({
	buildHealthSnapshot: () => ({ capturedAt: 0, nights: [], workouts: [] }),
	healthInsights: () => []
}));

const KEY = 'pendi_health';
const GRANTED: HealthMetric[] = ['sleep', 'steps'];

let store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
	getItem: (k: string) => store.get(k) ?? null,
	setItem: (k: string, v: string) => void store.set(k, v),
	removeItem: (k: string) => void store.delete(k)
};

const persisted = () => JSON.parse(store.get(KEY) ?? '{}');

/** A cold start against whatever is in storage — the store guards `init()`, so a
 *  second lifecycle needs a second module instance. */
async function launch() {
	vi.resetModules();
	const { health } = await import('./health.svelte.js');
	await health.init();
	return health;
}

beforeEach(() => {
	store = new Map();
	h.platform = 'ios';
	vi.clearAllMocks();
	h.requestPermissions.mockResolvedValue({ state: 'unknown', granted: [] });
	h.checkPermissions.mockResolvedValue({ state: 'unknown', granted: [] });
	h.deleteHealthSnapshot.mockResolvedValue(undefined);
	h.saveHealthSnapshot.mockResolvedValue(undefined);
});

describe('iOS', () => {
	it('offers the first-run request on a fresh install', async () => {
		const health = await launch();
		expect(health.status).toBe('available');

		expect(await health.connect()).toBe(true);
		expect(h.requestPermissions).toHaveBeenCalledTimes(1);
		expect(health.status).toBe('connected');
	});

	it('offers resume, not another request, once reading is turned off', async () => {
		const health = await launch();
		await health.connect();
		health.disconnect();

		expect(health.status).toBe('paused');
	});

	it('still knows the request happened after a relaunch', async () => {
		const first = await launch();
		await first.connect();
		first.disconnect();

		expect(await launch().then((s) => s.status)).toBe('paused');
	});

	it('resumes without asking HealthKit again', async () => {
		const health = await launch();
		await health.connect();
		health.disconnect();
		h.requestPermissions.mockClear();

		expect(await health.resume()).toBe(true);
		expect(h.requestPermissions).not.toHaveBeenCalled();
		expect(health.status).toBe('connected');
	});

	it('resumes on an install that connected before the flag existed', async () => {
		store.set(KEY, JSON.stringify({ enabled: true }));

		const health = await launch();
		expect(health.status).toBe('connected');
		health.disconnect();
		expect(health.status).toBe('paused');
	});

	it('keeps nothing but the fact it asked once reading stops', async () => {
		const health = await launch();
		await health.connect();
		expect(persisted().snapshot).toBeTruthy();

		health.disconnect();
		expect(persisted()).toEqual({ enabled: false, requested: true });
	});
});

describe('Android', () => {
	beforeEach(() => {
		h.platform = 'android';
		h.requestPermissions.mockResolvedValue({ state: 'exact', granted: GRANTED });
		h.checkPermissions.mockResolvedValue({ state: 'exact', granted: GRANTED });
	});

	it('returns to the first-run request, which Health Connect does re-present', async () => {
		const health = await launch();
		await health.connect();
		health.disconnect();

		expect(health.status).toBe('available');
		expect(await health.resume()).toBe(false);
	});

	it('treats an empty grant set as the decline it truthfully is', async () => {
		h.requestPermissions.mockResolvedValue({ state: 'exact', granted: [] });

		const health = await launch();
		expect(await health.connect()).toBe(false);
		expect(health.status).toBe('available');
	});
});
