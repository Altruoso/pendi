// Device-health service: owns the connect/permission state, reads the plugin
// through the runtime bridge (native mobile only), reduces raw readings to a
// HealthSnapshot via @pendi/engine, and caches the result. Raw samples never
// leave this module — only the snapshot does.

import { SvelteDate } from 'svelte/reactivity';
import type { HealthInsight, HealthSnapshot, OnboardingProfile } from '@pendi/types';
import { buildHealthSnapshot, healthInsights } from '@pendi/engine';
import { runtime } from './runtime.js';
import { api } from './api.js';
import type { HealthMetric } from './health-bridge.js';

const KEY = 'pendi_health';
const REFRESH_THROTTLE_MS = 15 * 60_000;
/** Returning to the foreground re-reads sooner — a workout or nap that just
 *  ended should show up the moment the user comes back to the app. */
const FOREGROUND_THROTTLE_MS = 3 * 60_000;
/** A snapshot older than this (or from another day) no longer steers plans. */
const PLANNING_FRESHNESS_MS = 6 * 3_600_000;
const DAY_MS = 86_400_000;

/** What Pendi reads — the full set the energy model consumes. */
const METRICS: HealthMetric[] = [
	'sleep',
	'workouts',
	'steps',
	'restingHeartRate',
	'heartRateVariability'
];

export type HealthStatus =
	| 'idle' // before init(), and forever on web (no bridge)
	| 'unsupported' // device/platform can't provide health data
	| 'setup-required' // Android: Health Connect missing or needs an update
	| 'available' // supported, access never requested
	| 'paused' // iOS: access requested before, reading turned off
	| 'connected'; // user enabled it; snapshot may still be empty (iOS opacity)

interface Persisted {
	enabled: boolean;
	/** HealthKit shows its sheet only on the FIRST request for a set of types and
	 *  gives no way to read that back, so surviving a disconnect is the only way
	 *  we can tell "never asked" from "asked, then turned off". */
	requested?: boolean;
	lastFetchedAt?: number;
	snapshot?: HealthSnapshot;
}

function loadPersisted(): Persisted {
	if (typeof localStorage === 'undefined') return { enabled: false };
	try {
		const raw = localStorage.getItem(KEY);
		if (raw) return { enabled: false, ...JSON.parse(raw) } as Persisted;
	} catch {
		/* malformed cache — start fresh */
	}
	return { enabled: false };
}

class HealthStore {
	status = $state<HealthStatus>('idle');
	platform = $state<'ios' | 'android' | null>(null);
	/** Availability reason when setup-required/unsupported. */
	reason = $state<string | null>(null);
	snapshot = $state<HealthSnapshot | null>(null);
	lastFetchedAt = $state<number | null>(null);
	refreshing = $state(false);
	/** Bumps whenever a refresh lands a *different* snapshot, so pages can quietly
	 *  regenerate the day. */
	revision = $state(0);
	/** Android reports the real grant set; iOS hides it ('unknown'). */
	permissionState = $state<'exact' | 'unknown' | null>(null);
	grantedMetrics = $state<HealthMetric[]>([]);
	/** Read-only mode (web): the snapshot is synced from the user's phone. */
	remote = $state(false);

	private enabled = false;
	private requested = false;
	private reqId = 0;
	private initialized = false;

	get visible(): boolean {
		return this.status !== 'idle' && this.status !== 'unsupported';
	}

	/** Android re-asks and reports the real grant set, so it keeps the first-run
	 *  flow; only iOS needs the resume path. */
	private get resumable(): boolean {
		return this.requested && this.platform === 'ios';
	}

	/** Call once from the shell after initRuntime() — safe to re-call. */
	async init(): Promise<void> {
		if (this.initialized) return;
		this.initialized = true;
		const bridge = runtime.health();
		if (!bridge) {
			// Web/desktop: no device access — but the phone may have synced its
			// snapshot. Try read-only mode now; refresh() retries after login.
			this.listenForeground();
			await this.refreshRemote({ force: true });
			return;
		}

		const persisted = loadPersisted();
		this.enabled = persisted.enabled;
		// An install that connected before this flag existed has still been asked.
		this.requested = persisted.requested ?? persisted.enabled;
		this.snapshot = persisted.snapshot ?? null;
		this.lastFetchedAt = persisted.lastFetchedAt ?? null;

		try {
			const avail = await bridge.isAvailable();
			this.platform = avail.platform === 'unsupported' ? null : avail.platform;
			this.reason = avail.reason ?? null;
			if (!avail.available) {
				this.status =
					avail.platform === 'android' &&
					(avail.reason === 'providerUpdateRequired' || avail.reason === 'providerUnavailable')
						? 'setup-required'
						: 'unsupported';
				return;
			}
		} catch {
			this.status = 'unsupported';
			return;
		}

		this.status = this.enabled ? 'connected' : this.resumable ? 'paused' : 'available';
		if (this.enabled) {
			void this.syncPermissions();
			void this.refresh();
		}
		this.listenForeground();
	}

