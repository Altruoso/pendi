import type {
	BalanceDay,
	CreateCalendarSourceRequest,
	CreatePursuitRequest,
	CreateProjectCadenceRequest,
	CreateTimeSliceRequest,
	RecordProgressRequest,
	ImportCalendarFileRequest,
	SavePlanConflictDecisionRequest,
	UpdateCalendarSourceRequest,
	FinishPushRequest,
	HealthSnapshot,
	LibraryItem,
	LibraryItemKind,
	LogCycleActualsRequest,
	SaveJournalRequest,
	UpdateJournalRequest,
	CreateTrackerRequest,
	UpdateTrackerRequest,
	IngestTrackerRequest,
	LogTrackerRequest,
	CreateTrackerGroupRequest,
	UpdateTrackerGroupRequest,
	MarkActivityRequest,
	TrackerSystem,
	LogPursuitProgressRequest,
	OnboardingProfile,
	ProfileQuotas,
	ReorderPursuitsRequest,
	SaveOverrideRequest,
	SaveTreeInput,
	SaveMediaInput,
	ScheduleUpdateRequest,
	ScheduleVersion,
	TreeSpec,
	UpdatePursuitRequest,
	UpdateProjectCadenceRequest,
	UpdateTimeSliceRequest,
	CreateRhythmRequest,
	UpdateRhythmRequest
} from '@pendi/types';
import {
	LIBRARY_TREE_BLOB_MIME,
	journalPreview,
	localDayISO,
	trackerWithSignal,
	TRACKER_SIGNALS
} from '@pendi/types';
import type { LibraryItemRow } from '@pendi/data';
import type { TrackerDerivePorts } from '@pendi/engine';
import { serverOnly, type PendiApi } from '@pendi/app-core';
import type { Surreal } from 'surrealdb';
import { byok } from '../byok.svelte';
import { LOCAL_USER, makeLocalCore } from './local-core';
import { makeLocalChat } from './local-chat';
import { makeLocalMedia } from './local-media';
import { makeLocalExams } from './local-exams';
import { makeLocalProjects } from './local-projects';
import { makeLocalCohesion } from './local-cohesion';
import { makeLocalReader } from './local-reader';
import { makeLocalSuggest } from './local-suggest';

/** The inline base64 blob becomes a `data:` url the widget fetches directly —
 *  no S3, no presigning, as on-device avatars are served. */
function rowToItem(row: LibraryItemRow): LibraryItem {
	// A tree serves opaque baked geometry under the tree mime; media serves its
	// original bytes under the real content type, so `<img>`/`<video>` render it.
	const urlMime = row.kind === 'tree' ? LIBRARY_TREE_BLOB_MIME : row.mimeType;
	return {
		id: row.id,
		kind: row.kind,
		scope: row.scope,
		owned: true,
		keywords: row.keywords ?? [],
		source: row.source,
		url: `data:${urlMime};base64,${row.blobData ?? ''}`,
		...(row.previewData ? { previewUrl: `data:image/png;base64,${row.previewData}` } : {}),
		mimeType: row.mimeType || LIBRARY_TREE_BLOB_MIME,
		...(row.size != null ? { size: row.size } : {}),
		...(row.width != null ? { width: row.width } : {}),
		...(row.height != null ? { height: row.height } : {}),
		...(row.durationMs != null ? { durationMs: row.durationMs } : {}),
		...(row.treeSpec ? { treeSpec: row.treeSpec as unknown as TreeSpec } : {}),
		...(row.state ? { state: row.state } : {}),
		createdAt: row.createdAt
	};
}

/**
 * Erase the on-device database — every table and row of the embedded SurrealKV
 * store. All `TauriSurreal` handles share the ONE native connection, so this
 * reaches the same store the running api uses. Best-effort: a missing db is
 * already wiped.
 */
export async function wipeLocalData(): Promise<void> {
	const { ensureNsDb } = await import('@pendi/data');
	const { TauriSurreal } = await import('./tauri-surreal');
	const shim = new TauriSurreal();
	await shim.connect();
	const db = shim as unknown as Surreal;
	await ensureNsDb(db, 'pendi', 'pendi');
	await db.query('REMOVE DATABASE IF EXISTS pendi;');
}

/** Enough past that today's plan and recent reflection have their real anchors. */
const LOCAL_IMPORT_PAST_DAYS = 45;
const LOCAL_IMPORT_FUTURE_DAYS = 400;

/**
 * The public `/config/*` readers, on device.
 *
 * Three of them answer EMPTY, which is the truth rather than a degradation:
 * these are admin-managed settings, there is no admin console behind this app,
 * and every consumer already reads empty as "use your own default". The asset
 * cache epoch is the clearest case — it defeats an origin serving a MUTABLE file
 * under a stable name with a long `max-age`, and a device has no such origin
 * (the textures are files inside the app bundle, replaced by installing a
 * build).
 *
 * `getMediaConfig` stays server-bound because `maxUploadBytes` reports what a
 * SERVER will accept, not a setting; answering it here would invent a limit
 * nothing enforces.
 *
 * `satisfies`-checked against the client for the reason `cohesionApi` is: this
 * reaches the app through `as unknown as PendiApi`, which type-checks nothing.
 */
const publicConfigApi = {
	getSupportConfig: async () => ({}),
	getBrandConfig: async () => ({}),
	getAssetConfig: async () => ({}),
	getMediaConfig: () => serverOnly('Attachment uploads')
} satisfies Pick<
	PendiApi,
	'getSupportConfig' | 'getBrandConfig' | 'getAssetConfig' | 'getMediaConfig'
>;

