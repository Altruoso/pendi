import { PortUnavailableError, type ToolCtx } from '@pendi/agent';
import type { ClassifyGameResponse, HealthSnapshot, OnboardingProfile } from '@pendi/types';
import type { PendiRepositories } from '@pendi/data';
import {
	AnilistClient,
	HltbClient,
	IgdbClient,
	OpenLibraryClient,
	TmdbClient,
	TvmazeClient,
	fetchReleases,
	mediaDetail,
	searchMedia,
	type MediaProviders
} from '@pendi/media-providers';
import { byok } from '../byok.svelte';
import { LOCAL_USER, type LocalCore } from './local-core';
import { makeLocalExams } from './local-exams';
import { makeLocalProjects } from './local-projects';
import { makeLocalCohesion } from './local-cohesion';

type Engine = typeof import('@pendi/engine');

/**
 * The on-device `ToolCtx` — the same port the server wires its NestJS services
 * into, here backed by @pendi/data repos + the shared `LocalCore`. The six
 * single-repo ports (overrides/releases/trackedMedia/todos/reminders/profiles)
 * are the @pendi/data classes verbatim: they satisfy the port shapes
 * structurally, and `userId` is always LOCAL_USER, so the repo's `WHERE
 * user='local'` matches. The rest (plans/pursuits) route through `LocalCore`;
 * the provider-backed ports degrade gracefully in Phase 1 exactly as each tool
 * already handles (no weather forecast, no release sync, keyword game
 * classification), and on-device exam planning lands in Phase 2 alongside its
 * manual form.
 */
