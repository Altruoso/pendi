import type { ToolCtx } from '@pendi/agent';
import type { ClassifyGameResponse, HealthSnapshot, OnboardingProfile } from '@pendi/types';
import type { PendiRepositories } from '@pendi/data';
import { LOCAL_USER, type LocalCore } from './local-core';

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
	health?: HealthSnapshot
): ToolCtx {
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
			logProgress: (_userId, id, req, source) => core.logPursuitProgress(id, req, source),
			planFinishPush: (_userId, id, req, source) => core.planFinishPush(id, req, source),
			cancelFinishPush: (_userId, id) => core.cancelFinishPush(id)
		},

		// ── Single-repo ports → @pendi/data classes verbatim ─────────────────
		overrides: repos.overrides,
		releases: repos.mediaReleases,
		trackedMedia: repos.trackedMedia,
		todos: repos.todos,
		reminders: repos.reminders,
		profiles: repos.profiles,
		rhythms: repos.rhythms,

		// ── Provider-backed ports → graceful Phase 1 degradation ─────────────
		releaseSync: {
			// No keyless release source on-device yet — tracked items don't
			// auto-sync; get_watch_backlog reads whatever's already stored.
			syncFor: async () => {}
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
			// On-device exam planning (form + chat alike) is Phase 2 — both doors
			// degrade together, so AI is never a gate the form isn't.
			create: async () => {
				throw new Error(
					'Exam planning isn’t available on-device yet — set it up in the hosted app.'
				);
			}
		}
	};
}