export async function makeLocalApi(fetchImpl: typeof globalThis.fetch): Promise<PendiApi> {
	const [{ createRepositories, ensureNsDb, defineCoreSchema, bytesToBase64 }, engine] =
		await Promise.all([import('@pendi/data'), import('@pendi/engine')]);
	// NOT @surrealdb/wasm: its indxdb engine is broken in 3.0.x (write
	// transactions throw) and is archived upstream. The @pendi/data schema and
	// repositories are unchanged; they talk to this transport instead.
	const { TauriSurreal } = await import('./tauri-surreal');
	const shim = new TauriSurreal();
	await shim.connect();
	const db = shim as unknown as Surreal;
	await ensureNsDb(db, 'pendi', 'pendi');
	await defineCoreSchema(db);
	const repos = createRepositories({ getDb: () => db });

	const core = makeLocalCore(repos, engine);
	const chat = makeLocalChat(repos, engine, core, fetchImpl);
	// Keyless providers over the host fetch; the keyed one uses the BYOK key.
	const media = makeLocalMedia(repos, engine, core, fetchImpl, byok);
	const exams = makeLocalExams(repos, engine, core);
	const projects = makeLocalProjects(repos, engine, core);
	// #180. All four entities are single-user, so they get full on-device parity.
	const cohesion = makeLocalCohesion(repos, core);
	// A WebView DOMParser transport, because rss-parser needs Node http — so
	// native tokenizes the XML itself.
	const reader = makeLocalReader(repos, fetchImpl);
	// The same prompts and parse the server uses, over the BYOK key. No key falls
	// to the deterministic floor, never a gate.
	const suggestAI = makeLocalSuggest(fetchImpl, byok, engine, () => repos.profiles.get(LOCAL_USER));
	const { todayStr, nowIso, planFor, requireProfile } = core;

	/**
	 * Lifted out of the returned object and `satisfies`-checked against the
	 * CLIENT's own signatures on purpose: `makeLocalApi` hands its implementation
	 * back through `as unknown as PendiApi`, which type-checks nothing, so a
	 * native method that drifts from the hosted one compiles and fails on a
	 * device. Change an argument or a return type on either side and the build
	 * breaks HERE.
	 */
	const cohesionApi = {
		getTimeSlices: (containerId?: string) => cohesion.getTimeSlices(containerId),
		createTimeSlice: (input: CreateTimeSliceRequest) => cohesion.createTimeSlice(input),
		updateTimeSlice: (id: string, patch: UpdateTimeSliceRequest) =>
			cohesion.updateTimeSlice(id, patch),
		deleteTimeSlice: (id: string) => cohesion.deleteTimeSlice(id),
		getProjectCadences: (projectId: string) => cohesion.getProjectCadences(projectId),
		addProjectCadence: (projectId: string, input: CreateProjectCadenceRequest) =>
			cohesion.addProjectCadence(projectId, input),
		updateProjectCadence: (
			projectId: string,
			cadenceId: string,
			patch: UpdateProjectCadenceRequest
		) => cohesion.updateProjectCadence(projectId, cadenceId, patch),
		deleteProjectCadence: (projectId: string, cadenceId: string) =>
			cohesion.deleteProjectCadence(projectId, cadenceId),
		getProgressEvents: (opts?: {
			subjectId?: string;
			from?: string;
			to?: string;
			limit?: number;
		}) => cohesion.getProgressEvents(opts ?? {}),
		/**
		 * DELEGATES, like `ProgressRecorderService`. A recording that only lands
		 * in `progress_event` moves nothing a person can see — every goal, quota,
		 * pace and project surface reads the OWNING record — so the owning service
		 * writes and its mirror produces the ledger row.
		 *
		 * `source` is deliberately not a parameter: this is the manual door, and
		 * provenance is stamped, never accepted (docs/GOALS.md).
		 */
		recordProgress: async (input: RecordProgressRequest) => {
			const startedAt = nowIso();
			if (input.subject.kind === 'pursuit') {
				const pursuit = await repos.pursuits.get(LOCAL_USER, input.subject.id);
				if (!pursuit) throw new Error('No such pursuit');
				// Refuse rather than convert: `minPerUnit` is optional, so a
				// conversion is not always possible, and a silent one lands 30
				// "minutes" as 30 episodes.
				if (input.unit !== pursuit.progress.unit)
					throw new Error(
						`That is counted in ${pursuit.progress.unit}, so send the amount in ${pursuit.progress.unit}.`
					);
				await core.logPursuitProgress(
					pursuit.id,
					{ delta: input.delta, ...(input.note ? { note: input.note } : {}) },
					'user'
				);
			} else if (input.subject.kind === 'project-step') {
				const step = await repos.projectSteps.get(LOCAL_USER, input.subject.id);
				if (!step) throw new Error('No such step');
				if (input.unit !== 'minutes')
					throw new Error('Project work is counted in minutes, so send the amount in minutes.');
				await projects.logProjectStep(
					step.projectId,
					step.id,
					{ deltaMin: input.delta, ...(input.note ? { note: input.note } : {}) },
					'user'
				);
			} else {
				// No owning log — nothing else stores these, so the ledger IS the
				// record rather than a duplicate of one.
				return cohesion.recordProgress(input);
			}
			const [latest] = await cohesion.getProgressEvents({
				subjectId: input.subject.id,
				limit: 1
			});
			if (latest && latest.at >= startedAt) return latest;
			// A zero delta, or a swallowed best-effort mirror. The caller was
			// promised a row, so write the missing one rather than return a stale
			// event.
			return cohesion.recordProgress(input);
		}
	} satisfies Pick<
		PendiApi,
		| 'getTimeSlices'
		| 'createTimeSlice'
		| 'updateTimeSlice'
		| 'deleteTimeSlice'
		| 'getProjectCadences'
		| 'addProjectCadence'
		| 'updateProjectCadence'
		| 'deleteProjectCadence'
		| 'getProgressEvents'
		| 'recordProgress'
	>;

	// The orchestration is the shared engine's `deriveTrackerSpec`, so the two
	// cannot drift; this file only binds the on-device repos into its data port.
	async function localBalanceHistory(from: string, to: string): Promise<BalanceDay[]> {
		const profile = await requireProfile();
		const span = Math.round(
			(Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000
		);
		if (Number.isNaN(span) || span < 0) return [];
		const days = Math.min(span, 120) + 1; // on-device cap (recompute is the heavy branch)
		const out: BalanceDay[] = [];
		const actuals = await repos.cycleLogs.byRange(LOCAL_USER, from, to).catch(() => []);
		const base = Date.parse(`${to}T00:00:00Z`);
		for (let i = 0; i < days; i++) {
			const date = new Date(base - i * 86400000).toISOString().slice(0, 10);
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
	// Social systems have no data on a single-user device, so those ports return
	// [] and the engine's dispatch buckets them to an empty series.
	const trackerPorts: TrackerDerivePorts = {
		planBalanceHistory: (from, to) => localBalanceHistory(from, to),
		messagesSent: async () => [],
		messagesReceived: async () => [],
		reactionsGiven: async () => [],
		storiesPosted: async () => [],
		readsBetween: (fromTs, toTs) => repos.itemReads.readBetween(LOCAL_USER, fromTs, toTs),
		libraryCreated: (fromTs, toTs, kind) =>
			repos.library.createdBetween(LOCAL_USER, fromTs, toTs, kind),
		pursuit: (ref) => repos.pursuits.get(LOCAL_USER, ref),
		project: (ref) => repos.projects.get(LOCAL_USER, ref),
		trackedMedia: () => repos.trackedMedia.listByUser(LOCAL_USER),
		counterSeries: (kind, refs, from, to) =>
			repos.activityCounters.seriesByRefs(LOCAL_USER, kind, refs, from, to),
		group: (groupId) => repos.trackerGroups.get(LOCAL_USER, groupId)
	};
	async function resolveLocalRefs(
		system: TrackerSystem
	): Promise<Array<{ id: string; label: string }>> {
		switch (system) {
			case 'pursuit':
				return (await repos.pursuits.listByUser(LOCAL_USER)).map((p) => ({
					id: p.id,
					label: p.title
				}));
			case 'project':
				return (await repos.projects.listByUser(LOCAL_USER)).map((p) => ({
					id: p.id,
					label: p.title
				}));
			case 'rhythm':
				return (await repos.rhythms.listByUser(LOCAL_USER)).map((r) => ({
					id: r.id,
					label: r.label
				}));
			case 'media':
				return (await repos.trackedMedia.listByUser(LOCAL_USER)).map((m) => ({
					id: m.id,
					label: m.title
				}));
			case 'commitment': {
				const p = await repos.profiles.get(LOCAL_USER);
				return (p?.commitments ?? []).map((c) => ({ id: c.id, label: c.label }));
			}
			case 'amenity': {
				const p = await repos.profiles.get(LOCAL_USER);
				return (p?.amenities ?? []).map((a) => ({ id: a.label, label: a.label }));
			}
			default:
				return [];
		}
	}

	// No server means no keyed geocoder, so the picker uses a keyless one through
	// the host fetch. Its results carry coords and timezone INLINE, which is why
	// `placeDetails` is never needed locally.
	interface OpenMeteoGeoResult {
		id?: number;
		name?: string;
		latitude?: number;
		longitude?: number;
		country?: string;
		admin1?: string;
		admin2?: string;
		timezone?: string;
	}
	const placesAutocomplete = async (
		query: string,
		opts: { session?: string; region?: string; language?: string } = {}
	) => {
		const q = query.trim();
		const empty = { candidates: [], provider: 'open-meteo' as const };
		if (q.length < 3) return empty;
		try {
			const url =
				`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}` +
				`&count=10&language=${opts.language ?? 'en'}&format=json`;
			const res = await fetchImpl(url);
			if (!res.ok) return empty;
			const data = (await res.json()) as { results?: OpenMeteoGeoResult[] };
			const candidates = (data.results ?? [])
				.filter((r) => r.latitude != null && r.longitude != null && r.name)
				.map((r) => ({
					id: String(r.id ?? `${r.latitude},${r.longitude}`),
					label: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
					secondary: r.admin2 || undefined,
					lat: r.latitude,
					lon: r.longitude,
					timezone: r.timezone
				}));
			return { candidates, provider: 'open-meteo' as const };
		} catch {
			return empty;
		}
	};

	// The genuinely server-bound surface: methods that throw
	// `ServerRequiredError`, alongside the few with a calm local answer instead.
	// Implemented methods override below.
	//
	// **This block is NOT the completeness guarantee** — nothing checks it. What
	// every `PendiApi` member is answered by, and which deliberately have no
	// answer, is settled by the compiler at the bottom of this function.
	const base = {
		ping: async () => true,
		placesAutocomplete,
		// The candidates already carry coords, so there is no round-trip to make.
		placeDetails: async () => null,
		// On-device planning fetches no forecast at all, so a place added to the
		// tile has nowhere to read from. `null` rather than a `serverOnly` throw:
		// callers read null as "no reading", which is the truth, and an added place
		// must not be able to make a widget render an error.
		weatherAt: async () => null,
		// Single-device: the health bridge reads directly, so there is nothing to
		// mirror to and nothing to fetch.
		saveHealthSnapshot: async () => {},
		getHealthSnapshot: async () => null,
		deleteHealthSnapshot: async () => {},
		getFriends: async () => [],
		getMeetups: async () => [],
		// Publishing a feed and polling a subscription URL both need an origin.
		// **File import does NOT** — a picked `.ics` is parsed on-device with the
		// shared `parseIcs`, so do not wrap `importCalendarFile` in `serverOnly`.
		getCalendarFeed: () => serverOnly('Calendar feeds'),
		rotateCalendarFeed: () => serverOnly('Calendar feeds'),
		calendarFeedUrl: () => serverOnly('Calendar feeds'),
		calendarPublicFeedUrl: () => serverOnly('Calendar feeds'),
		enableCalendarPublicFeed: () => serverOnly('Calendar feeds'),
		disableCalendarPublicFeed: () => serverOnly('Calendar feeds'),
		rotateCalendarPublicFeed: () => serverOnly('Calendar feeds'),
		syncCalendarSource: () => serverOnly('Calendar subscription URLs'),
		// NOT serverOnly: the offline path generates its own days, so it finds its
		// own clashes and must be able to settle them.
		getPlanConflictDecisions: () => repos.planConflictDecisions.byUser(LOCAL_USER),
		savePlanConflictDecision: async (input: SavePlanConflictDecisionRequest) => {
			const row = {
				key: input.key,
				resolution: input.resolution,
				createdAt: nowIso()
			};
			await repos.planConflictDecisions.upsert(LOCAL_USER, row);
			return row;
		},
		removePlanConflictDecision: (key: string) =>
			repos.planConflictDecisions.remove(LOCAL_USER, key),
		getCalendarSources: () => repos.calendarSources.listByUser(LOCAL_USER),
		getExternalEvents: (from: string, to?: string) =>
			repos.externalEvents.byUserAndDateRange(LOCAL_USER, from, to ?? from),
		createCalendarSource: async (input: CreateCalendarSourceRequest) =>
			repos.calendarSources.createFor(LOCAL_USER, {
				kind: input.kind,
				name: input.name,
				enabled: input.enabled ?? true,
				...(input.url ? { url: input.url } : {}),
				...(input.timeZone ? { timeZone: input.timeZone } : {}),
				createdAt: nowIso()
			}),
		updateCalendarSource: async (id: string, input: UpdateCalendarSourceRequest) => {
			const updated = await repos.calendarSources.patch(LOCAL_USER, id, input);
			if (!updated) throw new Error('Calendar not found');
			return updated;
		},
		deleteCalendarSource: async (id: string) => {
			// Events FIRST: a source row that vanishes before its occurrences strands
			// them as un-deletable anchors on every future day.
			await repos.externalEvents.deleteBySource(LOCAL_USER, id);
			await repos.calendarSources.remove(LOCAL_USER, id);
		},
		importCalendarFile: async (input: ImportCalendarFileRequest) => {
			// The same parser, repositories and horizon the server uses — which is
			// why `parseIcs` lives in @pendi/engine rather than in the API.
			const source = input.sourceId
				? await repos.calendarSources.get(LOCAL_USER, input.sourceId)
				: await repos.calendarSources.createFor(LOCAL_USER, {
						kind: 'ics_file',
						name: input.name?.trim() || 'Imported calendar',
						enabled: true,
						...(input.timeZone ? { timeZone: input.timeZone } : {}),
						createdAt: nowIso()
					});
			if (!source) throw new Error('Calendar not found');
			const profile = await repos.profiles.get(LOCAL_USER);
			const today = todayStr();
			try {
				// The device's own zone, or one the source carries — either beats the
				// profile city, which is often un-geocoded.
				const timeZone = input.timeZone ?? source.timeZone ?? profile?.location?.timezone;
				const events = engine.parseIcs(input.ics, {
					sourceId: source.id,
					// An unbounded rule is infinite, so expansion is always bounded.
					from: engine.addDays(today, -LOCAL_IMPORT_PAST_DAYS),
					to: engine.addDays(today, LOCAL_IMPORT_FUTURE_DAYS),
					...(timeZone ? { timeZone } : {})
				});
				// REPLACES that source's occurrences — the picked file is the whole
				// truth for it, so an event deleted upstream disappears here.
				await repos.externalEvents.deleteBySource(LOCAL_USER, source.id);
				await repos.externalEvents.upsertMany(LOCAL_USER, events);
				const stamped = await repos.calendarSources.stampSync(LOCAL_USER, source.id, {
					lastSyncedAt: nowIso(),
					lastSyncStatus: 'ok',
					lastSyncError: '',
					eventCount: events.length
				});
				return {
					source: stamped ?? source,
					eventCount: events.length,
					status: 'ok' as const
				};
			} catch (e) {
				// A malformed file is the calendar app being odd, not the person
				// failing — so the message goes back for the editor to say calmly.
				const message = e instanceof Error ? e.message : 'That file could not be read.';
				const stamped = await repos.calendarSources
					.stampSync(LOCAL_USER, source.id, {
						lastSyncedAt: nowIso(),
						lastSyncStatus: 'error',
						lastSyncError: message
					})
					.catch(() => null);
				return {
					source: stamped ?? source,
					eventCount: 0,
					status: 'error' as const,
					error: message
				};
			}
		},
		// The same conflict-note heuristic the server floors to without a key.
		assessPlan: async (date: string, _change: string) => {
			const profile = await requireProfile();
			const plan = await planFor(profile, date);
			return {
				recommend: plan.conflictNotes.length > 0,
				reason: plan.conflictNotes[0] ?? '',
				aiAvailable: false
			};
		},
		sendFriendRequest: () => serverOnly('Circle'),
		acceptFriend: () => serverOnly('Circle'),
		removeFriend: () => serverOnly('Circle'),
		setFriendSharing: () => serverOnly('Circle'),
		getMutualAvailability: () => serverOnly('Circle'),
		getAvailabilityMarks: async () => [],
		getAvailabilityFree: async () => [],
		saveAvailabilityMark: () => serverOnly('Circle'),
		deleteAvailabilityMark: () => serverOnly('Circle'),
		deleteAvailabilityMarkById: () => serverOnly('Circle'),
		proposeMeetup: () => serverOnly('Circle'),
		respondMeetup: () => serverOnly('Circle'),
		// Empty lists rather than throws, so the tab renders calm empty states.
		getCircles: async () => [],
		getInvites: async () => [],
		getAvailabilityWindows: async () => [],
		getFreeGaps: async () => [],
		getAvailabilityGrants: async () => [],
		addAvailabilityWindow: () => serverOnly('Circles'),
		addAvailabilityGrant: () => serverOnly('Circles'),
		removeAvailabilityGrant: () => serverOnly('Circles'),
		getCircle: () => serverOnly('Circles'),
		createCircle: () => serverOnly('Circles'),
		deleteCircle: () => serverOnly('Circles'),
		uploadCircleIcon: () => serverOnly('Circles'),
		deleteCircleIcon: () => serverOnly('Circles'),
		leaveCircle: () => serverOnly('Circles'),
		inviteToCircle: () => serverOnly('Circles'),
		removeCircleMember: () => serverOnly('Circles'),
		setCircleSharing: () => serverOnly('Circles'),
		getCircleAvailability: () => serverOnly('Circles'),
		inviteFriends: () => serverOnly('Circles'),
		respondInvite: () => serverOnly('Circles'),
		acceptInviteToken: () => serverOnly('Circles'),
		getHangouts: () => serverOnly('Circles'),
		createHangout: () => serverOnly('Circles'),
		respondHangout: () => serverOnly('Circles'),
		deleteHangout: () => serverOnly('Circles'),
		setAvailabilityWindows: () => serverOnly('Circles'),
		// Two ACCOUNTS agree to a comparison, and a single-device profile has
		// nobody to agree with. The trackers themselves lose nothing — only
		// watching one WITH someone is server-bound.
		listTrackerComparisons: () => serverOnly('Tracker comparisons'),
		getTrackerComparison: () => serverOnly('Tracker comparisons'),
		createTrackerComparison: () => serverOnly('Tracker comparisons'),
		updateTrackerComparison: () => serverOnly('Tracker comparisons'),
		deleteTrackerComparison: () => serverOnly('Tracker comparisons'),
		acceptTrackerComparison: () => serverOnly('Tracker comparisons'),
		declineTrackerComparison: () => serverOnly('Tracker comparisons'),
		leaveTrackerComparison: () => serverOnly('Tracker comparisons'),
		bindTrackerComparisonTracker: () => serverOnly('Tracker comparisons'),
		inviteToTrackerComparison: () => serverOnly('Tracker comparisons'),
		getTrackerComparisonSeries: () => serverOnly('Tracker comparisons'),
		// The same story over the playlist, which is itself entirely local.
		// `findMediaCompanions` belongs here for a second reason: its answer is
		// drawn from the viewer's FRIENDS, so an empty list would be a dressed-up
		// non-answer rather than a true one.
		listMediaComparisons: () => serverOnly('Watching together'),
		getMediaComparison: () => serverOnly('Watching together'),
		createMediaComparison: () => serverOnly('Watching together'),
		updateMediaComparison: () => serverOnly('Watching together'),
		deleteMediaComparison: () => serverOnly('Watching together'),
		acceptMediaComparison: () => serverOnly('Watching together'),
		declineMediaComparison: () => serverOnly('Watching together'),
		leaveMediaComparison: () => serverOnly('Watching together'),
		bindMediaComparisonMedia: () => serverOnly('Watching together'),
		inviteToMediaComparison: () => serverOnly('Watching together'),
		getMediaComparisonProgress: () => serverOnly('Watching together'),
		findMediaCompanions: () => serverOnly('Watching together'),
		// Standalone shows only the on-device AI conversation, so the list is
		// empty and human threads are server-bound.
		getConversations: async () => [],
		getMessages: () => serverOnly('Messages'),
		sendDirectMessage: () => serverOnly('Messages'),
		sendCircleMessage: () => serverOnly('Messages'),
		markConversationRead: async () => {},
		getMessage: () => serverOnly('Messages'),
		editMessage: () => serverOnly('Messages'),
		deleteMessage: () => serverOnly('Messages'),
		clearMessageEmbeds: () => serverOnly('Messages'),
		presignMessageAttachment: () => serverOnly('Messages'),
		addReaction: () => serverOnly('Reactions'),
		removeReaction: () => serverOnly('Reactions'),
		getClipFeed: () => serverOnly('GIF picker'),
		getClipCategories: () => serverOnly('GIF picker'),
		trackClip: async () => {},
		removeClipRecent: () => serverOnly('GIF picker'),
		presignLibraryUpload: () => serverOnly('Emoji library'),
		createLibraryItem: () => serverOnly('Emoji library'),
		listLibraryItems: () => serverOnly('Emoji library'),
		getLibraryItem: () => serverOnly('Emoji library'),
		getEmojiCatalog: async () => [],
		saveClipToLibrary: () => serverOnly('Emoji library'),
		saveEmojiToLibrary: () => serverOnly('Emoji library'),
		deleteLibraryItem: () => serverOnly('Emoji library'),
		subscribeUpdates: () => serverOnly('Live updates'),
		// A card's URL is the point, and a standalone profile has no origin for one
		// to name. A stub rather than a `KnownUnimplemented` entry deliberately:
		// that list costs a `TypeError` no `instanceof ServerRequiredError` branch
		// catches, and is only safe when nothing reachable calls the member — which
		// the card surfaces still being built in shared `app-core` would break.
		mintCardImage: () => serverOnly('Card images'),
		// Empty rather than a throw, so the rings simply do not render.
		getStoryFeed: async () => [],
		getMyStory: async () => ({ slides: [] }),
		getAuthorStory: async () => [],
		markStorySeen: async () => {},
		deleteStory: () => serverOnly('Stories'),
		presignStory: () => serverOnly('Stories'),
		finalizeStory: () => serverOnly('Stories'),
		registerDevice: async () => {},
		unregisterDevice: async () => {},
		getNotificationPrefs: async () => ({
			messages: true,
			friendRequests: true,
			circleInvites: true,
			stories: true
		}),
		setNotificationPrefs: async (prefs: {
			messages: boolean;
			friendRequests: boolean;
			circleInvites: boolean;
			stories: boolean;
		}) => prefs,
		// Inert, but answered honestly so a settings surface can still read it.
		getQuietHours: async () => ({ enabled: false, from: '22:00', to: '07:00', zone: null }),
		setQuietHours: async (quietHours: { enabled: boolean; from: string; to: string }) => ({
			...quietHours,
			zone: null
		}),
		getVapidKey: async () => null,
		getNotificationInbox: async () => [],
		markNotificationRead: async () => {},

		// On-device is EXEMPT from the paywall by construction: there is no server
		// and nothing to gate, so this answers fully-entitled and the shared
		// subscription store never renders a paywall here.
		getEntitlement: async () => ({
			aiEntitled: true,
			tier: 'comp' as const,
			managementPlatform: 'none' as const,
			manageOn: 'none' as const
		}),
		getPublicBillingConfig: async () => ({
			trialDays: 7,
			price: { amount: 0, currency: 'USD', interval: 'month' as const },
			enabled: false
		}),
		redeemCode: () => serverOnly('Billing'),
		validateIap: () => serverOnly('Billing'),
		sendManagementLink: async () => ({ sent: false })
	};

	const impl = {
		...base,

		// Empty is the answer, not a failure. Structurally checked where defined.
		...publicConfigApi,

		...chat,

		...media,

		// AFTER media, so it overrides the base floor stubs.
		...suggestAI,

		...exams,

		...projects,
		// A calm empty read hides the group section; mutations are server-bound.
		getProjectHandoffs: async () => [],
		// **The arrows are load-bearing.** `serverOnly` THROWS, so
		// `acceptProjectHandoff: serverOnly('…')` calls it while this literal is
		// still being built and takes on-device mode down at boot. A stub has to be
		// a FUNCTION that throws when called, never a throw.
		acceptProjectHandoff: () => serverOnly('Project hand-offs'),
		declineProjectHandoff: () => serverOnly('Project hand-offs'),
		getProjectInvites: async () => [],
		acceptProjectInvite: () => serverOnly('Project invites'),
		declineProjectInvite: () => serverOnly('Project invites'),
		getProjectMembers: async () => ({ members: [], allocation: undefined }),
		addProjectMembers: () => serverOnly('Group projects'),
		updateProjectMember: () => serverOnly('Group projects'),
		removeProjectMember: () => serverOnly('Group projects'),
		assignProjectStep: () => serverOnly('Group projects'),

		// #180. Structurally checked above, because this whole object is returned
		// through `as unknown as PendiApi` and nothing else checks the twin.
		...cohesionApi,

		...reader,

		getProfile: () => repos.profiles.get(LOCAL_USER),
		// Hand back what `save` PERSISTED, not the raw input: its dob-derived age
		// is what schedule builds must use. A fresh base `ScheduleVersion` follows
		// every save, as it does on the hosted route, so Life edits reach the
		// standing timeline without a manual "recreate schedule".
		saveProfile: async (profile: OnboardingProfile) => {
			const saved = (await repos.profiles.save(LOCAL_USER, profile)) ?? profile;
			await core.updateSchedule({
				blocks: engine.buildBaseSchedule(saved),
				validFrom: core.todayStr(),
				priority: 0,
				source: 'profile'
			});
			return saved;
		},

		uploadAvatar: async (file: Blob) => {
			const bytes = new Uint8Array(await file.arrayBuffer());
			await repos.avatars.putInline(LOCAL_USER, bytes, file.type || 'image/png');
		},
		getAvatarUrl: async (userId?: string) => {
			if (userId) return null;
			const a = await repos.avatars.get(LOCAL_USER);
			if (!a) return null;
			if (a.kind === 'url') return a.url;
			if (a.kind === 'bytes') return `data:${a.mime};base64,${bytesToBase64(a.bytes)}`;
			return null;
		},
		deleteAvatar: async () => {
			await repos.avatars.remove(LOCAL_USER);
		},

		// The two library kinds that persist locally are the two whose bytes are
		// already in hand. They are stored INLINE and served back as `data:` urls;
		// the rest still need a connection.
		saveTree: async (input: SaveTreeInput): Promise<LibraryItem> => {
			const id = crypto.randomUUID();
			const row: Omit<LibraryItemRow, 'id'> = {
				user: LOCAL_USER,
				scope: 'user',
				kind: 'tree',
				keywords: input.keywords ?? [],
				source: 'upload',
				treeSpec: input.spec as unknown as Record<string, unknown>,
				blobData: bytesToBase64(new Uint8Array(input.blob)),
				previewData: bytesToBase64(new Uint8Array(input.thumbnail)),
				mimeType: LIBRARY_TREE_BLOB_MIME,
				size: input.blob.byteLength,
				createdAt: nowIso()
			};
			await repos.library.createItem(id, row);
			return rowToItem({ id, ...row });
		},
		// AS-IS, no transcode, and inline where the hosted client would presign.
		saveMedia: async (input: SaveMediaInput): Promise<LibraryItem> => {
			const id = crypto.randomUUID();
			const row: Omit<LibraryItemRow, 'id'> = {
				user: LOCAL_USER,
				scope: 'user',
				kind: 'media',
				keywords: input.keywords ?? [],
				source: 'upload',
				blobData: bytesToBase64(new Uint8Array(input.bytes)),
				mimeType: input.mimeType,
				size: input.bytes.byteLength,
				...(input.width != null ? { width: input.width } : {}),
				...(input.height != null ? { height: input.height } : {}),
				...(input.durationMs != null ? { durationMs: input.durationMs } : {}),
				createdAt: nowIso()
			};
			await repos.library.createItem(id, row);
			return rowToItem({ id, ...row });
		},
		getLibraryItem: async (id: string): Promise<LibraryItem | null> => {
			const row = await repos.library.byId(id);
			return row && (row.kind === 'tree' || row.kind === 'media') ? rowToItem(row) : null;
		},
		listLibraryItems: async (kinds?: LibraryItemKind[]): Promise<LibraryItem[]> => {
			// An unfiltered or mixed request keeps teaching that it needs a
			// connection; only these two are answerable locally.
			const LOCAL_KINDS: LibraryItemKind[] = ['tree', 'media'];
			if (kinds?.length && kinds.every((k) => LOCAL_KINDS.includes(k))) {
				const rows = await repos.library.listByKinds(LOCAL_USER, kinds);
				return rows.map(rowToItem);
			}
			return serverOnly('Emoji library');
		},
		updateTreeState: async (id: string, state: Record<string, unknown>): Promise<LibraryItem> => {
			const row = await repos.library.patch(id, LOCAL_USER, { state }).catch(() => null);
			if (!row || row.kind !== 'tree') throw new Error('Tree not found');
			return rowToItem(row);
		},
		deleteLibraryItem: async (id: string): Promise<void> => {
			await repos.library.removeById(id);
		},

		generateDayPlan: async (
			profile: OnboardingProfile,
			date: string,
			opts?: { refresh?: boolean; refine?: boolean; health?: HealthSnapshot; nowMin?: number }
		) => planFor(profile, date, opts?.health, opts?.nowMin),

		getSchedule: (date?: string) => core.getSchedule(date),

		updateSchedule: (input: ScheduleUpdateRequest) => core.updateSchedule(input),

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
			await core.saveOverride(input);
		},

		deleteOverride: (date: string, uid: string) => core.removeOverride(date, uid),

		getTodos: () => repos.todos.listByUser(LOCAL_USER),
		createTodo: async (input: Record<string, unknown>) => {
			// When a reminder time is set, the linked reminder is created too, so the
			// full if-then sentence gets spoken (docs/ATTENTION_STYLE.md).
			const { emailReminder, subtasks, ...fields } = input as {
				emailReminder?: boolean;
				title: string;
				deadline?: string;
				remindAt?: string;
				priority?: number;
				notBefore?: string;
				ifThen?: string;
				subtasks?: { id?: string; title: string; done: boolean }[];
			} & Record<string, unknown>;
			const todo = await repos.todos.createFor(LOCAL_USER, {
				...fields,
				// The entity requires an id on read.
				subtasks: subtasks?.map((s) => ({ ...s, id: s.id ?? crypto.randomUUID() })),
				status: 'open',
				createdAt: nowIso()
			} as never);
			if (fields.remindAt) {
				await repos.reminders.createFor(LOCAL_USER, {
					message:
						fields.ifThen ??
						(fields.deadline ? `${fields.title}, due ${fields.deadline}.` : fields.title),
					dueAt: fields.remindAt,
					email: emailReminder === true,
					status: 'pending',
					priority: fields.priority,
					notBefore: fields.notBefore,
					entityRef: { kind: 'todo', id: todo.id },
					createdAt: nowIso()
				} as never);
			}
			return todo;
		},
		updateTodo: async (id: string, patch: Record<string, unknown>) => {
			const p = patch as {
				subtasks?: { id?: string; title: string; done: boolean }[];
				emailReminder?: boolean;
			} & Record<string, unknown>;
			const { emailReminder, ...fields } = p;
			const normalized = fields.subtasks
				? {
						...fields,
						subtasks: fields.subtasks.map((s) => ({ ...s, id: s.id ?? crypto.randomUUID() }))
					}
				: fields;
			// The linked reminder's lifecycle lives in `TodoRepository`, so it holds
			// for this path, the hosted API and the chat tools alike.
			const updated = await repos.todos.patch(LOCAL_USER, id, normalized as never, {
				emailReminder
			});
			if (!updated) throw new Error('Todo not found');
			return updated;
		},
		// Drops the linked reminder too — the repository owns that lifecycle.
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

		// The point of the server-held timer is that every device sees the SAME
		// session, which one device cannot stand in for. Standalone keeps its own
		// local timer and still records finished runs, so what is unavailable here
		// is the sharing rather than the capability.
		getLiveFocus: () => serverOnly('A shared live timer'),
		startFocus: () => serverOnly('A shared live timer'),
		pauseFocus: () => serverOnly('A shared live timer'),
		resumeFocus: () => serverOnly('A shared live timer'),
		updateLiveFocus: () => serverOnly('A shared live timer'),
		stopFocus: () => serverOnly('A shared live timer'),

		// They exist so something OUTSIDE this device can act for you.
		getIntegrationLinkRequest: () => serverOnly('Chat integrations'),
		listIntegrations: () => serverOnly('Chat integrations'),
		approveIntegrationLink: () => serverOnly('Chat integrations'),
		deleteIntegrationLink: () => serverOnly('Chat integrations'),
		lookupIntegrationUser: () => serverOnly('Chat integrations'),

		logCycleActuals: (input: LogCycleActualsRequest) =>
			repos.cycleLogs.upsertFor(LOCAL_USER, input),

		getJournal: (date: string) => repos.journals.getForDate(LOCAL_USER, date),
		getJournalRange: (from: string, to: string) => repos.journals.byRange(LOCAL_USER, from, to),
		saveJournal: (input: SaveJournalRequest) =>
			repos.journals.upsertFor(LOCAL_USER, {
				date: input.date,
				content: input.content,
				preview: journalPreview(input.content),
				updatedAt: nowIso()
			}),
		updateJournal: (date: string, patch: UpdateJournalRequest) =>
			repos.journals.upsertFor(LOCAL_USER, {
				date,
				content: patch.content,
				preview: journalPreview(patch.content),
				updatedAt: nowIso()
			}),
		deleteJournal: (date: string) => repos.journals.deleteForDate(LOCAL_USER, date),

		listTrackers: async () => (await repos.trackers.listByUser(LOCAL_USER)).map(trackerWithSignal),
		getTracker: async (id: string) => {
			const t = await repos.trackers.get(LOCAL_USER, id);
			return t ? trackerWithSignal(t) : null;
		},
		createTracker: (input: CreateTrackerRequest) =>
			repos.trackers.createFor(LOCAL_USER, {
				name: input.name,
				unit: input.unit,
				emoji: input.emoji,
				color: input.color,
				source: input.source ?? 'manual',
				signal: input.signal,
				activityMetric: input.activityMetric,
				target: input.target,
				createdAt: nowIso(),
				updatedAt: nowIso(),
				data: { counts: {} }
			}),
		updateTracker: async (id: string, patch: UpdateTrackerRequest) => {
			const { data, signal, ...meta } = patch;
			const now = nowIso();
			let current = await repos.trackers.get(LOCAL_USER, id);
			if (!current) throw new Error('Tracker not found');
			if (Object.keys(meta).length)
				current =
					(await repos.trackers.patch(LOCAL_USER, id, { ...meta, updatedAt: now })) ?? current;
			if (signal !== undefined)
				current = (await repos.trackers.setSignal(LOCAL_USER, id, signal, now)) ?? current;
			if (data) current = (await repos.trackers.setData(LOCAL_USER, id, data, now)) ?? current;
			return trackerWithSignal(current);
		},
		deleteTracker: (id: string) => repos.trackers.remove(LOCAL_USER, id),
		// The server makes this one transaction because several clients can log the
		// same second; on ONE device there is a single writer, so read-then-write is
		// the same thing. The rules are the shared ones: signed delta, floor at 0, a
		// 0 removes the day, manual trackers only.
		logTracker: async (id: string, input: LogTrackerRequest) => {
			const current = await repos.trackers.get(LOCAL_USER, id);
			if (!current) throw new Error('Tracker not found');
			if (current.source !== 'manual') throw new Error('Only manual trackers can be logged');
			const date = input.date ?? localDayISO();
			const counts = { ...current.data.counts };
			const next = Math.max(0, (counts[date] ?? 0) + input.delta);
			if (next > 0) counts[date] = next;
			else delete counts[date];
			await repos.trackers.setData(LOCAL_USER, id, { counts, notes: current.data.notes }, nowIso());
			return { date, value: next };
		},
		ingestTracker: async (id: string, input: IngestTrackerRequest) => {
			const current = await repos.trackers.get(LOCAL_USER, id);
			if (!current) throw new Error('Tracker not found');
			const counts = input.mode === 'replace' ? {} : { ...current.data.counts };
			for (const { date, value } of input.entries) {
				if (value === 0) delete counts[date];
				else counts[date] = value;
			}
			const updated = await repos.trackers.setData(
				LOCAL_USER,
				id,
				{ counts, notes: current.data.notes },
				nowIso()
			);
			if (!updated) throw new Error('Tracker not found');
			return trackerWithSignal(updated);
		},
		getTrackerSeries: async (id: string, from: string, to: string, tz: number) => {
			const t = await repos.trackers.get(LOCAL_USER, id);
			if (!t || t.source !== 'derived') return {};
			const withSig = trackerWithSignal(t);
			if (!withSig.signal) return {};
			return engine.deriveTrackerSpec(trackerPorts, withSig.signal, from, to, tz);
		},
		getSignalSeries: async (input: {
			system: TrackerSystem;
			metric: string;
			ref?: string;
			from: string;
			to: string;
			tz: number;
		}) =>
			engine.deriveTrackerSpec(
				trackerPorts,
				{
					system: input.system,
					metric: input.metric,
					sources: input.ref
						? [{ system: input.system, metric: input.metric, ref: input.ref }]
						: undefined,
					aggregate: 'sum'
				},
				input.from,
				input.to,
				input.tz
			),
		listTrackerSignals: async () => TRACKER_SIGNALS.filter((s) => s.scope === 'both'),
		listSignalRefs: async (system: TrackerSystem) => resolveLocalRefs(system),
		markActivity: async (input: MarkActivityRequest) => {
			const day = input.day ?? todayStr();
			await repos.activityCounters.record(
				LOCAL_USER,
				input.system,
				input.ref,
				day,
				input.delta ?? 1
			);
		},
		listTrackerGroups: () => repos.trackerGroups.listByUser(LOCAL_USER),
		createTrackerGroup: (input: CreateTrackerGroupRequest) =>
			repos.trackerGroups.createFor(LOCAL_USER, {
				name: input.name,
				emoji: input.emoji,
				color: input.color,
				refKind: input.refKind,
				members: input.members ?? [],
				createdAt: nowIso(),
				updatedAt: nowIso()
			}),
		updateTrackerGroup: async (id: string, patch: UpdateTrackerGroupRequest) => {
			const updated = await repos.trackerGroups.patch(LOCAL_USER, id, {
				...patch,
				updatedAt: nowIso()
			});
			if (!updated) throw new Error('Group not found');
			return updated;
		},
		deleteTrackerGroup: (id: string) => repos.trackerGroups.remove(LOCAL_USER, id),
		getPursuits: async () =>
			engine.sortPursuits(
				await Promise.all(
					(await repos.pursuits.listByUser(LOCAL_USER)).map((p) => core.withCover(p))
				)
			),
		reorderPursuits: async ({ ids }: ReorderPursuitsRequest) => {
			const owned = new Set((await repos.pursuits.listByUser(LOCAL_USER)).map((p) => p.id));
			await Promise.all(
				ids
					.filter((id) => owned.has(id))
					.map((id, i) => repos.pursuits.patch(LOCAL_USER, id, { sortOrder: i }))
			);
			return engine.sortPursuits(
				await Promise.all(
					(await repos.pursuits.listByUser(LOCAL_USER)).map((p) => core.withCover(p))
				)
			);
		},
		createPursuit: (input: CreatePursuitRequest) => core.createPursuit(input),
		updatePursuit: (id: string, patch: UpdatePursuitRequest) => core.updatePursuit(id, patch),
		deletePursuit: async (id: string) => {
			await repos.pursuits.remove(LOCAL_USER, id);
			// A pursuit is a ledger SUBJECT and a slice CONTAINER, so deleting it
			// takes both (#180). Best-effort: it is already gone, and failing here
			// would say otherwise.
			await cohesion.removeLedgerForSubject(id).catch(() => undefined);
			await cohesion.removeSlicesForContainer(id).catch(() => undefined);
			await cohesion.removeSlicesForTarget(id).catch(() => undefined);
		},
		logPursuitProgress: (id: string, input: LogPursuitProgressRequest) =>
			core.logPursuitProgress(id, input),
		// The same engine code the server floors to without a key.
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
		planFinishPush: (id: string, input: FinishPushRequest) => core.planFinishPush(id, input),
		cancelFinishPush: (id: string) => core.cancelFinishPush(id),

		getRhythms: () => repos.rhythms.listByUser(LOCAL_USER),
		createRhythm: (input: CreateRhythmRequest) =>
			repos.rhythms.createFor(LOCAL_USER, { ...input, createdAt: nowIso() }),
		updateRhythm: async (id: string, patch: UpdateRhythmRequest) => {
			const updated = await repos.rhythms.patch(LOCAL_USER, id, {
				...patch,
				updatedAt: nowIso()
			});
			if (!updated) throw new Error('No such rhythm');
			return updated;
		},
		// Repeatable — always +1 to the day's count, unlike `updateRhythm`.
		// Defaults to the LOCAL day; the caller normally passes an explicit one.
		tickRhythm: async (id: string, day?: string) => {
			const d = new Date();
			const p = (n: number) => (n < 10 ? `0${n}` : `${n}`);
			const localDay = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
			const updated = await repos.rhythms.tick(LOCAL_USER, id, day ?? localDay);
			if (!updated) throw new Error('No such rhythm');
			return updated;
		},
		deleteRhythm: (id: string) => repos.rhythms.remove(LOCAL_USER, id),
		// The same engine ranking the server runs, with no key to polish the copy.
		getRhythmSuggestions: async (date?: string) => {
			const day = date ?? todayStr();
			const [rhythms, profile] = await Promise.all([
				repos.rhythms.listByUser(LOCAL_USER),
				repos.profiles.get(LOCAL_USER)
			]);
			const ranked = engine.rankRhythms(rhythms, day, {});
			const seeded = profile ? engine.seedRhythmSuggestions(profile, rhythms) : [];
			return { aiAvailable: false, suggestions: [...ranked, ...seeded].slice(0, 12) };
		},
		saveQuotas: async (quotas: ProfileQuotas) => {
			const profile = await requireProfile();
			const next = { ...profile, quotas };
			await repos.profiles.save(LOCAL_USER, next);
			return next;
		},
		// The deterministic state line — no LLM reaches this on-device yet.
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

	/**
	 * Completeness, checked by the compiler instead of asserted in a comment.
	 *
	 * `impl` leaves through `as unknown as PendiApi` below, and that cast checks
	 * nothing: a client method with no on-device twin compiles perfectly and
	 * fails on a phone as `TypeError: … is not a function`. That is not
	 * hypothetical — `getAssetConfig` was absent for the whole life of the asset
	 * cache epoch while three call sites carried a comment explaining why it
	 * threw ServerRequiredError, a mechanism that never existed.
	 *
	 * So the holes are named, and the naming is exact in both directions: add a
	 * method to PendiClient without a twin here and `_noUnlistedGap` stops
	 * compiling; implement (or delete) one that is listed and `_noStaleEntry`
	 * does.
	 *
	 * The list is a tripwire, not a licence. An entry earns its place by one of
	 * exactly two sentences, and it has to be written down beside it: either the
	 * surface that would call it does not exist on a single-device profile, or it
	 * is an accelerator whose absence is caught and leaves the person the same
	 * capability by hand. Most entries below are the first kind; `suggestExam` is
	 * the second, and says so. Anything that would cost a capability is neither —
	 * that is a missing implementation, and it belongs in the adapter, not here.
	 */
	type KnownUnimplemented =
		// Client-only accessors, not methods. The api Proxy hands non-function
		// properties straight through, so these read as `undefined` on device —
		// harmless, because every caller asks `runtime` which server and which
		// mode it is on, never the api object.
		| 'baseURL'
		| 'connectivityMode'
		// Board sync is per-ACCOUNT and wired only inside `if (auth.user)`. An
		// on-device profile has no session, so its dashboards stay in local
		// storage by design and this pair is never reached.
		| 'getDashboards'
		| 'saveDashboards'
		// Moderation acts on other people's accounts, and the whole social
		// surface it hangs off (friends, circles, messages) is server-bound
		// above — there is nobody to block or report on a single-device profile.
		| 'getBlocks'
		| 'blockUser'
		| 'unblockUser'
		| 'reportContent'
		// Reconciles the outcome of a hosted web checkout, and only the web shell
		// has the /onboarding/return route that reports one — a native build
		// never opens that checkout, so there is no outcome to reconcile. The
		// rest of billing is not missing but EXEMPT (see the block above):
		// `getEntitlement` comps the profile, `getPublicBillingConfig` reports
		// the paywall off, `sendManagementLink` no-ops, and only `redeemCode` /
		// `validateIap` are serverOnly.
		| 'reportCheckoutOutcome'
		// The one entry of the SECOND kind — reachable, and deliberately so. The
		// paywall is exempt on device (nothing hosted to bill), so
		// `subscription.aiEntitled` reads true, the exam dialog renders its
		// Autofill button, and a press arrives here and throws. It costs no
		// capability: this is the accelerator beside the exam form, while
		// create/update/confirm/remove all run on device through `exams`, so the
		// dialog's catch hands back the form that was always the real door.
		// Worth wiring to the BYOK key (it is the same @pendi/agent prompt the
		// other suggesters use); until then it degrades warmly rather than
		// taking anything away.
		| 'suggestExam';
	type UnlistedGap = Exclude<Exclude<keyof PendiApi, keyof typeof impl>, KnownUnimplemented>;
	type StaleEntry = Exclude<KnownUnimplemented, Exclude<keyof PendiApi, keyof typeof impl>>;
	/**
	 * The third failure this file has actually shipped, and the one the two checks
	 * above cannot see: a stub written `foo: serverOnly('…')` instead of
	 * `foo: () => serverOnly('…')`. `serverOnly` returns `never` because it throws,
	 * so the missing arrow calls it while this literal is being CONSTRUCTED and
	 * `makeLocalApi` rejects — on-device mode never boots at all. To `keyof` the
	 * property is present, so `UnlistedGap` stays empty and both checks pass while
	 * nothing works. Four members were in that state.
	 *
	 * A `never`-typed member is the signature of it, and there is no legitimate
	 * reason for one here — every entry is a value or a function. `[T] extends [T]`
	 * rather than the bare form on purpose: a naked conditional DISTRIBUTES over
	 * `never`, which yields `never` and quietly answers "no" for the exact case
	 * being looked for. The brackets stop the distribution.
	 */
	type EvaluatedStub = {
		[K in keyof typeof impl]: [(typeof impl)[K]] extends [never] ? K : never;
	}[keyof typeof impl];
	type _AssertNever<T extends never> = T;
	type _noUnlistedGap = _AssertNever<UnlistedGap>;
	type _noStaleEntry = _AssertNever<StaleEntry>;
	type _noEvaluatedStub = _AssertNever<EvaluatedStub>;

	return impl as unknown as PendiApi;
}
