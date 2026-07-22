import type {
	CoverOptionsResponse,
	MediaDetail,
	MediaKind,
	MediaRelease,
	MediaSearchResponse,
	PromotePursuitRequest,
	Pursuit,
	SetCoverRequest,
	TrackMediaRequest,
	TrackedMedia,
	UpdateTrackedRequest
} from '@pendi/types';
import type { PendiRepositories } from '@pendi/data';
import {
	AnilistClient,
	HltbClient,
	IgdbClient,
	OpenLibraryClient,
	TmdbClient,
	TvmazeClient,
	coverOptions as providerCoverOptions,
	fetchReleases,
	mediaDetail,
	searchMedia,
	type MediaProviders
} from '@pendi/media-providers';
import { LOCAL_USER, type LocalCore } from './local-core';

type Engine = typeof import('@pendi/engine');

/** The slice of the BYOK store this factory reads (live, at call-time). */
interface ByokLike {
	readonly tmdb?: string;
	readonly igdbClientId?: string;
	readonly igdbClientSecret?: string;
	readonly hasChat: boolean;
}

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (iso: string, n: number) =>
	new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * The on-device watchlist / tracked-media surface — the same nine methods
 * PendiClient exposes for media, backed by @pendi/data repos + the SHARED
 * `@pendi/media-providers` fan-out (AniList/Open Library/IGDB keyless, TMDB via
 * the user's BYOK key), so search / detail / releases run byte-identical to the
 * hosted API. The controller's orchestration (episode-count heal on track +
 * tracked read, auto-complete on progress, targeted release sync, detail
 * tracked-row fallback) is reproduced here; the pursuit derivation + candidate
 * shaping come from @pendi/engine (`pursuitInputFromMedia` / `buildSuggestions`),
 * the same helpers the server's PursuitsService delegates to.
 *
 * All provider calls use `fetchImpl` (the Tauri host fetch — CORS-free). TMDB
 * key + chat availability are read from `byok` at call-time: the settings
 * screen persists via `byok.set` → `resetApi`, which re-binds the cached api
 * WITHOUT rebuilding this factory, so a snapshot taken here would go stale.
 */
