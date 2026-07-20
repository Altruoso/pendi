// Arrival check-ins service: owns the location permission state, schedules
// the "Heading to the gym?" local notifications for today's place-tagged
// blocks, and — on a notification tap or app foreground — reads one position
// through the runtime bridge and asks @pendi/engine's deterministic matcher
// whether the user showed up for a planned block. The position never leaves
// this module (and never leaves the device): only a match does.
//
// Warmth rules baked in: prompt by default (auto-confirm is per-place opt-in
// with an undo), "Not now" never re-prompts that block that day, a missed
// check-in produces nothing, and `fail` is never suggested here.

import type { GeneratedDayPlan, KnownPlace, PlanBlock } from '@pendi/types';
import { matchArrival, type ArrivalMatch } from '@pendi/engine';
import { toast } from 'svelte-sonner';
import { runtime } from './runtime.js';
import { api } from './api.js';
import { localDateStr } from './local-date.js';
import { loadProfile } from './profile.js';
import { bumpPlanSignal } from './plan-signal.svelte.js';

const KEY = 'pendi_arrival';
/** Foreground checks are throttled; a notification tap always checks. */
const GEO_THROTTLE_MS = 3 * 60_000;
/** Matcher window opens this early (mirrors the engine default). */
const LEAD_MIN = 20;
/** iOS caps 64 pending notifications app-wide — stay a small tenant. */
const MAX_SCHEDULED = 16;
/** Self-fetch the day plan when nothing synced it for this long. */
const SELF_SYNC_STALE_MS = 30 * 60_000;

export type ArrivalStatus =
	| 'idle' // before init(), and forever off mobile (no bridge)
	| 'unsupported' // bridge exists but the device can't provide location
	| 'available' // supported, user hasn't enabled check-ins yet
	| 'connected' // enabled + location granted
	| 'denied'; // enabled but the OS permission was declined

export interface PendingCheckin {
	block: PlanBlock;
	place: KnownPlace;
	distanceM?: number;
	/** True when a position verified the arrival; false is the honest
	 *  "couldn't tell from in here — were you there?" prompt. */
	verified: boolean;
}

interface Persisted {
	enabled: boolean;
	/** `${date}:${uid}` keys already prompted/acted — never re-prompt. */
	promptedKeys: string[];
	/** Scheduled-notification ledger: `${date}:${uid}` → notification id. */
	scheduled: Record<string, number>;
	lastSyncAt?: number;
}

function loadPersisted(): Persisted {
	if (typeof localStorage === 'undefined') {
		return { enabled: false, promptedKeys: [], scheduled: {} };
	}
	try {
		const raw = localStorage.getItem(KEY);
		if (raw) {
			return {
				enabled: false,
				promptedKeys: [],
				scheduled: {},
				...JSON.parse(raw)
			} as Persisted;
		}
	} catch {
		/* malformed cache — start fresh */
	}
	return { enabled: false, promptedKeys: [], scheduled: {} };
}

/** FNV-1a over the key, masked positive — a stable i32 notification id, so a
 *  reschedule replaces in place and cancellation is a ledger diff. */
function notificationId(key: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < key.length; i++) {
		h ^= key.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h & 0x7fffffff) | 1;
}

const minutesOf = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
const nowMinOfDay = () => {
	const d = new Date();
	return d.getHours() * 60 + d.getMinutes();
};

class ArrivalStore {
	status = $state<ArrivalStatus>('idle');
	pending = $state<PendingCheckin | null>(null);
	/** True while a position read is in flight after a tap ("checking…"). */
	checking = $state(false);

	private enabled = false;
	private promptedKeys = new Set<string>();
	private scheduled: Record<string, number> = {};
	private lastSyncAt: number | null = null;
	private lastCheckAt = 0;
	private reqId = 0;
	private initialized = false;

	private planDate = '';
	private todayBlocks: PlanBlock[] = [];
	private places: KnownPlace[] = [];

	/** Whether the enable/permission UI should render (mobile only — places
	 *  management itself ships everywhere; they're profile data). */
	get visible(): boolean {
		return this.status !== 'idle' && this.status !== 'unsupported';
	}

	get enabledState(): boolean {
		return this.enabled;
	}

	/** Call once from the shell after initRuntime() — safe to re-call. */
	async init(): Promise<void> {
		if (this.initialized) return;
		this.initialized = true;
		const bridge = runtime.geolocation();
		if (!bridge) return; // web/desktop: stays idle, UI hidden

		const persisted = loadPersisted();
		this.enabled = persisted.enabled;
		this.lastSyncAt = persisted.lastSyncAt ?? null;
		const today = localDateStr();
		this.promptedKeys = new Set(persisted.promptedKeys.filter((k) => k.startsWith(today)));
		this.scheduled = persisted.scheduled;

		try {
			const perm = await bridge.checkPermission();
			this.status = !this.enabled ? 'available' : perm === 'denied' ? 'denied' : 'connected';
		} catch {
			this.status = 'unsupported';
			return;
		}

		this.listenForeground();
		// Own tap subscription, deliberately independent of the hosted-push
		// registration path (which never arms in on-device mode or when push
		// permission is declined) — local check-in taps must always route.
		void runtime
			.notifications()
			?.onNotificationTapped((n) => {
				if (n.data?.kind !== 'arrival-checkin') return;
				void this.checkNow('tap');
			})
			.catch(() => {});
		if (this.enabled) void this.maybeSelfSync();
	}