	private listenForeground(): void {
		if (typeof document === 'undefined') return;
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') {
				void this.refresh({ maxAgeMs: FOREGROUND_THROTTLE_MS });
			}
		});
	}

	/** Show the OS grant flow and, on success, start reading. */
	async connect(): Promise<boolean> {
		const bridge = runtime.health();
		if (!bridge || this.status === 'unsupported') return false;
		try {
			const res = await bridge.requestPermissions({ read: METRICS });
			this.requested = true;
			this.permissionState = res.state;
			this.grantedMetrics = res.granted;
			// Android tells the truth — an empty grant set is a decline. iOS
			// can't (state 'unknown'), so an accepted sheet counts as connected.
			if (res.state === 'exact' && res.granted.length === 0) {
				this.persist();
				return false;
			}
			this.enabled = true;
			this.status = 'connected';
			this.persist();
			await this.refresh({ force: true });
			return true;
		} catch {
			return false;
		}
	}

	/** Stop reading, drop the cached snapshot, and remove the server copy. Nothing
	 *  is deleted from the device's own health store. */
	disconnect(): void {
		this.enabled = false;
		this.snapshot = null;
		this.lastFetchedAt = null;
		if (this.status === 'connected') this.status = this.resumable ? 'paused' : 'available';
		this.persist();
		if (runtime.mode() !== 'on-device') {
			void api.deleteHealthSnapshot().catch(() => {});
		}
	}

	/** Read again with the access already granted. Asking HealthKit a second time
	 *  for types it has already decided returns without presenting anything, so
	 *  this must not route through `connect()`. */
	async resume(): Promise<boolean> {
		if (!runtime.health() || this.status !== 'paused') return false;
		this.enabled = true;
		this.status = 'connected';
		this.persist();
		await this.syncPermissions();
		await this.refresh({ force: true });
		return true;
	}

	private async syncPermissions(): Promise<void> {
		try {
			const res = await runtime.health()?.checkPermissions();
			if (res) {
				this.permissionState = res.state;
				this.grantedMetrics = res.granted;
			}
		} catch {
			/* best-effort */
		}
	}

	/** Re-read the device and rebuild the snapshot. Every metric is fetched
	 *  independently, so a missing grant only degrades that metric. */
	async refresh(opts: { force?: boolean; maxAgeMs?: number } = {}): Promise<void> {
		const bridge = runtime.health();
		if (!bridge) {
			// Read-only mode: pull the phone's latest sync from the server.
			await this.refreshRemote(opts);
			return;
		}
		if (!this.enabled) return;
		const now = Date.now();
		const maxAge = opts.force ? 0 : (opts.maxAgeMs ?? REFRESH_THROTTLE_MS);
		if (this.lastFetchedAt && now - this.lastFetchedAt < maxAge) {
			return;
		}
		const mine = ++this.reqId;
		this.refreshing = true;
		try {
			const midnight = new SvelteDate(now);
			midnight.setHours(0, 0, 0, 0);
			const todayStart = midnight.getTime();

			const [sleep, workouts, steps, rhr, hrv] = await Promise.all([
				bridge.querySleep({ start: now - 15 * DAY_MS, end: now }).catch(() => null),
				// A fortnight of sessions — the movement chart's recorded bars.
				bridge.queryWorkouts({ start: todayStart - 14 * DAY_MS, end: now }).catch(() => null),
				// Steps record themselves — the always-on activity floor, so a
				// walk counts without anyone logging a "workout".
				bridge
					.queryAggregated({
						metric: 'steps',
						start: todayStart - 14 * DAY_MS,
						end: now,
						bucket: 'day'
					})
					.catch(() => null),
				bridge
					.queryAggregated({
						metric: 'restingHeartRate',
						start: todayStart - 14 * DAY_MS,
						end: now,
						bucket: 'day'
					})
					.catch(() => null),
				bridge
					.queryAggregated({
						metric: 'heartRateVariability',
						start: todayStart - 14 * DAY_MS,
						end: now,
						bucket: 'day'
					})
					.catch(() => null)
			]);
			if (mine !== this.reqId) return;

			const snapshot = buildHealthSnapshot(
				{
					sleepSessions: sleep?.sessions ?? null,
					workouts:
						workouts?.workouts.map((w) => ({
							start: w.start,
							end: w.end,
							activityType: w.activityType,
							durationSec: w.durationSec,
							calories: w.calories
						})) ?? null,
					restingHeartRate: rhr?.buckets.map((b) => ({ start: b.start, value: b.value })) ?? null,
					heartRateVariability:
						hrv?.buckets.map((b) => ({ start: b.start, value: b.value })) ?? null,
					dailySteps: steps?.buckets.map((b) => ({ start: b.start, value: b.value })) ?? null
				},
				now,
				-new Date().getTimezoneOffset()
			);
			this.setSnapshot(snapshot, now);
			this.persist();
			// Best-effort mirror, so the web shows the same guidance.
			if (runtime.mode() !== 'on-device') {
				void api.saveHealthSnapshot(snapshot).catch(() => {});
			}
		} catch {
			/* keep the previous snapshot — stale beats none */
		} finally {
			if (mine === this.reqId) this.refreshing = false;
		}
	}

	/** Swap the snapshot in, bumping `revision` only on real content change —
	 *  `capturedAt` moves every refresh, so compare the content underneath. */
	private setSnapshot(snapshot: HealthSnapshot, fetchedAt: number): void {
		const stable = (s: HealthSnapshot | null) => (s ? JSON.stringify({ ...s, capturedAt: 0 }) : '');
		const changed = stable(snapshot) !== stable(this.snapshot);
		this.snapshot = snapshot;
		this.lastFetchedAt = fetchedAt;
		if (changed) this.revision += 1;
	}

	/** Web/desktop: fetch the phone-synced snapshot (read-only). */
	private async refreshRemote(opts: { force?: boolean; maxAgeMs?: number } = {}): Promise<void> {
		const now = Date.now();
		const maxAge = opts.force ? 0 : (opts.maxAgeMs ?? REFRESH_THROTTLE_MS);
		if (this.lastFetchedAt && now - this.lastFetchedAt < maxAge) return;
		const mine = ++this.reqId;
		this.refreshing = true;
		try {
			const snapshot = await api.getHealthSnapshot();
			if (mine !== this.reqId) return;
			if (snapshot) {
				this.remote = true;
				this.status = 'connected';
				this.setSnapshot(snapshot, now);
			}
		} catch {
			/* not logged in yet / server-less mode / nothing synced — stay put */
		} finally {
			if (mine === this.reqId) this.refreshing = false;
		}
	}

	/** The snapshot for plan generation — only when fresh and from today. */
	snapshotForPlanning(): HealthSnapshot | undefined {
		if (this.status !== 'connected' || !this.snapshot || !this.lastFetchedAt) return undefined;
		const now = Date.now();
		const sameDay = new Date(this.lastFetchedAt).toDateString() === new Date(now).toDateString();
		if (!sameDay || now - this.lastFetchedAt > PLANNING_FRESHNESS_MS) return undefined;
		return this.snapshot;
	}

	/** Deterministic insight lines (≤3, engine rules). */
	insightsFor(profile: OnboardingProfile): HealthInsight[] {
		if (!this.snapshot) return [];
		try {
			return healthInsights(this.snapshot, profile, Date.now());
		} catch {
			return [];
		}
	}

	/** Open the Health app (iOS) / Health Connect settings (Android). */
	async openSettings(): Promise<void> {
		try {
			await runtime.health()?.openSettings();
		} catch {
			/* best-effort deep link */
		}
	}

	private persist(): void {
		if (typeof localStorage === 'undefined') return;
		const data: Persisted = {
			enabled: this.enabled,
			requested: this.requested,
			lastFetchedAt: this.lastFetchedAt ?? undefined,
			snapshot: this.snapshot ?? undefined
		};
		localStorage.setItem(KEY, JSON.stringify(data));
	}
}

export const health = new HealthStore();