export function makeLocalMedia(
	repos: PendiRepositories,
	engine: Engine,
	core: LocalCore,
	fetchImpl: typeof globalThis.fetch,
	byok: ByokLike
) {
	// Keyless clients are stable; the keyed ones (TMDB, IGDB) are rebuilt per-call
	// so a BYOK key added in Settings takes effect without an app restart (see the
	// note above). IGDB stays dark until both Twitch creds are set.
	const anilist = new AnilistClient({ fetch: fetchImpl });
	const openLibrary = new OpenLibraryClient({ fetch: fetchImpl });
	const hltb = new HltbClient({ fetchImpl });
	// Keyless TV backstop — on-device gets live-action coverage with zero keys
	// configured (TMDB still enriches when a BYOK key is present).
	const tvmaze = new TvmazeClient({ fetch: fetchImpl });
	const providers = (): MediaProviders => ({
		anilist,
		openLibrary,
		hltb,
		tvmaze,
		igdb: new IgdbClient({
			fetch: fetchImpl,
			clientId: byok.igdbClientId,
			clientSecret: byok.igdbClientSecret
		}),
		tmdb: new TmdbClient({ fetch: fetchImpl, apiKey: byok.tmdb })
	});

	/**
	 * Backfill a row's missing counts (episodes/chapters/runtime) from provider
	 * detail. TMDB's /search never returns `number_of_episodes` (only /tv/{id}
	 * detail does), so a tracked TV show lands with `meta.episodes` undefined —
	 * dropping it from the "out now, unwatched" backlog and starving a promoted
	 * pursuit's finish line. The which-kinds-and-fields rule is the shared
	 * `@pendi/engine` heal, the same one MediaController and the chat
	 * `track_media` tool run; one-time per row, best-effort.
	 */
	function healEpisodeCounts(rows: TrackedMedia[]): Promise<TrackedMedia[]> {
		return engine.healTrackedCounts(
			rows,
			(provider, externalId, kind) => mediaDetail(providers(), provider, externalId, kind),
			(row, meta) => repos.trackedMedia.setMeta(LOCAL_USER, row.id, meta),
			{
				// Art rides the probe that already happened (search results sometimes
				// omit the poster only detail carries) — same piggyback as hosted.
				persistImage: (row, imageUrl) => repos.trackedMedia.setImage(LOCAL_USER, row.id, imageUrl),
				// The run settled while the user was already caught up: persist the
				// completion the heal resolved and keep any linked pursuit in step —
				// no further watch patch is coming to trigger the shared rule.
				complete: async (row) => {
					await repos.trackedMedia.updateProgress(LOCAL_USER, row.id, {
						watchedEpisodes: row.watchedEpisodes,
						completedAt: row.completedAt ?? null
					});
					await mirrorToPursuit(row);
				}
			}
		);
	}

	/**
	 * Mirror a media row's watched state onto its linked pursuit (if any) via
	 * the shared engine rule — the same sync MediaController runs, so hosted
	 * and on-device stay in step: episode marks credit the pursuit, a
	 * completed title closes it instead of stranding an active card, and an
	 * explicit completed:false reopens a done one.
	 */
	async function mirrorToPursuit(
		media: TrackedMedia,
		options: { explicitReopen?: boolean } = {}
	): Promise<void> {
		const pursuit = await repos.pursuits.byMediaId(LOCAL_USER, media.id);
		if (!pursuit) return;
		const mirrored = engine.syncPursuitFromMedia(pursuit, media, new Date().toISOString(), options);
		if (!mirrored) return;
		await repos.pursuits.patch(LOCAL_USER, pursuit.id, {
			progress: mirrored.progress,
			log: mirrored.log,
			status: mirrored.status,
			completedAt: mirrored.completedAt
		});
		// …and into the one ledger, as the hosted MediaController does. This path
		// writes `pursuit.log` itself rather than going through the shared
		// progress door, so it is the one place a credited episode could land in
		// the embedded log and nowhere else — a ledger that under-reports what
		// the person did (issue #180). Matched by (at, delta) because the log is
		// capped, so index arithmetic would go wrong at the cap.
		const before = new Set(pursuit.log.map((e) => `${e.at}|${e.delta}`));
		for (const entry of mirrored.log) {
			if (before.has(`${entry.at}|${entry.delta}`)) continue;
			try {
				await repos.progressEvents.appendFor(LOCAL_USER, {
					at: entry.at,
					subject: { kind: 'pursuit', id: pursuit.id },
					delta: entry.delta,
					unit: mirrored.progress.unit,
					...(entry.note ? { note: entry.note } : {}),
					source: entry.source
				});
			} catch {
				/* best-effort — the authoritative write already landed */
			}
		}
		// A shrink reopened it — MERGE ignores undefined, so clear explicitly.
		if (pursuit.completedAt && !mirrored.completedAt) {
			await repos.pursuits.clearCompletion(LOCAL_USER, pursuit.id);
		}
	}

	/**
	 * Games tracked without HLTB hours get a best-effort backfill so finish
	 * lines light up — mirrors PursuitsService.healGameHoursFor. A miss just
	 * leaves the game unsized.
	 */
	async function healGameHoursFor(media: TrackedMedia): Promise<TrackedMedia> {
		if (media.kind !== 'game' || media.meta?.hltbMainHours != null) return media;
		const stats = await hltb.stats(media.title).catch(() => null);
		if (!stats?.mainHours) return media;
		const meta = {
			...media.meta,
			hltbMainHours: stats.mainHours,
			...(stats.mainExtraHours != null ? { hltbMainExtraHours: stats.mainExtraHours } : {}),
			...(stats.completionistHours != null
				? { hltbCompletionistHours: stats.completionistHours }
				: {})
		};
		await repos.trackedMedia.setMeta(LOCAL_USER, media.id, meta).catch(() => {});
		return { ...media, meta };
	}

	/** Fetch + persist releases for a subset right away (mirrors ReleaseSync.syncFor). */
	async function syncReleasesFor(items: TrackedMedia[]): Promise<void> {
		try {
			const releases = await fetchReleases(providers(), items);
			if (releases.length) await repos.mediaReleases.upsertMany(releases);
		} catch {
			// Best-effort — a provider hiccup must not fail the track.
		}
	}

	return {
		/** Search across whichever providers have keys (AniList/Open Library/IGDB
		 *  keyless; TMDB when a BYOK key is set). Mirrors the controller's guard. */
		searchMedia: async (query: string, kind?: MediaKind): Promise<MediaSearchResponse> => {
			const q = (query ?? '').trim();
			if (q.length < 2) return { results: [], providers: [] };
			return searchMedia(providers(), q, kind);
		},

		/** Rich title detail; falls back to the stored tracked row for providers
		 *  without a detail API (IGDB/Open Library/RSS). */
		getMediaDetail: async (
			provider: string,
			externalId: string,
			kind: MediaKind
		): Promise<MediaDetail> => {
			const rich = await mediaDetail(providers(), provider, externalId, kind);
			if (rich) return rich;
			const row = (await repos.trackedMedia.listByUser(LOCAL_USER)).find(
				(t) => t.provider === provider && t.externalId === externalId
			);
			if (!row) throw new Error('No detail available');
			return {
				provider,
				externalId,
				kind: row.kind,
				title: row.title,
				imageUrl: row.imageUrl,
				url: row.url,
				genres: [],
				episodes: row.meta?.episodes ?? undefined,
				runtimeMin: row.meta?.runtimeMin ?? undefined
			};
		},

		/** Track a picked result; heal its episode count now (TMDB omits it) then
		 *  sync releases so "Coming up" is populated. Best-effort on both. */
		trackMedia: async (input: TrackMediaRequest): Promise<TrackedMedia> => {
			const tracked = await repos.trackedMedia.track(LOCAL_USER, input);
			const [healed] = await healEpisodeCounts([tracked]);
			await syncReleasesFor([healed]);
			return core.withCover(healed);
		},

		untrackMedia: async (id: string): Promise<void> => {
			await repos.trackedMedia.untrack(LOCAL_USER, id);
		},

		/** Patch watch progress; full coverage auto-completes (settled runs
		 *  only), explicit flag wins. Same shared rule as
		 *  MediaController.updateTracked (engine helper), including the
		 *  pursuit mirror so a mark or completion moves the linked card. */
		updateTrackedMedia: async (id: string, input: UpdateTrackedRequest): Promise<TrackedMedia> => {
			const row = (await repos.trackedMedia.listByUser(LOCAL_USER)).find((t) => t.id === id);
			if (!row) throw new Error('Not tracking that');
			// The manual "Fetch cover" door: adopt provider art onto a row that
			// has NONE (the repo enforces https-only), before the re-read below
			// returns it. Enforced here like hosted: a row with art keeps it — a
			// round-tripped wire imageUrl must never replace stored art.
			if (input.imageUrl && row.coverItemId == null && row.imageUrl == null) {
				await repos.trackedMedia.setImage(LOCAL_USER, id, input.imageUrl);
			}
			const updated = await repos.trackedMedia.updateProgress(
				LOCAL_USER,
				id,
				engine.resolveWatchedPatch(row, input, new Date().toISOString()),
				{ captureDay: core.todayStr() }
			);
			if (!updated) throw new Error('Not tracking that');
			await mirrorToPursuit(updated, {
				explicitReopen: input.completed === false && !!row.completedAt && !updated.completedAt
			});
			return core.withCover(updated);
		},

		/** Tracked list; heal any show still missing its episode count. */
		getTrackedMedia: async (): Promise<TrackedMedia[]> => {
			const healed = await healEpisodeCounts(await repos.trackedMedia.listByUser(LOCAL_USER));
			return Promise.all(healed.map((row) => core.withCover(row)));
		},

		// ── Covers: alternatives from the source (same shared fan-out the
		//    hosted API runs) + a library-linked custom one. Clearing unlinks
		//    only — the image stays in the local library. ────────────────────
		getMediaCoverOptions: async (id: string): Promise<CoverOptionsResponse> => {
			const row = await repos.trackedMedia.byId(LOCAL_USER, id);
			if (!row) throw new Error('Not tracking that');
			return {
				options: await providerCoverOptions(providers(), row.provider, row.externalId, row.kind)
			};
		},
		setMediaCover: async (id: string, input: SetCoverRequest): Promise<TrackedMedia> => {
			const row = await repos.trackedMedia.byId(LOCAL_USER, id);
			if (!row) throw new Error('Not tracking that');
			if (input.source === 'provider') {
				if (!input.url.startsWith('https://')) throw new Error('Cover urls must be https');
				await repos.trackedMedia.setImage(LOCAL_USER, id, input.url);
				// An explicit source pick means "show THIS": unlink any library
				// cover too, mirroring hosted.
				if (row.coverItemId) await repos.trackedMedia.setCoverItemId(LOCAL_USER, id, null);
			} else {
				if (!(await core.canLinkAsCover(input.itemId))) {
					throw new Error('That library item is not an image of yours');
				}
				await repos.trackedMedia.setCoverItemId(LOCAL_USER, id, input.itemId);
			}
			const fresh = await repos.trackedMedia.byId(LOCAL_USER, id);
			if (!fresh) throw new Error('Not tracking that');
			return core.withCover(fresh);
		},
		clearMediaCover: async (id: string): Promise<TrackedMedia> => {
			await repos.trackedMedia.setCoverItemId(LOCAL_USER, id, null);
			const fresh = await repos.trackedMedia.byId(LOCAL_USER, id);
			if (!fresh) throw new Error('Not tracking that');
			return fresh;
		},
		getPursuitCoverOptions: async (id: string): Promise<CoverOptionsResponse> => {
			const pursuit = await repos.pursuits.get(LOCAL_USER, id);
			if (!pursuit) throw new Error('No such pursuit');
			if (!pursuit.mediaId) return { options: [] };
			const m = (await repos.trackedMedia.listByUser(LOCAL_USER)).find(
				(x) => x.id === pursuit.mediaId
			);
			if (!m) return { options: [] };
			return {
				options: await providerCoverOptions(providers(), m.provider, m.externalId, m.kind)
			};
		},
		setPursuitCover: async (id: string, input: SetCoverRequest): Promise<Pursuit> => {
			const existing = await repos.pursuits.get(LOCAL_USER, id);
			if (!existing) throw new Error('No such pursuit');
			if (input.source === 'provider') {
				if (!input.url.startsWith('https://')) throw new Error('Cover urls must be https');
				await repos.pursuits.patch(LOCAL_USER, id, { imageUrl: input.url });
				// An explicit source pick means "show THIS": unlink any library
				// cover too, mirroring hosted.
				if (existing.coverItemId) await repos.pursuits.setCoverItemId(LOCAL_USER, id, null);
			} else {
				if (!(await core.canLinkAsCover(input.itemId))) {
					throw new Error('That library item is not an image of yours');
				}
				await repos.pursuits.setCoverItemId(LOCAL_USER, id, input.itemId);
			}
			const fresh = await repos.pursuits.get(LOCAL_USER, id);
			if (!fresh) throw new Error('No such pursuit');
			return core.withCover(fresh);
		},
		clearPursuitCover: async (id: string): Promise<Pursuit> => {
			await repos.pursuits.setCoverItemId(LOCAL_USER, id, null);
			const fresh = await repos.pursuits.get(LOCAL_USER, id);
			if (!fresh) throw new Error('No such pursuit');
			return fresh;
		},

		/** Upcoming releases for tracked media (default: next 14 days). */
		getReleases: async (from?: string, to?: string): Promise<MediaRelease[]> => {
			const valid = (v?: string) => (v && !Number.isNaN(Date.parse(v)) ? v : undefined);
			const f = valid(from) ?? today();
			const t = valid(to) ?? addDays(f.slice(0, 10), 14);
			return repos.mediaReleases.forUser(LOCAL_USER, f, t);
		},

		/** Promote a tracked item — kind/unit/total derived, watch progress
		 *  credited (via the shared engine helper). Idempotent per item. */
		promoteMediaToPursuit: async (input: PromotePursuitRequest): Promise<Pursuit> => {
			const existing = await repos.pursuits.byMediaId(LOCAL_USER, input.mediaId);
			if (existing) return existing;
			let media = (await repos.trackedMedia.listByUser(LOCAL_USER)).find(
				(m) => m.id === input.mediaId
			);
			if (!media) throw new Error('No such tracked item');
			media = await healGameHoursFor(media);
			return core.createPursuit({
				...engine.pursuitInputFromMedia(media),
				targetDate: input.targetDate,
				linkedGoalLabel: input.linkedGoalLabel
			});
		},

		/** Promote candidates from the lists. Deterministic shaping via the shared
		 *  engine helper; `aiAvailable` reports whether BYOK chat could polish. */
		getPursuitSuggestions: async () => {
			const [trackedRaw, pursuits, profile] = await Promise.all([
				repos.trackedMedia.listByUser(LOCAL_USER).catch(() => [] as TrackedMedia[]),
				repos.pursuits.listByUser(LOCAL_USER),
				repos.profiles.get(LOCAL_USER)
			]);
			// Best-effort HLTB backfill for a few unsized games per visit.
			let heals = 0;
			const tracked = await Promise.all(
				trackedRaw.map(async (m) => {
					if (m.kind !== 'game' || m.meta?.hltbMainHours != null || heals >= 3) {
						return m;
					}
					heals += 1;
					return healGameHoursFor(m);
				})
			);
			return {
				aiAvailable: byok.hasChat,
				suggestions: engine.buildSuggestions(
					tracked,
					pursuits,
					profile,
					engine.classifyGameHeuristic
				)
			};
		}
	};
}