	private listenForeground(): void {
		if (typeof document === 'undefined') return;
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState !== 'visible') return;
			void this.checkNow('foreground');
			void this.maybeSelfSync();
		});
	}

	/** Show the OS permission prompt and enable check-ins. A denial still
	 *  enables the notification path — taps degrade to the honest unverified
	 *  prompt. */
	async connect(): Promise<boolean> {
		const bridge = runtime.geolocation();
		if (!bridge || this.status === 'unsupported') return false;
		try {
			const perm = await bridge.requestPermission();
			this.enabled = true;
			this.status = perm === 'granted' ? 'connected' : 'denied';
			this.persist();
			void this.maybeSelfSync(true);
			return perm === 'granted';
		} catch {
			return false;
		}
	}

	/** Turn check-ins off: cancel every scheduled notification, forget state. */
	async disconnect(): Promise<void> {
		this.enabled = false;
		this.pending = null;
		const ids = Object.values(this.scheduled);
		this.scheduled = {};
		this.promptedKeys.clear();
		if (this.status === 'connected' || this.status === 'denied') this.status = 'available';
		if (typeof localStorage !== 'undefined') localStorage.removeItem(KEY);
		if (ids.length)
			await runtime
				.notifications()
				?.cancelLocal?.(ids)
				.catch(() => {});
	}

	/**
	 * Feed today's plan (Today's page effect calls this on every plan load /
	 * edit). Reschedules the check-in notifications to match: one per future,
	 * un-acted, place-tagged block — deterministic ids, so re-scheduling
	 * replaces and the ledger diff cancels stale ones.
	 */
	async syncPlan(plan: GeneratedDayPlan, places: KnownPlace[]): Promise<void> {
		const today = localDateStr();
		if (plan.date !== today) return;
		this.planDate = plan.date;
		this.todayBlocks = plan.blocks;
		this.places = places;
		this.lastSyncAt = Date.now();
		if (!this.enabled) {
			this.persist();
			return;
		}

		const notif = runtime.notifications();
		const placeById = new Map(places.map((p) => [p.id, p]));
		const nowMin = nowMinOfDay();
		const candidates = plan.blocks
			.filter((b) => b.placeId && b.outcome === undefined && placeById.has(b.placeId))
			.filter((b) => minutesOf(b.start) > nowMin)
			.sort((a, b) => minutesOf(a.start) - minutesOf(b.start))
			.slice(0, MAX_SCHEDULED);

		const desired: Record<string, PlanBlock> = Object.fromEntries(
			candidates.map((b) => [`${today}:${b.uid}`, b])
		);

		// Cancel ledger entries no longer wanted (edited away, marked done…).
		const stale = Object.entries(this.scheduled).filter(([key]) => !(key in desired));
		if (stale.length) {
			await notif?.cancelLocal?.(stale.map(([, id]) => id)).catch(() => {});
			for (const [key] of stale) delete this.scheduled[key];
		}

		if (notif?.scheduleLocal) {
			for (const [key, block] of Object.entries(desired)) {
				const place = placeById.get(block.placeId!)!;
				const id = notificationId(`arrival:${key}`);
				const startMin = minutesOf(block.start);
				const [y, m, d] = today.split('-').map(Number);
				const atMs = new Date(y, m - 1, d, Math.floor(startMin / 60), startMin % 60).getTime();
				try {
					await notif.scheduleLocal({
						id,
						title: `Heading to ${place.label}?`,
						body: 'Tap to check in when you arrive.',
						atMs,
						data: { kind: 'arrival-checkin', date: today, uid: block.uid, placeId: place.id }
					});
					this.scheduled[key] = id;
				} catch {
					/* scheduling is best-effort — the foreground path still works */
				}
			}
		}
		this.persist();
	}

	/**
	 * Read one position and match it against today's place-tagged blocks.
	 * Foreground checks are throttled and silent on no-match; a tap always
	 * checks and always answers — with the unverified prompt when location
	 * can't (denied, timeout, coarse fix).
	 */
	async checkNow(reason: 'foreground' | 'tap'): Promise<void> {
		if (!this.enabled || this.pending) return;
		const now = Date.now();
		if (reason === 'foreground' && now - this.lastCheckAt < GEO_THROTTLE_MS) return;

		// Cheap pre-check before any GPS spin-up: is any un-prompted,
		// un-acted place-block window even active?
		const today = localDateStr();
		if (this.planDate !== today) {
			if (reason === 'foreground') return; // stale plan; self-sync will catch up
			await this.maybeSelfSync(true);
			if (this.planDate !== today) return;
		}
		const nowMin = nowMinOfDay();
		const placeById = new Map(this.places.map((p) => [p.id, p]));
		const active = this.todayBlocks.filter(
			(b) =>
				b.placeId &&
				b.outcome === undefined &&
				placeById.has(b.placeId) &&
				!this.promptedKeys.has(`${today}:${b.uid}`) &&
				nowMin >= minutesOf(b.start) - LEAD_MIN &&
				nowMin <= minutesOf(b.end)
		);
		if (active.length === 0) return;
		this.lastCheckAt = now;

		const bridge = runtime.geolocation();
		if (!bridge || this.status === 'denied') {
			if (reason === 'tap') this.promptUnverified(active[0], placeById);
			return;
		}

		const mine = ++this.reqId;
		this.checking = reason === 'tap';
		try {
			const fix = await bridge.getCurrentPosition();
			if (mine !== this.reqId) return;
			if (!fix) {
				if (reason === 'tap') this.promptUnverified(active[0], placeById);
				return;
			}
			const matches = matchArrival(
				this.todayBlocks,
				this.places,
				{ kind: 'location', lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM, at: fix.at },
				{ date: today, minOfDay: nowMinOfDay(), ms: Date.now() }
			).filter((m) => !this.promptedKeys.has(`${today}:${m.uid}`));
			const match = matches[0];
			if (!match) {
				// Coarse/absent fix or genuinely elsewhere: a tap still deserves
				// an answer — the honest, manual one.
				if (reason === 'tap') this.promptUnverified(active[0], placeById);
				return;
			}
			const block = this.todayBlocks.find((b) => b.uid === match.uid)!;
			const place = placeById.get(match.placeId)!;
			if (match.autoConfirm) {
				await this.commitAuto(block, place, match);
			} else {
				this.pending = { block, place, distanceM: match.distanceM, verified: true };
			}
		} catch {
			if (reason === 'tap' && mine === this.reqId) this.promptUnverified(active[0], placeById);
		} finally {
			if (mine === this.reqId) this.checking = false;
		}
	}

	/** Mark the pending block done — the exact manual path, via override. */
	async confirm(): Promise<void> {
		const p = this.pending;
		if (!p) return;
		this.pending = null;
		this.markPrompted(p.block.uid);
		try {
			await api.saveOverride({
				date: localDateStr(),
				uid: p.block.uid,
				op: 'modify',
				patch: { outcome: 'success' }
			});
			bumpPlanSignal();
		} catch {
			toast.error("Couldn't record that.");
		}
	}

	/** "Not now": silent, and never asks about this block again today. */
	dismiss(): void {
		const p = this.pending;
		if (!p) return;
		this.pending = null;
		this.markPrompted(p.block.uid);
	}

	private promptUnverified(block: PlanBlock, placeById: Map<string, KnownPlace>): void {
		const place = placeById.get(block.placeId!);
		if (!place) return;
		this.pending = { block, place, verified: false };
	}

	/** Per-place opt-in auto path: mark done immediately, offer an undo. */
	private async commitAuto(
		block: PlanBlock,
		place: KnownPlace,
		match: ArrivalMatch
	): Promise<void> {
		void match;
		this.markPrompted(block.uid);
		const date = localDateStr();
		try {
			await api.saveOverride({
				date,
				uid: block.uid,
				op: 'modify',
				patch: { outcome: 'success' }
			});
			bumpPlanSignal();
			toast(`Made it to ${place.label} — checked off.`, {
				action: {
					label: 'Undo',
					onClick: () => {
						void api
							.saveOverride({ date, uid: block.uid, op: 'modify', patch: { outcome: null } })
							.then(() => bumpPlanSignal())
							.catch(() => toast.error("Couldn't undo that."));
					}
				}
			});
		} catch {
			/* quiet — the block simply stays open for the manual path */
		}
	}

	private markPrompted(uid: string): void {
		this.promptedKeys.add(`${localDateStr()}:${uid}`);
		this.persist();
	}

	/** When nothing fed the plan recently (Today unmounted), fetch the
	 *  deterministic day ourselves — zero AI credits (`refine: false`). */
	private async maybeSelfSync(force = false): Promise<void> {
		if (!this.enabled) return;
		const now = Date.now();
		if (!force && this.lastSyncAt && now - this.lastSyncAt < SELF_SYNC_STALE_MS) return;
		if (this.planDate === localDateStr() && !force && this.lastSyncAt) return;
		try {
			const profile = await loadProfile();
			if (!profile || profile.places.length === 0) return;
			const plan = await api.generateDayPlan(profile, localDateStr(), { refine: false });
			await this.syncPlan(plan, profile.places);
		} catch {
			/* offline / logged out — the Today page feed will catch up */
		}
	}

	private persist(): void {
		if (typeof localStorage === 'undefined') return;
		const data: Persisted = {
			enabled: this.enabled,
			promptedKeys: [...this.promptedKeys],
			scheduled: this.scheduled,
			lastSyncAt: this.lastSyncAt ?? undefined
		};
		localStorage.setItem(KEY, JSON.stringify(data));
	}
}

export const arrival = new ArrivalStore();
