import type {
	BalanceDay,
	CreatePursuitRequest,
	DayOverride,
	FinishPushRequest,
	GeneratedDayPlan,
	HealthSnapshot,
	LogCycleActualsRequest,
	LogPursuitProgressRequest,
	OnboardingProfile,
	ProfileQuotas,
	ReorderPursuitsRequest,
	SaveOverrideRequest,
	ScheduleUpdateRequest,
	ScheduleVersion,
	UpdatePursuitRequest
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
		const nextDay = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
		const nextWakeOverride = engine.wakeOverrideOf(
			await repos.overrides.byDate(LOCAL_USER, nextDay).catch(() => [])
		);
		// Pursuits work fully offline: suggestion blocks + quota reports come
		// from the same engine code the server runs.
		const pursuits = await repos.pursuits.listByUser(LOCAL_USER).catch(() => []);
		return engine.expandSchedule(version.blocks, profile, date, undefined, overrides, {
			health,
			nextWakeOverride,
			pursuits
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
		updateExamPlan: () => serverOnly('Exam plans'),
		confirmExamPlan: () => serverOnly('Exam plans'),
		// Tracked media lives server-side, so promotion does too; suggestions
		// degrade to a graceful empty (the Lists tab teaches the same thing).
		promoteMediaToPursuit: () => serverOnly('Watchlist'),
		getPursuitSuggestions: async () => ({ aiAvailable: false, suggestions: [] })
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
			// Mirror the server: patches MERGE into the day's existing override
			// (marking a moved block done must not un-move it); a null value
			// clears that key; an empty modify removes the override entirely.
			let op = input.op;
			let patch = input.patch;
			if (input.op === 'modify' || input.op === 'add') {
				const existing = (await repos.overrides.byDate(LOCAL_USER, input.date)).find(
					(o) => o.uid === input.uid && o.op !== 'exclude'
				);
				if (existing) {
					op = existing.op === 'add' ? 'add' : input.op;
					patch = { ...existing.patch, ...input.patch };
				}
				patch = Object.fromEntries(
					Object.entries(patch ?? {}).filter(([, v]) => v != null)
				) as DayOverride['patch'];
				if (op === 'modify' && Object.keys(patch ?? {}).length === 0) {
					await repos.overrides.remove(LOCAL_USER, input.date, input.uid).catch(() => {});
					return;
				}
			}
			const override: DayOverride = {
				id: `${input.date}:${input.uid}`,
				date: input.date,
				uid: input.uid,
				op,
				patch,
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
			repos.focusSessions.record(LOCAL_USER, input as never),

		// ── Pursuits & quotas (fully on-device — docs/GOALS.md) ─────────────
		logCycleActuals: (input: LogCycleActualsRequest) =>
			repos.cycleLogs.upsertFor(LOCAL_USER, input),
		getPursuits: async () => engine.sortPursuits(await repos.pursuits.listByUser(LOCAL_USER)),
		reorderPursuits: async ({ ids }: ReorderPursuitsRequest) => {
			const owned = new Set((await repos.pursuits.listByUser(LOCAL_USER)).map((p) => p.id));
			await Promise.all(
				ids
					.filter((id) => owned.has(id))
					.map((id, i) => repos.pursuits.patch(LOCAL_USER, id, { sortOrder: i }))
			);
			return engine.sortPursuits(await repos.pursuits.listByUser(LOCAL_USER));
		},
		createPursuit: (input: CreatePursuitRequest) =>
			repos.pursuits.createFor(LOCAL_USER, {
				...input,
				nature: input.nature?.length ? input.nature : engine.natureDefaultsForKind(input.kind),
				status: 'active',
				log:
					input.progress.current > 0
						? [
								{
									at: nowIso(),
									delta: input.progress.current,
									note: 'credited at creation',
									source: 'media-sync' as const
								}
							]
						: [],
				createdAt: nowIso()
			}),
		updatePursuit: async (id: string, patch: UpdatePursuitRequest) => {
			const existing = await repos.pursuits.get(LOCAL_USER, id);
			if (!existing) throw new Error('No such pursuit');
			const updated = await repos.pursuits.patch(LOCAL_USER, id, {
				...patch,
				...(patch.status === 'done' && existing.status !== 'done' ? { completedAt: nowIso() } : {})
			});
			if (!updated) throw new Error('No such pursuit');
			if (patch.status && patch.status !== 'done' && existing.completedAt) {
				await repos.pursuits.clearCompletion(LOCAL_USER, id);
				return { ...updated, completedAt: undefined };
			}
			return updated;
		},
		deletePursuit: (id: string) => repos.pursuits.remove(LOCAL_USER, id),
		logPursuitProgress: async (id: string, input: LogPursuitProgressRequest) => {
			const pursuit = await repos.pursuits.get(LOCAL_USER, id);
			if (!pursuit) throw new Error('No such pursuit');
			const delta = input.delta ?? (input.current ?? 0) - pursuit.progress.current;
			const next = engine.applyProgressLog(pursuit, {
				at: nowIso(),
				delta,
				note: input.note,
				source: 'user'
			});
			const updated = await repos.pursuits.patch(LOCAL_USER, id, {
				progress: next.progress,
				log: next.log,
				status: next.status,
				...(next.completedAt ? { completedAt: next.completedAt } : {})
			});
			if (!updated) throw new Error('No such pursuit');
			if (pursuit.completedAt && !next.completedAt) {
				await repos.pursuits.clearCompletion(LOCAL_USER, id);
				return { ...updated, completedAt: undefined };
			}
			return updated;
		},
		// The keyword heuristic runs on-device — same engine code the server
		// uses as its keyless floor; aiAvailable stays honest.
		classifyGame: async (title: string) => {
			const h = engine.classifyGameHeuristic(title);
			return {
				disposition: h.disposition,
				reason:
					h.disposition === 'amenity'
						? 'Looks like a repeatable setup — sessions, not an ending.'
						: '',
				aiAvailable: false,
				tags: h.tags
			};
		},
		planFinishPush: async (id: string, input: FinishPushRequest) => {
			const profile = await requireProfile();
			const [pursuit, all] = await Promise.all([
				repos.pursuits.get(LOCAL_USER, id),
				repos.pursuits.listByUser(LOCAL_USER)
			]);
			if (!pursuit) throw new Error('No such pursuit');
			if (pursuit.status !== 'active') throw new Error('Only an active pursuit can get a push.');
			const d = engine.goalDistanceOf(pursuit);
			if (d == null) throw new Error('Give this pursuit a measurable total first.');
			if (d > engine.PURSUIT_TUNING.pushMaxDistance) {
				throw new Error(
					`A finish push is for the home stretch — you're ~${Math.round(d * 100)}% from the end.`
				);
			}
			if (engine.inCompletionCooldown(all, input.from)) {
				throw new Error('Something just got finished — let the win breathe for a few days.');
			}
			const version = await currentVersion(input.from);
			const blocks = version ? version.blocks : engine.buildBaseSchedule(profile);
			const composed = engine.composeFinishPush(
				blocks,
				profile,
				pursuit,
				{ from: input.from, to: input.to },
				{ dailyMin: input.dailyMin }
			);
			if (composed.days.length === 0) throw new Error('Those days are too full for a push.');
			const pushVersion: ScheduleVersion = {
				id: crypto.randomUUID(),
				priority: engine.FINISH_PUSH_PRIORITY,
				validFrom: input.from,
				validUntil: input.to,
				blocks: composed.blocks,
				source: 'user',
				createdAt: nowIso()
			};
			await repos.schedules.append(LOCAL_USER, pushVersion);
			return {
				versionId: pushVersion.id,
				perDayMin: composed.perDayMin,
				days: composed.days,
				pausedUids: composed.pausedUids,
				note: composed.note
			};
		},
		cancelFinishPush: async (id: string) => {
			const prefix = engine.pursuitPushUid(id);
			const versions = await repos.schedules.listByUser(LOCAL_USER);
			const isPush = (v: ScheduleVersion) => v.blocks.some((b) => b.uid.startsWith(prefix));
			const active = versions.filter(
				(v) => isPush(v) && (v.validUntil == null || v.validUntil >= todayStr())
			);
			if (!active.length) return;
			const until = active
				.map((v) => v.validUntil)
				.sort()
				.at(-1);
			const restored = engine.resolveSchedule(
				versions.filter((v) => !isPush(v)),
				todayStr()
			);
			if (!restored) return;
			await repos.schedules.append(LOCAL_USER, {
				id: crypto.randomUUID(),
				priority: engine.FINISH_PUSH_PRIORITY,
				validFrom: todayStr(),
				validUntil: until ?? todayStr(),
				blocks: restored.blocks,
				source: 'user',
				createdAt: nowIso()
			});
		},
		saveQuotas: async (quotas: ProfileQuotas) => {
			const profile = await requireProfile();
			const next = { ...profile, quotas };
			await repos.profiles.save(LOCAL_USER, next);
			return next;
		},
		// Local reflections: the deterministic state line (no LLM on-device yet).
		getBalanceReflection: async (date: string, clientToday?: string) => {
			const profile = await requireProfile();
			const plan = await planFor(profile, date);
			const q = plan.quota;
			const anchor = clientToday ?? todayStr();
			const tense = date < anchor ? 'past' : date > anchor ? 'future' : 'today';
			let text = '';
			if (q) {
				if (tense === 'future') {
					text =
						q.sleep.state === 'under'
							? 'The plan ahead would run short on sleep — there is still time to soften it.'
							: q.obligated?.state === 'over'
								? 'The plan ahead runs heavy — it can still be thinned.'
								: 'The plan ahead holds its shape — rest, work and your own time all have room.';
				} else if (tense === 'past') {
					text =
						q.sleep.state === 'under'
							? 'Sleep ran short that cycle.'
							: q.youTime.state === 'under'
								? 'You-time ran tight that day.'
								: 'A well-shaped cycle — rest, work, company and your own time all found room.';
				} else {
					text =
						q.sleep.state === 'under'
							? 'Sleep is running short this cycle — the evening can still give it back.'
							: q.youTime.state === 'under'
								? 'You-time is running tight — guard a gap where you can.'
								: q.social.state === 'under' && q.social.targetMin > 0
									? 'Connection is running thin today — even a short call counts.'
									: q.obligated?.state === 'over'
										? 'Today is carrying a heavy load — an honest day, not a failing one.'
										: 'Today is holding its shape — rest, work, company and your own time all have room.';
				}
			}
			return { date, text, aiAvailable: false };
		},
		getBalanceHistory: async (from: string, to: string) => {
			const profile = await requireProfile();
			const span = Math.round(
				(Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000
			);
			if (Number.isNaN(span) || span < 0) return [];
			const days = Math.min(span, 30) + 1;
			const out: BalanceDay[] = [];
			const actuals = await repos.cycleLogs.byRange(LOCAL_USER, from, to).catch(() => []);
			for (let i = 0; i < days; i++) {
				const date = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86400000)
					.toISOString()
					.slice(0, 10);
				const plan = await planFor(profile, date);
				const logged = actuals.find((a) => a.date === date);
				if (plan.balance)
					out.push({
						date,
						balance: plan.balance,
						quota: plan.quota,
						...(logged ? { actuals: logged } : {})
					});
			}
			return out;
		}
	};

	return impl as unknown as PendiApi;
}
