import type {
	BalanceDay,
	CreatePursuitRequest,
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
	CreateTrackerGroupRequest,
	UpdateTrackerGroupRequest,
	MarkActivityRequest,
	TrackerSignalSpec,
	TrackerSignal,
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
	CreateRhythmRequest,
	UpdateRhythmRequest
} from '@pendi/types';
import {
	LIBRARY_TREE_BLOB_MIME,
	journalPreview,
	trackerWithSignal,
	TRACKER_SIGNALS
} from '@pendi/types';
import type { LibraryItemRow } from '@pendi/data';
import { serverOnly, type PendiApi } from '@pendi/app-core';
import type { Surreal } from 'surrealdb';
import { byok } from '../byok.svelte';
import { LOCAL_USER, makeLocalCore } from './local-core';
import { makeLocalChat } from './local-chat';
import { makeLocalMedia } from './local-media';
import { makeLocalExams } from './local-exams';
import { makeLocalProjects } from './local-projects';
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
 * user's BYOK Anthropic key (see ./local-chat). The genuinely server-bound
 * features throw ServerRequiredError, which the shared pages absorb (toasts /
 * empty states). `fetchImpl` is the host fetch (Tauri plugin-http) the BYOK
 * Anthropic client uses to reach the provider without CORS.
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
	// RSS/Atom reader — the same @pendi/reader orchestration the server runs,
	// wired to @pendi/data repos + a WebView DOMParser transport (rss-parser needs
	// Node http, so native tokenizes the XML itself). Fully on-device, never gated.
	const reader = makeLocalReader(repos, fetchImpl);
	// AI refinement accelerators (suggestions / Motivator line / amenity enrich):
	// the same prompts + parse the server uses (@pendi/agent), over the BYOK key.
	// No key → the deterministic floor (empty / null / keyword tags), never a gate.
	const suggestAI = makeLocalSuggest(fetchImpl, byok, engine, () => repos.profiles.get(LOCAL_USER));
	const { todayStr, nowIso, planFor, requireProfile } = core;

	// ── On-device tracker derivation (mirror of the server TrackerDeriveService) ──
	// Single-user device: social signals (messages/reactions/stories) have no data,
	// so they return {}. The plan branch recomputes balance per day (capped for
	// responsiveness). Shares the @pendi/engine bucketing/fold helpers with the server.
	const CAPTURED_SYSTEMS = new Set(['rhythm', 'commitment', 'amenity', 'media']);
	const shiftDayUtc = (d: string, n: number): string => {
		const [y, m, dd] = d.split('-').map(Number);
		return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
	};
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
	async function deriveOneLocal(
		signal: TrackerSignal,
		from: string,
		to: string,
		tz: number
	): Promise<Record<string, number>> {
		const fromTs = `${shiftDayUtc(from, -1)}T00:00:00.000Z`;
		const toTs = `${shiftDayUtc(to, 1)}T23:59:59.999Z`;
		switch (signal.system) {
			case 'plan':
				return engine.balanceToCounts(await localBalanceHistory(from, to), signal.metric);
			case 'reader': {
				const rows = await repos.itemReads.readBetween(LOCAL_USER, fromTs, toTs);
				return engine.bucketByDay(
					rows.map((r) => ({ at: r.readAt })),
					tz
				);
			}
			case 'library': {
				const rows = await repos.library.createdBetween(
					LOCAL_USER,
					fromTs,
					toTs,
					signal.filter?.kind
				);
				return engine.bucketByDay(
					rows.map((r) => ({ at: r.createdAt })),
					tz
				);
			}
			case 'pursuit': {
				if (!signal.ref) return {};
				const p = await repos.pursuits.get(LOCAL_USER, signal.ref);
				if (!p) return {};
				const entries =
					signal.metric === 'sessions'
						? p.log.filter((e) => e.delta > 0).map((e) => ({ at: e.at }))
						: p.log.filter((e) => e.delta > 0).map((e) => ({ at: e.at, value: e.delta }));
				return engine.bucketByDay(entries, tz);
			}
			case 'project': {
				if (!signal.ref) return {};
				const pr = await repos.projects.get(LOCAL_USER, signal.ref);
				if (!pr) return {};
				return engine.bucketByDay(
					pr.log.filter((e) => e.deltaMin > 0).map((e) => ({ at: e.at, value: e.deltaMin })),
					tz
				);
			}
			default:
				if (CAPTURED_SYSTEMS.has(signal.system))
					return repos.activityCounters.seriesByRange(
						LOCAL_USER,
						signal.system,
						signal.ref,
						from,
						to
					);
				return {}; // messages/reactions/stories: no social data on a single-user device
		}
	}
	async function deriveLocalSpec(
		spec: TrackerSignalSpec,
		from: string,
		to: string,
		tz: number
	): Promise<Record<string, number>> {
		const raw: TrackerSignal[] = [];
		if (spec.groupId) {
			const g = await repos.trackerGroups.get(LOCAL_USER, spec.groupId);
			if (g)
				for (const m of g.members)
					raw.push({ system: spec.system, metric: spec.metric, ref: m.ref, filter: m.filter });
		}
		for (const s of spec.sources ?? []) raw.push(s);
		if (raw.length === 0) raw.push({ system: spec.system, metric: spec.metric });
		const expanded: TrackerSignal[] = [];
		for (const s of raw) {
			if (s.system === 'media' && s.filter && !s.ref) {
				const list = await repos.trackedMedia.listByUser(LOCAL_USER);
				const kind = s.filter.kind;
				for (const m of list)
					if (!kind || m.kind === kind)
						expanded.push({ system: s.system, metric: s.metric, ref: m.id });
			} else expanded.push(s);
		}
		const subs = await Promise.all(
			expanded.slice(0, 500).map((s) => deriveOneLocal(s, from, to, tz).catch(() => ({})))
		);
		const folded = engine.foldSeries(subs, spec.aggregate);
		const out: Record<string, number> = {};
		for (const [d, v] of Object.entries(folded)) if (d >= from && d <= to && v > 0) out[d] = v;
		return out;
	}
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

	// Server-bound surface: every method exists (PendiApi is the full client
	// shape) but throws ServerRequiredError — the pages' existing error paths
	// handle it. Implemented methods override below.
	const base = {
		ping: async () => true,
		placesAutocomplete,
		// Open-Meteo candidates already carry coords → no details round-trip.
		placeDetails: async () => null,
		// Local mode is single-device: the health bridge reads directly, so
		// there is no server to mirror the snapshot to (and nothing to fetch).
		saveHealthSnapshot: async () => {},
		getHealthSnapshot: async () => null,
		deleteHealthSnapshot: async () => {},
		getFriends: async () => [],
		getMeetups: async () => [],
		calendarIcsUrl: () => serverOnly('Calendar feeds'),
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
		acceptProjectHandoff: serverOnly('Project hand-offs'),
		declineProjectHandoff: serverOnly('Project hand-offs'),
		getProjectInvites: async () => [],
		acceptProjectInvite: serverOnly('Project invites'),
		declineProjectInvite: serverOnly('Project invites'),
		getProjectMembers: async () => ({ members: [], allocation: undefined }),
		addProjectMembers: () => serverOnly('Group projects'),
		updateProjectMember: () => serverOnly('Group projects'),
		removeProjectMember: () => serverOnly('Group projects'),
		assignProjectStep: () => serverOnly('Group projects'),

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
			opts?: { refresh?: boolean; refine?: boolean; health?: HealthSnapshot }
		) => planFor(profile, date, opts?.health),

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
			} & Record<string, unknown>;
			const normalized = p.subtasks
				? { ...p, subtasks: p.subtasks.map((s) => ({ ...s, id: s.id ?? crypto.randomUUID() })) }
				: p;
			const updated = await repos.todos.patch(LOCAL_USER, id, normalized as never);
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
				aggregation: input.aggregation ?? 'sum',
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
			return deriveLocalSpec(withSig.signal, from, to, tz);
		},
		getSignalSeries: async (input: {
			system: TrackerSystem;
			metric: string;
			ref?: string;
			from: string;
			to: string;
			tz: number;
		}) =>
			deriveLocalSpec(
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
		createPursuit: (input: CreatePursuitRequest) => core.createPursuit(input),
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

	return impl as unknown as PendiApi;
}