export function makeLocalToolCtx(
	repos: PendiRepositories,
	engine: Engine,
	core: LocalCore,
	profile: OnboardingProfile,
	health?: HealthSnapshot,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch
): ToolCtx {
	// Media providers for search_media + get_watch_backlog's sync (AniList and
	// Open Library keyless, TMDB via the BYOK key, IGDB via the BYOK Twitch
	// creds) over the Tauri host fetch — the shared fan-out the server's
	// MediaService/ReleaseSyncService also runs. Built per chat turn, so a key
	// added in Settings takes effect on the next turn.
	const mediaProviders: MediaProviders = {
		anilist: new AnilistClient({ fetch: fetchImpl }),
		tmdb: new TmdbClient({ fetch: fetchImpl, apiKey: byok.tmdb }),
		igdb: new IgdbClient({
			fetch: fetchImpl,
			clientId: byok.igdbClientId,
			clientSecret: byok.igdbClientSecret
		}),
		openLibrary: new OpenLibraryClient({ fetch: fetchImpl }),
		hltb: new HltbClient({ fetchImpl }),
		tvmaze: new TvmazeClient({ fetch: fetchImpl })
	};
	// The same deterministic exam planner the manual form uses on-device — the
	// chat tool and the form share one door, so AI is never a gate the form isn't.
	const exams = makeLocalExams(repos, engine, core);
	// The same on-device projects service the manual Projects page uses — one
	// door for the form and the chat tool (docs/PROJECTS.md).
	const projects = makeLocalProjects(repos, engine, core);
	// Project cohesion (#180): the tools don't reach it directly yet — no chat
	// tool may exist before its manual form — but `remove_pursuit` has to run
	// the same cascade the manual delete does, or a deleted pursuit strands its
	// ledger and every slice carved out of it.
	const cohesion = makeLocalCohesion(repos, core);
	return {
		userId: LOCAL_USER,
		profile,
		health,

		// ── Logic-bearing ports → the shared on-device core ──────────────────
		plans: {
			generateForDate: (_userId, date, opts) =>
				core.planFor(opts.profile ?? profile, date, opts.health ?? health),
			applyOverride: (_userId, req, source) => core.saveOverride(req, source),
			removeOverride: (_userId, date, uid) => core.removeOverride(date, uid),
			getSchedule: (_userId, date) => core.currentVersion(date),
			appendVersion: (_userId, req) => core.updateSchedule(req),
			logCycleActuals: (_userId, req) => repos.cycleLogs.upsertFor(LOCAL_USER, req)
		},
		pursuits: {
			list: (_userId) => repos.pursuits.listByUser(LOCAL_USER),
			create: (_userId, req) => core.createPursuit(req),
			// The same shared door the manual path uses, so a done transition
			// from a chat tool stamps completedAt on-device too.
			update: (_userId, id, req) => core.updatePursuit(id, req),
			logProgress: (_userId, id, req, source) => core.logPursuitProgress(id, req, source),
			planFinishPush: (_userId, id, req, source) => core.planFinishPush(id, req, source),
			cancelFinishPush: (_userId, id) => core.cancelFinishPush(id),
			remove: async (_userId, id) => {
				await repos.pursuits.remove(LOCAL_USER, id);
				await cohesion.removeLedgerForSubject(id).catch(() => undefined);
				await cohesion.removeSlicesForContainer(id).catch(() => undefined);
				await cohesion.removeSlicesForTarget(id).catch(() => undefined);
			}
		},
		projects: {
			list: (_userId) => projects.getProjects(),
			// Every step in one read — the per-turn context needs them to name
			// what comes NEXT (`projectContextFor`), and a detail() per project
			// would recompute a whole schedule each time to throw it away.
			listSteps: (_userId) => projects.listProjectSteps(),
			detail: (_userId, id) => projects.getProject(id),
			create: (_userId, req) => projects.createProject(req),
			update: (_userId, id, req) => projects.updateProject(id, req),
			addStep: (_userId, id, req) => projects.addProjectStep(id, req),
			updateStep: (_userId, id, sid, req) => projects.updateProjectStep(id, sid, req),
			logStep: (_userId, id, sid, req, source) => projects.logProjectStep(id, sid, req, source)
		},

		// ── Single-repo ports → @pendi/data classes verbatim ─────────────────
		overrides: repos.overrides,
		releases: repos.mediaReleases,
		trackedMedia: repos.trackedMedia,
		todos: repos.todos,
		reminders: repos.reminders,
		profiles: repos.profiles,
		rhythms: repos.rhythms,

		// ── Provider-backed ports → shared release fan-out ───────────────────
		releaseSync: {
			// Fetch + persist upcoming releases for the given items right away —
			// the same @pendi/media-providers fan-out the server's ReleaseSync
			// runs. Best-effort: a provider hiccup must not fail the tool.
			syncFor: async (items) => {
				try {
					const releases = await fetchReleases(mediaProviders, items);
					if (releases.length) await repos.mediaReleases.upsertMany(releases);
				} catch {
					// Best-effort — leave whatever's already stored.
				}
			}
		},
		mediaSearch: {
			// The same cross-provider search the manual watchlist modal runs
			// on-device (local-media.ts) — search_media resolves the ids
			// track_media needs, degrading to whichever providers have keys.
			search: async (query, kind) => {
				const q = query.trim();
				if (q.length < 2) return { results: [], providers: [] };
				return searchMedia(mediaProviders, q, kind);
			},
			// Rich detail for track_media's count heal — the same lookup the
			// manual track path runs (null for providers without a detail API).
			detail: (provider, externalId, kind) =>
				mediaDetail(mediaProviders, provider, externalId, kind)
		},
		weather: {
			// Keyless on-device weather (Open-Meteo via Tauri fetch) is Phase 2;
			// get_weather degrades to "no forecast", exactly as the tool handles.
			forLocationOnDate: async () => undefined
		},
		gameClassifier: {
			// The keyword heuristic — the same engine code the server uses as its
			// keyless floor; aiAvailable stays honest.
			classify: async (title): Promise<ClassifyGameResponse> => {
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
			}
		},
		exams: {
			// On-device exam planning — the chat tools delegate to the same
			// deterministic planner the manual form uses, so both doors stay in sync.
			create: (_userId, req) => exams.createExamPlan(req),
			list: () => exams.getExamPlans(),
			update: (_userId, id, req) => exams.updateExamPlan(id, req),
			confirm: (_userId, id, req) => exams.confirmExamPlan(id, req),
			remove: (_userId, id) => exams.deleteExamPlan(id)
		},
		trackers: {
			// Trackers are wholly on-device data, so the tap works standalone —
			// and works the SAME way, through the repository's one-transaction
			// delta rather than a read-modify-write that would lose a second tap
			// from the widget.
			list: (_userId) => repos.trackers.listByUser(LOCAL_USER),
			log: async (_userId, id, req) => {
				const date =
					req.date ?? new Date(Date.now() - (req.tz ?? 0) * 60_000).toISOString().slice(0, 10);
				const out = await repos.trackers.logDelta(LOCAL_USER, id, date, req.delta);
				// The refusals are a VALUE here, not an error channel. The tool has
				// already checked both (it resolves the tracker and reads its
				// source), so reaching this is a genuine fault rather than a
				// branch a user can steer into.
				if (out === 'not-found') throw new Error('Tracker not found');
				if (out === 'not-manual') throw new Error('That tracker is derived from your activity');
				return out;
			}
		},
		focus: {
			// The live timer is a SERVER row by design — one per person, so a
			// phone, a laptop and a bot render the same session. A standalone
			// profile has no such row and no second surface to agree with, so the
			// port says so and `start_focus`/`stop_focus` answer in words. The
			// manual timer in the app is unaffected: this is the chat door only,
			// and "AI is a feature, never a gate" cuts the other way here — the
			// tool is missing where the capability is, not the capability where
			// the tool is.
			get: async () => null,
			start: () => {
				throw new PortUnavailableError();
			},
			stop: () => {
				throw new PortUnavailableError();
			}
		}
		// `social` is deliberately ABSENT rather than stubbed: other people's
		// calendars live on a server, and a stub would answer "no mutual free
		// time", which is a wrong answer rather than a missing feature.
	};
}
