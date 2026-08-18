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

/** Build a LibraryItem from a locally-stored row — the inline base64 blob and (for
 *  trees) the thumbnail become `data:` urls the widget fetches directly (no S3, no
 *  presigning), mirroring how on-device avatars are served. Handles the two kinds
 *  that persist locally: `tree` (baked geometry + PNG thumbnail) and `media` (a
 *  Showcase image/video kept as-is). Optional fields ride along only when set. */
function rowToItem(row: LibraryItemRow): LibraryItem {
	// A tree serves its opaque baked-geometry blob under the tree mime; media serves
	// its original bytes under the real content type so <img>/<video> render it.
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
 * The embedded-store implementation of the api port: @pendi/data repositories
 * over a native embedded SurrealDB (an on-disk SurrealKV store reached via Tauri
 * IPC — see ./tauri-surreal) + the same @pendi/engine the server runs.
 * Day planning is fully on-device; the agentic chat runs in-process against the
 * user's BYOK Anthropic key (see ./local-chat). MOST genuinely server-bound
 * features throw ServerRequiredError, which the shared pages absorb (toasts /
 * empty states) by testing for that exact class.
 *
 * Not all of them, and the difference is load-bearing: a client member with no
 * on-device twin at all surfaces as `TypeError: … is not a function`, which no
 * `instanceof ServerRequiredError` branch catches, so it lands in whatever
 * generic catch the caller has instead of that caller's availability copy. Those
 * members are named — and held to the naming by the compiler — as
 * `KnownUnimplemented` at the bottom of `makeLocalApi`; that list, not this
 * paragraph and not the `base` block below, is the completeness statement.
 *
 * `fetchImpl` is the host fetch (Tauri plugin-http) the BYOK Anthropic client
 * uses to reach the provider without CORS.
 */
/**
 * Erase the on-device database — the whole embedded SurrealKV store (ns/db
 * `pendi/pendi`), every table and row. Backs the local "delete everything on
 * this device" action; re-onboarding recreates a fresh schema. All TauriSurreal
 * handles share the one native connection, so this reaches the same store the
 * running api uses. Best-effort: a missing db is already "wiped".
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

/** ICS expansion horizon for an on-device import: enough past that today's plan
 *  and recent reflection have their real anchors, a year ahead for planning. */
const LOCAL_IMPORT_PAST_DAYS = 45;
const LOCAL_IMPORT_FUTURE_DAYS = 400;

/**
 * The public `/config/*` readers, on device.
 *
 * These are the unauthenticated, admin-managed settings any client may read,
 * and three of them model "nobody has set this" as an EMPTY object — the hosted
 * server returns literally `{}` until an admin fills something in. That gives an
 * on-device profile a real answer rather than an error: there is no admin
 * console behind this app, so nothing is set, so empty is the truth. Every
 * consumer already reads empty as "use your own default", which is why none of
 * their pages needs to know which mode it is running in.
 *
 * The asset cache epoch is worth spelling out, because it is the one whose
 * absence bit us. It exists to defeat exactly one thing: an origin that serves a
 * MUTABLE file under a stable name with `Cache-Control: max-age=604800` and no
 * revalidation, where a browser holding last week's bytes never asks again and
 * no redeploy or CDN purge can make it. A device has no such origin — the bark
 * and foliage textures the tree widget loads from `/florasynth/textures/` are
 * files inside the app bundle, put there at build time by
 * `scripts/build-studio.mjs`, and new bytes arrive by installing a build that
 * replaces them outright. So "nothing to stamp" is the complete answer here, not
 * a degraded one, which is precisely what an empty config says.
 *
 * `getMediaConfig` is the one that stays server-bound, and the line is
 * principled rather than arbitrary: `maxUploadBytes` does not report a setting,
 * it reports what a SERVER will accept. Answering it locally would invent a
 * limit nothing enforces, for an upload surface that is itself serverOnly.
 *
 * `satisfies`-checked against the client for the same reason `cohesionApi` is:
 * this object reaches the app through `as unknown as PendiApi`, so a signature
 * that drifts from the hosted one is invisible everywhere else.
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
	// On-device storage is a NATIVE embedded SurrealDB (an on-disk SurrealKV store)
	// reached over Tauri IPC — see ./tauri-surreal + src-tauri/src/db.rs. It replaces
	// @surrealdb/wasm, whose indxdb engine is broken in 3.0.x (write transactions
	// throw) and is archived upstream. The @pendi/data schema + repositories are
	// unchanged — they just talk to this transport instead of a wasm engine.
	const { TauriSurreal } = await import('./tauri-surreal');
	const shim = new TauriSurreal();
	await shim.connect();
	const db = shim as unknown as Surreal;
	await ensureNsDb(db, 'pendi', 'pendi');
	await defineCoreSchema(db);
	const repos = createRepositories({ getDb: () => db });

	// The planning/pursuit logic shared with the chat ToolCtx (one source of
	// truth — override merge, finish-push, progress logging live in core).
	const core = makeLocalCore(repos, engine);
	const chat = makeLocalChat(repos, engine, core, fetchImpl);
	// Watchlist / tracked media — shared @pendi/media-providers fan-out over the
	// host fetch (AniList/Open Library/IGDB keyless, TMDB via the BYOK key).
	const media = makeLocalMedia(repos, engine, core, fetchImpl, byok);
	// Exam planning — the same deterministic engine orchestration the server runs,
	// so create/update/confirm/remove work fully on-device (never AI-gated).
	const exams = makeLocalExams(repos, engine, core);
	// Projects — multi-step, deadline-driven tracking, mirroring ProjectsService
	// line for line (all schedule math is @pendi/engine). Fully on-device.
	const projects = makeLocalProjects(repos, engine, core);
	// Project cohesion (#180) — time slices, project cadences and the one ledger.
	// All four entities are single-user, so they get full on-device parity; the
	// hosted TimeSlicesService / LedgerService / cadence half of ProjectsService
	// are mirrored method for method over the same repositories.
	const cohesion = makeLocalCohesion(repos, core);
	// RSS/Atom reader — the same @pendi/reader orchestration the server runs,
	// wired to @pendi/data repos + a WebView DOMParser transport (rss-parser needs
	// Node http, so native tokenizes the XML itself). Fully on-device, never gated.
	const reader = makeLocalReader(repos, fetchImpl);
	// AI refinement accelerators (suggestions / Motivator line / amenity enrich):
	// the same prompts + parse the server uses (@pendi/agent), over the BYOK key.
	// No key → the deterministic floor (empty / null / keyword tags), never a gate.
	const suggestAI = makeLocalSuggest(fetchImpl, byok, engine, () => repos.profiles.get(LOCAL_USER));
	const { todayStr, nowIso, planFor, requireProfile } = core;

	/**
	 * The project-cohesion door, on device (#180) — time slices, project
	 * cadences and the one ledger.
	 *
	 * Every one of these is the MANUAL path. No chat tool exists for any of the
	 * four entities, and per AI.md none may until its form ships: the form IS the
	 * capability, and AI is only ever a faster way to fill the same fields.
	 *
	 * Lifted out of the returned object and `satisfies`-checked against the
	 * CLIENT's own signatures on purpose. `makeLocalApi` hands its implementation
	 * back through `as unknown as PendiApi`, which type-checks nothing — so a
	 * native method whose shape drifts from the hosted one compiles happily and
	 * fails at runtime on a device. This block cannot: change an argument or a
	 * return type on either side and the build breaks here.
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
		 * Record that a piece of pending work moved — the on-device twin of
		 * `ProgressRecorderService`, and DELEGATING for the same reason.
		 *
		 * A recording that only lands in `progress_event` moves nothing the
		 * person can see: goal distance, quotas, the finish push, the pace line
		 * and the day plan all read `Pursuit.progress`/`log`, and every project
		 * surface reads `Project.log` / `ProjectStep.loggedMin`. Someone logs
		 * forty minutes and Pendi reports zero — a silent failure of progress
		 * monitoring, which docs/WELLBEING_EVIDENCE.md §4.8 calls the strongest
		 * experimental finding in the whole review. So the owning service writes,
		 * and its existing mirror produces the ledger row.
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
				// conversion is not always even possible, and a silent one would
				// land 30 "minutes" as 30 episodes.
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
				// A project-level note and a todo have no owning log — nothing else
				// stores them, so the ledger is the record rather than a duplicate.
				return cohesion.recordProgress(input);
			}
			const [latest] = await cohesion.getProgressEvents({
				subjectId: input.subject.id,
				limit: 1
			});
			if (latest && latest.at >= startedAt) return latest;
			// Nothing to mirror (a zero delta), or the best-effort mirror was
			// swallowed. The caller was promised a row and the ledger is
			// append-only, so write the missing one rather than return a stale event.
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

	// ── On-device tracker derivation ──
	// The expand / dispatch / fold / clamp ORCHESTRATION is the shared engine
	// `deriveTrackerSpec` (byte-identical to the server, so the two can't drift);
	// this file only binds the on-device repos into its data port. Single-user
	// device: social signals (messages/reactions/stories) have no data, so those
	// ports return []. The plan branch recomputes balance per day (capped for
	// responsiveness).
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
	// The on-device data port for the shared engine derivation. Social systems have
	// no data on a single-user device, so those ports return [] and the engine's
	// dispatch buckets them to an empty series (the picker also hides them).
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

	// Standalone has no server (so no Google key) — the location picker uses
	// Open-Meteo's keyless geocoding directly through the host fetch. Results
	// carry coords + timezone inline, so placeDetails is never needed locally.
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

	// The genuinely server-bound surface: methods that throw ServerRequiredError
	// because the feature needs a server, alongside the few that have a calm local
	// answer instead (an empty list, a no-op). The pages' existing error paths
	// handle the throw. Implemented methods override below.
	//
	// This block is NOT the completeness guarantee — it used to claim to be, and
	// it never was, because nothing checked it. What every PendiApi member is
	// answered by, and which ones deliberately have no answer here, is settled by
	// the compiler at the bottom of this function.
	const base = {
		ping: async () => true,
		placesAutocomplete,
		// Open-Meteo candidates already carry coords → no details round-trip.
		placeDetails: async () => null,
		// The weather tile's extra places, in a mode that has no weather at all:
		// on-device planning does not fetch a forecast (`local-tool-ctx`'s
		// `forLocationOnDate` answers undefined for the same reason — keyless
		// on-device weather is Phase 2), so a place added to the tile has nowhere
		// to read from and the tile says so. A calm local answer rather than a
		// `serverOnly` throw: the pages that call this treat null as "no reading",
		// which is the truth here, and an added place must not be able to make a
		// widget render an error.
		weatherAt: async () => null,
		// Local mode is single-device: the health bridge reads directly, so
		// there is no server to mirror the snapshot to (and nothing to fetch).
		saveHealthSnapshot: async () => {},
		getHealthSnapshot: async () => null,
		deleteHealthSnapshot: async () => {},
		getFriends: async () => [],
		getMeetups: async () => [],
		// Calendar interop, local mode. Publishing a feed and polling a
		// subscription URL both need a reachable server, so they stay serverOnly.
		// FILE IMPORT DOES NOT: a user-picked .ics is parsed on-device with the
		// shared `parseIcs` from @pendi/engine and written to the local
		// external_event table, so local mode keeps the full import capability.
		// Do NOT wrap importCalendarFile in serverOnly.
		//
		// The PUBLIC busy feed is serverOnly for the same reason as the private
		// one — there is no origin for anybody to subscribe to.
		getCalendarFeed: () => serverOnly('Calendar feeds'),
		rotateCalendarFeed: () => serverOnly('Calendar feeds'),
		calendarFeedUrl: () => serverOnly('Calendar feeds'),
		calendarPublicFeedUrl: () => serverOnly('Calendar feeds'),
		enableCalendarPublicFeed: () => serverOnly('Calendar feeds'),
		disableCalendarPublicFeed: () => serverOnly('Calendar feeds'),
		rotateCalendarPublicFeed: () => serverOnly('Calendar feeds'),
		syncCalendarSource: () => serverOnly('Calendar subscription URLs'),
		// Plan conflicts are NOT serverOnly: the offline path generates its own
		// days, so it finds its own clashes and must be able to settle them.
		// Gating resolution on connectivity would leave a local user looking at
		// two blocks they cannot tell Pendi how to reconcile.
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
			// Events first: a source row that vanishes before its occurrences do
			// would strand them as un-deletable anchors on every future day.
			await repos.externalEvents.deleteBySource(LOCAL_USER, id);
			await repos.calendarSources.remove(LOCAL_USER, id);
		},
		importCalendarFile: async (input: ImportCalendarFileRequest) => {
			// The on-device import path, and the reason `parseIcs` lives in
			// @pendi/engine rather than the API: a picked .ics must import with no
			// server at all (AI.md — a capability is never gated on connectivity
			// any more than on an LLM). Same parser, same repositories, same
			// horizon the server uses.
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
				// On device the client zone (input.timeZone) is the device's own,
				// and the source may already carry one from create; either beats the
				// profile city, which is often un-geocoded. parseIcs falls back to the
				// device host zone when all are absent — also correct here.
				const timeZone = input.timeZone ?? source.timeZone ?? profile?.location?.timezone;
				const events = engine.parseIcs(input.ics, {
					sourceId: source.id,
					// Recent past (so today's plan and the last month of reflection
					// both have their real anchors) through a year ahead. An
					// unbounded rule is infinite; expansion must always be bounded.
					from: engine.addDays(today, -LOCAL_IMPORT_PAST_DAYS),
					to: engine.addDays(today, LOCAL_IMPORT_FUTURE_DAYS),
					...(timeZone ? { timeZone } : {})
				});
				// A file import REPLACES that source's occurrences: the picked file
				// is the whole truth for it, so an event deleted upstream must
				// disappear here rather than linger from the previous import.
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
				// A malformed file is the user's calendar app being odd, not the
				// user failing. Record it honestly on the source and hand the
				// message back so the editor can say what happened, calmly.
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
		// Deterministic re-tune judge: the same conflict-note heuristic the server
		// floors to without a key — a manual edit that introduces a conflict is
		// worth an AI re-tune. Resolves the day locally (no server round-trip).
		assessPlan: async (date: string, _change: string) => {
			const profile = await requireProfile();
			const plan = await planFor(profile, date);
			return {
				recommend: plan.conflictNotes.length > 0,
				reason: plan.conflictNotes[0] ?? '',
				aiAvailable: false
			};
		},
		// suggest / generateMotivation / enrichAmenity are provided by `suggestAI`
		// (spread below) — the deterministic floor with BYOK AI refinement on top.
		// The RSS/Atom reader surface is provided by `reader` (spread below) — the
		// shared @pendi/reader orchestration over a WebView DOMParser transport.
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
		// Circles are a hosted, multi-user feature — empty lists on standalone
		// so the tab renders calm empty states, mutations are server-bound.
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
		// A comparison is a metric two ACCOUNTS agreed to watch side by side —
		// there is nobody on a single-device profile to agree with, so the whole
		// surface is server-bound rather than degraded. The trackers themselves
		// are entirely local and lose nothing: watching one WITH someone is the
		// social act, and it says so plainly instead of crashing.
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
		// Watching a title together is the same story over the playlist: the
		// agreement is between two ACCOUNTS, and there is nobody on a
		// single-device profile to agree with. The playlist itself is entirely
		// local and loses nothing — tracking, marking episodes and the whole
		// Continue rail all run on device; only watching a title WITH someone is
		// server-bound, and it says so plainly instead of crashing.
		//
		// `findMediaCompanions` belongs here for a second reason as well: its
		// answer is drawn from the viewer's FRIENDS, and a standalone profile has
		// no friend list to draw from, so there is nothing it could return but an
		// empty list dressed up as an answer.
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
		// Messaging is a hosted, multi-user feature — standalone shows only the
		// on-device AI conversation, so the list is empty here and sends/reads of
		// human threads are server-bound (the unified tab gates them by mode).
		getConversations: async () => [],
		getMessages: () => serverOnly('Messages'),
		sendDirectMessage: () => serverOnly('Messages'),
		sendCircleMessage: () => serverOnly('Messages'),
		markConversationRead: async () => {},
		// Per-message lifecycle + attachment upload are all server-bound (chat is
		// server-gated). Stubbed to keep the api-port shape uniform.
		getMessage: () => serverOnly('Messages'),
		editMessage: () => serverOnly('Messages'),
		deleteMessage: () => serverOnly('Messages'),
		clearMessageEmbeds: () => serverOnly('Messages'),
		presignMessageAttachment: () => serverOnly('Messages'),
		// Reactions live on server-backed messages — stubbed for shape uniformity.
		addReaction: () => serverOnly('Reactions'),
		removeReaction: () => serverOnly('Reactions'),
		// The GIF/sticker/clip/meme picker proxies a server-only Klipy key, and the
		// picker only appears inside server-backed chat anyway — so these are
		// server-bound. Stubbed to keep the api-port shape uniform.
		getClipFeed: () => serverOnly('GIF picker'),
		getClipCategories: () => serverOnly('GIF picker'),
		trackClip: async () => {},
		removeClipRecent: () => serverOnly('GIF picker'),
		// The custom emoji/sticker/gif library needs S3 + the server DB — the whole
		// feature is server-bound, so on-device shows the teach panel instead.
		presignLibraryUpload: () => serverOnly('Emoji library'),
		createLibraryItem: () => serverOnly('Emoji library'),
		listLibraryItems: () => serverOnly('Emoji library'),
		getLibraryItem: () => serverOnly('Emoji library'),
		getEmojiCatalog: async () => [],
		saveClipToLibrary: () => serverOnly('Emoji library'),
		saveEmojiToLibrary: () => serverOnly('Emoji library'),
		deleteLibraryItem: () => serverOnly('Emoji library'),
		// Live updates need a server to push from — standalone is single-device.
		subscribeUpdates: () => serverOnly('Live updates'),
		// A card image is a picture reached by URL, and the URL is the point: the
		// id is a capability an image proxy fetches with no session, from an
		// origin. A standalone profile has no origin, so a minted link would name
		// nowhere.
		//
		// A stub here rather than a `KnownUnimplemented` entry, deliberately. That
		// list costs a `TypeError` no `instanceof ServerRequiredError` branch
		// catches, and it is only safe when nothing reachable calls the member —
		// which is a claim about surfaces that do not exist yet, since every card
		// surface is still being built on top of this contract, in `app-core`,
		// which standalone shares. `serverOnly` is the answer that stays true as
		// those land.
		//
		// Nothing is taken away: a card is a picture OF numbers already on the
		// person's screen, made to travel to a channel a serverless device cannot
		// reach in the first place.
		mintCardImage: () => serverOnly('Card images'),
		// Stories are a hosted, multi-user feature — empty on standalone so the
		// rings simply don't render; posting/viewing others' is server-bound.
		getStoryFeed: async () => [],
		getMyStory: async () => ({ slides: [] }),
		getAuthorStory: async () => [],
		markStorySeen: async () => {},
		deleteStory: () => serverOnly('Stories'),
		presignStory: () => serverOnly('Stories'),
		finalizeStory: () => serverOnly('Stories'),
		// Push notifications need a server to send from — no-ops on standalone.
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
		// Nothing sends on-device, so the window is inert — but answer honestly
		// rather than throwing, so a settings surface can still read it.
		getQuietHours: async () => ({ enabled: false, from: '22:00', to: '07:00', zone: null }),
		setQuietHours: async (quietHours: { enabled: boolean; from: string; to: string }) => ({
			...quietHours,
			zone: null
		}),
		getVapidKey: async () => null,
		getNotificationInbox: async () => [],
		markNotificationRead: async () => {},

		// ── Billing & entitlement (the hosted-AI paywall) ──────────────────────
		// On-device / BYOK is EXEMPT by construction — there is no server, no card,
		// nothing to gate. `getEntitlement` returns a fully-entitled comp result so
		// the shared subscription store never renders a paywall here, and the public
		// config reports the paywall disabled. Management + IAP validation are
		// genuinely server-bound (no-op / server-only).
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
		// Nothing to manage locally — a benign no-op rather than an error.
		sendManagementLink: async () => ({ sent: false })
	};

	const impl = {
		...base,

		// ── Public /config/* readers (empty is the answer, not a failure) ─────
		// Structurally checked against the client where it is defined, above.
		...publicConfigApi,

		// ── Chat with Pendi (on-device, BYOK Anthropic key — see local-chat) ──
		...chat,

		// ── Watchlist / tracked media (shared providers over host fetch) ──────
		...media,

		// ── AI refinement (suggestions / Motivator / amenity enrich, BYOK) ────
		// After media so it overrides the base floor stubs; the shared prompts +
		// parse come from @pendi/agent, so on-device matches the hosted polish.
		...suggestAI,

		// ── Exam planning (deterministic engine orchestration, fully on-device) ─
		...exams,

		// ── Projects (multi-step tracking, fully on-device — docs/PROJECTS.md) ──
		...projects,
		// Group projects are a hosted, multi-user feature — the members read
		// returns a calm empty (the UI hides the group section) and roster /
		// assignment mutations are server-bound, like the circles stubs above.
		getProjectHandoffs: async () => [],
		// The arrows are load-bearing. `serverOnly` RETURNS `never` — it throws —
		// so writing `acceptProjectHandoff: serverOnly('…')` calls it while this
		// object literal is still being built, and `makeLocalApi` rejects before it
		// can return. These four were missing theirs, which took on-device mode down
		// at boot: runtime.ts never assigns `localApi`, so the placeholder
		// `createApi` throws "local api must be set before use" on every later call.
		// A stub has to be a FUNCTION that throws when called, not a throw.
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

		// ── Project cohesion: time slices, cadences, the one ledger (#180) ────
		// Structurally checked against the client above (`cohesionApi`), because
		// this whole object is returned through `as unknown as PendiApi` and so
		// nothing else here type-checks the native twin against the hosted API.
		...cohesionApi,

		// ── RSS/Atom reader (shared @pendi/reader over a DOMParser transport) ──
		...reader,

		// ── Profile ──────────────────────────────────────────────────────────
		getProfile: () => repos.profiles.get(LOCAL_USER),
		// `save` returns the persisted profile with a fresh dob-derived age — hand
		// that back (not the raw input) so callers/schedule builds use the current age.
		// Mirrors the hosted POST /profile: a fresh base ScheduleVersion follows
		// every save, so Life edits (commitments/practices) reach the standing
		// timeline immediately — on-device previously waited for a manual
		// "recreate schedule", a silent hosted/local divergence.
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

		// ── Avatar (on-device: inline base64, no S3) ───────────────────────────
		uploadAvatar: async (file: Blob) => {
			const bytes = new Uint8Array(await file.arrayBuffer());
			await repos.avatars.putInline(LOCAL_USER, bytes, file.type || 'image/png');
		},
		getAvatarUrl: async (userId?: string) => {
			// Standalone is single-user — no friends/circle-mates to resolve.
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

		// ── Tree + Showcase media library (on-device: inline base64, no S3) ────
		// The two library kinds that persist locally: `tree` (baked from the
		// on-device studio) and `media` (a Showcase image/video the user picked) —
		// in both cases the bytes are already in hand. Server-bound kinds
		// (emoji/sticker/gif) still need a connection. Bytes are stored inline and
		// served back as `data:` urls the widget fetches directly.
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
		// Store the Showcase media as-is (no transcode) — mirrors saveTree, but the
		// hosted client presigns + PUTs to S3 while this keeps the bytes inline.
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
			// A query for the locally-persisted kinds (tree + media) serves the local
			// library; anything touching a server-bound kind (emoji/sticker/gif) — or
			// an unfiltered/mixed request — keeps teaching that it needs a connection.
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

		// ── Day planning (the on-device core) ───────────────────────────────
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

		// ── Todos / reminders / focus ────────────────────────────────────────
		getTodos: () => repos.todos.listByUser(LOCAL_USER),
		createTodo: async (input: Record<string, unknown>) => {
			// Mirror the hosted API: persist the to-do (incl. deadline/remindAt/priority
			// and the activation scaffold) and, when a reminder time is set, create the
			// linked reminder too — speaking the full if-then sentence when one exists
			// (docs/ATTENTION_STYLE.md).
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
				// Subtask rows need stable ids (the entity requires them on read).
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
			// The linked reminder's lifecycle (complete/clear/move the cue) lives in
			// TodoRepository, so it holds for this path, the hosted API, and the AI
			// chat tools alike — nobody has to remember to mirror it.
			const updated = await repos.todos.patch(LOCAL_USER, id, normalized as never, {
				emailReminder
			});
			if (!updated) throw new Error('Todo not found');
			return updated;
		},
		// Drops the linked reminder too (repository-owned lifecycle).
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

		// The SERVER-synced live timer. Its whole purpose is that a phone, a laptop
		// and a chat bot see the SAME running session, which is a connected-mode
		// fact rather than something one device can stand in for. Standalone keeps
		// its own local timer and still records finished runs through `recordFocus`
		// above, so nothing a person can DO is lost here — what is unavailable is
		// the sharing.
		getLiveFocus: () => serverOnly('A shared live timer'),
		startFocus: () => serverOnly('A shared live timer'),
		pauseFocus: () => serverOnly('A shared live timer'),
		resumeFocus: () => serverOnly('A shared live timer'),
		updateLiveFocus: () => serverOnly('A shared live timer'),
		stopFocus: () => serverOnly('A shared live timer'),

		// Chat-platform links are collaboration by definition: they exist so
		// something OUTSIDE this device can act for you.
		getIntegrationLinkRequest: () => serverOnly('Chat integrations'),
		listIntegrations: () => serverOnly('Chat integrations'),
		approveIntegrationLink: () => serverOnly('Chat integrations'),
		deleteIntegrationLink: () => serverOnly('Chat integrations'),
		lookupIntegrationUser: () => serverOnly('Chat integrations'),

		// ── Pursuits & quotas (fully on-device — docs/GOALS.md) ─────────────
		logCycleActuals: (input: LogCycleActualsRequest) =>
			repos.cycleLogs.upsertFor(LOCAL_USER, input),

		// ── Journal (per-day rich entry, fully on-device) ───────────────────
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

		// ── Trackers (named metric + dated series, fully on-device) ─────────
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
		// The atomic tap. On the server this is one transaction because a phone, a
		// tab and a bot can all log the same second; on ONE device there is a single
		// writer, so reading the day and writing it back is the same thing — and the
		// capability stays whole rather than becoming a connected-mode feature. The
		// rules are the shared ones: signed delta, floor at 0, a 0 removes the day,
		// manual trackers only.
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
			// A pursuit is a ledger SUBJECT and a legal slice CONTAINER, so its
			// deletion takes both with it (issue #180) — the same cascade the
			// hosted PursuitsService.remove runs. Best-effort: the pursuit is
			// already gone, and failing here would say otherwise.
			await cohesion.removeLedgerForSubject(id).catch(() => undefined);
			await cohesion.removeSlicesForContainer(id).catch(() => undefined);
			await cohesion.removeSlicesForTarget(id).catch(() => undefined);
		},
		logPursuitProgress: (id: string, input: LogPursuitProgressRequest) =>
			core.logPursuitProgress(id, input),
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
		planFinishPush: (id: string, input: FinishPushRequest) => core.planFinishPush(id, input),
		cancelFinishPush: (id: string) => core.cancelFinishPush(id),

		// ── Rhythms (the "pick it back up" tracker — fully on-device) ────────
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
		// An explicit "Did it" tick: always +1 today's count (repeatable), unlike
		// updateRhythm. Rhythms are fully on-device, so this mirrors the server tick.
		// Default to the LOCAL day (the counter/heatmap bucket locally); the caller
		// normally passes an explicit day.
		tickRhythm: async (id: string, day?: string) => {
			const d = new Date();
			const p = (n: number) => (n < 10 ? `0${n}` : `${n}`);
			const localDay = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
			const updated = await repos.rhythms.tick(LOCAL_USER, id, day ?? localDay);
			if (!updated) throw new Error('No such rhythm');
			return updated;
		},
		deleteRhythm: (id: string) => repos.rhythms.remove(LOCAL_USER, id),
		// Keyless floor — the same engine ranking the server runs; aiAvailable
		// stays honest (no on-device key polishes the copy).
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
