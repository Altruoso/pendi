import type {
	DayOverride,
	GeneratedDayPlan,
	HealthSnapshot,
	OnboardingProfile,
	SaveOverrideRequest,
	ScheduleUpdateRequest,
	ScheduleVersion
} from '@pendi/types';
import { serverOnly, type PendiApi } from '@pendi/app-core';

/** The one user of an embedded database. */
const LOCAL_USER = 'local';

/**
 * The embedded-store implementation of the api port: @pendi/data repositories
 * over @surrealdb/wasm (IndexedDB) + the same @pendi/engine the server runs.
 * Day planning is fully on-device; genuinely server-bound features throw
 * ServerRequiredError, which the shared pages absorb (toasts / empty states).
 */
export async function makeLocalApi(): Promise<PendiApi> {
	const [{ createLocalDb }, { createWasmEngines }, engine] = await Promise.all([
		import('@pendi/data'),
		import('@surrealdb/wasm'),
		import('@pendi/engine')
	]);
	const { repos } = await createLocalDb({ engines: { ...createWasmEngines() } });

	const todayStr = () => new Date().toISOString().slice(0, 10);
	const nowIso = () => new Date().toISOString();

	async function currentVersion(date: string): Promise<ScheduleVersion | null> {
		const versions = await repos.schedules.listByUser(LOCAL_USER);
		return engine.resolveSchedule(versions, date);
	}

	/** Resolve (or lazily create) the schedule and expand one day, like the server. */
	async function planFor(
		profile: OnboardingProfile,
		date: string,
		health?: HealthSnapshot
	): Promise<GeneratedDayPlan> {
		let version = await currentVersion(date);
		if (!version) {
			version = {
				id: crypto.randomUUID(),
				priority: 0,
				validFrom: todayStr(),
				validUntil: null,
				blocks: engine.buildBaseSchedule(profile),
				source: 'profile',
				createdAt: nowIso()
			};
			await repos.schedules.append(LOCAL_USER, version);
		}
		const overrides = await repos.overrides.byDate(LOCAL_USER, date);
		const nextDay = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000)
			.toISOString()
			.slice(0, 10);
		const nextWakeOverride = engine.wakeOverrideOf(
			await repos.overrides.byDate(LOCAL_USER, nextDay).catch(() => [])
		);
		return engine.expandSchedule(version.blocks, profile, date, undefined, overrides, {
			health,
			nextWakeOverride
		});
	}

	async function requireProfile(): Promise<OnboardingProfile> {
		const profile = await repos.profiles.get(LOCAL_USER);
		if (!profile) throw new Error('No local profile yet');
		return profile;
	}

	// Server-bound surface: every method exists (PendiApi is the full client
	// shape) but throws ServerRequiredError — the pages' existing error paths
	// handle it. Implemented methods override below.
	const base = {
		ping: async () => true,
		getChatCapabilities: async () => ({ available: false, model: null }),
		getChatHistory: async () => [],
		// Local mode is single-device: the health bridge reads directly, so
		// there is no server to mirror the snapshot to (and nothing to fetch).
		saveHealthSnapshot: async () => {},
		getHealthSnapshot: async () => null,
		deleteHealthSnapshot: async () => {},
		getReleases: async () => [],
		getTrackedMedia: async () => [],
		getExamPlans: async () => [],
		getFriends: async () => [],
		getMeetups: async () => [],
		calendarIcsUrl: () => serverOnly('Calendar feeds'),
		chatStream: () => serverOnly('Chat'),
		clearChat: () => serverOnly('Chat'),
		assessPlan: async () => ({ ok: true as const, note: null }),
		suggest: async () => ({ aiAvailable: false, amenities: [], goals: [] }),
		enrichAmenity: () => serverOnly('Amenity enrichment'),
		searchMedia: () => serverOnly('Media search'),
		trackMedia: () => serverOnly('Watchlist'),
		untrackMedia: () => serverOnly('Watchlist'),
		updateTrackedMedia: () => serverOnly('Watchlist'),
		getMediaDetail: () => serverOnly('Watchlist'),
		getReaderState: async () => ({ folders: [], subs: [] }),
		getFeedItems: async () => [],
		refreshFeeds: async () => ({ added: 0 }),
		subscribeFeed: () => serverOnly('Feeds'),
		unsubscribeFeed: () => serverOnly('Feeds'),
		updateSubscription: () => serverOnly('Feeds'),
		reorderSubscriptions: () => serverOnly('Feeds'),
		createFolder: () => serverOnly('Feeds'),
		renameFolder: () => serverOnly('Feeds'),
		deleteFolder: () => serverOnly('Feeds'),
		reorderFolders: () => serverOnly('Feeds'),
		markFeedItemsRead: () => serverOnly('Feeds'),
		getFeedRecommendations: () => serverOnly('Feeds'),
		sendFriendRequest: () => serverOnly('Circle'),
		acceptFriend: () => serverOnly('Circle'),
		removeFriend: () => serverOnly('Circle'),
		setFriendSharing: () => serverOnly('Circle'),
		getMutualAvailability: () => serverOnly('Circle'),
		proposeMeetup: () => serverOnly('Circle'),
		respondMeetup: () => serverOnly('Circle'),
		createExamPlan: () => serverOnly('Exam plans'),
		confirmExamPlan: () => serverOnly('Exam plans')
	};

	const impl = {
		...base,

		// ── Profile ──────────────────────────────────────────────────────────
		getProfile: () => repos.profiles.get(LOCAL_USER),
		saveProfile: async (profile: OnboardingProfile) => {
			await repos.profiles.save(LOCAL_USER, profile);
			return profile;
		},

		// ── Day planning (the on-device core) ───────────────────────────────
		generateDayPlan: async (
			profile: OnboardingProfile,
			date: string,
			opts?: { refresh?: boolean; refine?: boolean; health?: HealthSnapshot }
		) => planFor(profile, date, opts?.health),

		getSchedule: async (date?: string) => {
			const d = date ?? todayStr();
			const version = await currentVersion(d);
			if (version) return version;
			const profile = await requireProfile();
			return {
				id: crypto.randomUUID(),
				priority: 0,
				validFrom: todayStr(),
				validUntil: null,
				blocks: engine.buildBaseSchedule(profile),
				source: 'profile' as const,
				createdAt: nowIso()
			};
		},

		updateSchedule: async (input: ScheduleUpdateRequest) => {
			const version: ScheduleVersion = {
				id: crypto.randomUUID(),
				priority: input.priority ?? 0,
				validFrom: input.validFrom ?? todayStr(),
				validUntil: input.validUntil ?? null,
				blocks: input.blocks,
				source: input.source ?? 'user',
				createdAt: nowIso()
			};
			await repos.schedules.append(LOCAL_USER, version);
			return version;
		},

		recreateSchedule: async () => {
			const profile = await requireProfile();
			await repos.schedules.clearByUser(LOCAL_USER);
			await repos.overrides.clearFrom(LOCAL_USER, todayStr());
			const version: ScheduleVersion = {
				id: crypto.randomUUID(),
				priority: 0,
				validFrom: todayStr(),
				validUntil: null,
				blocks: engine.buildBaseSchedule(profile),
				source: 'profile',
				createdAt: nowIso()
			};
			await repos.schedules.append(LOCAL_USER, version);
			return version;
		},

		saveOverride: async (input: SaveOverrideRequest) => {
			const override: DayOverride = {
				id: `${input.date}:${input.uid}`,
				date: input.date,
				uid: input.uid,
				op: input.op,
				patch: input.patch,
				source: 'user',
				createdAt: nowIso()
			};
			await repos.overrides.upsert(LOCAL_USER, override);
		},

		deleteOverride: async (date: string, uid: string) => {
			await repos.overrides.remove(LOCAL_USER, date, uid);
		},

		// ── Todos / reminders / focus ────────────────────────────────────────
		getTodos: () => repos.todos.listByUser(LOCAL_USER),
		createTodo: (input: { title: string }) =>
			repos.todos.createFor(LOCAL_USER, {
				title: input.title,
				status: 'open',
				createdAt: nowIso()
			} as never),
		updateTodo: async (id: string, patch: Record<string, unknown>) => {
			const updated = await repos.todos.patch(LOCAL_USER, id, patch as never);
			if (!updated) throw new Error('Todo not found');
			return updated;
		},
		deleteTodo: (id: string) => repos.todos.remove(LOCAL_USER, id),
		getReminders: () => repos.reminders.listByUser(LOCAL_USER),
		createReminder: (input: Record<string, unknown>) =>
			repos.reminders.createFor(LOCAL_USER, {
				...input,
				status: 'pending',
				createdAt: nowIso()
			} as never),
		dismissReminder: (id: string) => repos.reminders.setStatus(LOCAL_USER, id, 'dismissed'),
		getFocusSessions: (date: string) => repos.focusSessions.forDay(LOCAL_USER, date),
		recordFocus: (input: Record<string, unknown>) =>
			repos.focusSessions.record(LOCAL_USER, input as never)
	};

	return impl as unknown as PendiApi;
}
