import type { PendiRepositories } from '@pendi/data';
import type {
	Achievement,
	CreateAchievementRequest,
	CreateProjectCadenceRequest,
	CreateTimeSliceRequest,
	ProgressEvent,
	ProjectCadence,
	ProgressSubject,
	RecordProgressRequest,
	TimeSlice,
	TimeSliceContainer,
	TimeSliceTarget,
	UpdateAchievementRequest,
	UpdateProjectCadenceRequest,
	UpdateTimeSliceRequest
} from '@pendi/types';
import { cadenceWindowOk } from '@pendi/types';
import { LOCAL_USER, type LocalCore } from './local-core';

/** Wire weekday codes read as noise to a person: "does not run on MO, TU".
 *  Every message this file produces is user-facing, so it speaks in days. */
const DAY_NAMES: Record<string, string> = {
	MO: 'Monday',
	TU: 'Tuesday',
	WE: 'Wednesday',
	TH: 'Thursday',
	FR: 'Friday',
	SA: 'Saturday',
	SU: 'Sunday'
};

/** "MO","WE","FR" → "Monday, Wednesday and Friday". */
function fmtDays(days: readonly string[]): string {
	const names = days.map((d) => DAY_NAMES[d] ?? d);
	if (names.length <= 1) return names.join('');
	return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Project cohesion, on device (issue #180) — time slices, project cadences and
 * the one ledger (achievements + progress events).
 *
 * All four are single-user by construction, so they get FULL on-device parity:
 * the hosted `TimeSlicesService`, `LedgerService` and the cadence half of
 * `ProjectsService` are mirrored here method for method, over the same
 * @pendi/data repositories, so behaviour cannot fork between the two runtimes.
 * Nothing here needs a network, a key, or a model.
 *
 * The two rules the server enforces are enforced here for the same reasons:
 *
 * - **Provenance is stamped, never accepted.** `CreateAchievementRequest` and
 *   `RecordProgressRequest` both omit `source`; the writer supplies it. On
 *   device the user IS the only hand there is, but the BYOK chat tools share
 *   these exact functions, so `source` still has to come from the call site
 *   rather than the payload — docs/GOALS.md's promise that auto-detected
 *   progress is offered and only recorded on confirmation is only auditable
 *   while that holds.
 * - **`cadenceWindowOk` is called by hand.** It cannot live on the schema: a
 *   `.refine()` there makes the `.omit()`/`.partial()` derivations in
 *   @pendi/types throw at module evaluation. Every door that takes a window
 *   calls it; these are the on-device doors.
 */
export function makeLocalCohesion(repos: PendiRepositories, core: LocalCore) {
	// ── Referential checks (the same ones the hosted services run) ───────────

	const assertContainer = async (container: TimeSliceContainer): Promise<void> => {
		if (container.kind === 'commitment') {
			const profile = await repos.profiles.get(LOCAL_USER).catch(() => null);
			if (!(profile?.commitments ?? []).some((c) => c.id === container.id)) {
				throw new Error('That commitment does not exist on your profile.');
			}
			return;
		}
		if (!(await repos.pursuits.get(LOCAL_USER, container.id))) {
			throw new Error(
				"We couldn't find that. It may have been deleted somewhere else, so try reloading."
			);
		}
	};

	const assertTarget = async (target: TimeSliceTarget): Promise<void> => {
		switch (target.kind) {
			// Purposeful time with no entity behind it — the label IS the target.
			case 'open':
				return;
			case 'project':
				if (!(await repos.projects.get(LOCAL_USER, target.id)))
					throw new Error(
						"We couldn't find that project. It may have been deleted somewhere else, so try reloading."
					);
				return;
			case 'pursuit':
				if (!(await repos.pursuits.get(LOCAL_USER, target.id)))
					throw new Error(
						"We couldn't find that. It may have been deleted somewhere else, so try reloading."
					);
				return;
			case 'todo': {
				const todos = await repos.todos.listByUser(LOCAL_USER).catch(() => []);
				if (!todos.some((t) => t.id === target.id))
					throw new Error(
						"We couldn't find that to-do. It may have been ticked off or deleted somewhere else, so try reloading."
					);
				return;
			}
		}
	};

	/** `days` narrows the container's own days and never widens them. Rejected
	 *  rather than silently intersected: an intersection can come back empty,
	 *  and a slice that quietly runs on no days is worse than a sentence. */
	const assertDaysNarrow = async (
		container: TimeSliceContainer,
		days: TimeSlice['days']
	): Promise<void> => {
		if (!days?.length || container.kind !== 'commitment') return;
		const profile = await repos.profiles.get(LOCAL_USER).catch(() => null);
		const commitment = (profile?.commitments ?? []).find((c) => c.id === container.id);
		if (!commitment) return;
		const allowed = new Set(commitment.days);
		const stray = days.filter((d) => !allowed.has(d));
		if (stray.length) {
			throw new Error(
				// No "slice", no "container", no raw weekday codes — none of the three
				// has ever appeared in front of a person.
				`${commitment.label} only runs on ${fmtDays(commitment.days)}, so this can go on those days.`
			);
		}
	};

	const subjectExists = async (subject: ProgressSubject): Promise<boolean> => {
		switch (subject.kind) {
			case 'pursuit':
				return !!(await repos.pursuits.get(LOCAL_USER, subject.id));
			case 'project':
				return !!(await repos.projects.get(LOCAL_USER, subject.id));
			case 'project-step':
				return !!(await repos.projectSteps.get(LOCAL_USER, subject.id));
			case 'todo': {
				const todos = await repos.todos.listByUser(LOCAL_USER).catch(() => []);
				return todos.some((t) => t.id === subject.id);
			}
		}
	};

	const assertSubject = async (subject: ProgressSubject): Promise<void> => {
		if (!(await subjectExists(subject))) {
			// Almost always a stale client, so it reads as one rather than as an
			// accusation.
			throw new Error(
				"We couldn't find that. It may have been deleted somewhere else, so try reloading."
			);
		}
	};

	const assertCadenceWindow = (c: {
		from?: string | null;
		to?: string | null;
	}): void => {
		if (!cadenceWindowOk(c)) {
			throw new Error('Those dates are the wrong way round: the end comes before the start.');
		}
	};

	return {
		// ── Time slices: the declared split of time already committed ─────────

		getTimeSlices: async (containerId?: string): Promise<TimeSlice[]> =>
			containerId
				? repos.timeSlices.listByContainer(LOCAL_USER, containerId)
				: repos.timeSlices.listByUser(LOCAL_USER),

		createTimeSlice: async (req: CreateTimeSliceRequest): Promise<TimeSlice> => {
			await assertContainer(req.container);
			await assertTarget(req.target);
			await assertDaysNarrow(req.container, req.days);
			return repos.timeSlices.createFor(LOCAL_USER, {
				...req,
				archived: false,
				createdAt: core.nowIso()
			});
		},

		updateTimeSlice: async (id: string, patch: UpdateTimeSliceRequest): Promise<TimeSlice> => {
			const existing = await repos.timeSlices.get(LOCAL_USER, id);
			if (!existing) throw new Error('No such time slice');
			if (patch.container) await assertContainer(patch.container);
			if (patch.target) await assertTarget(patch.target);
			// Validate the RESULTING pair, never the half that happened to be sent.
			// `days` is nullable: `null` clears the narrowing, so it must NOT fall
			// back to the stored days the way an absent key does (see the API's
			// time-slices.service.ts for the failure that caused).
			await assertDaysNarrow(
				patch.container ?? existing.container,
				patch.days === null ? undefined : (patch.days ?? existing.days)
			);
			const updated = await repos.timeSlices.patch(LOCAL_USER, id, patch);
			if (!updated) throw new Error('No such time slice');
			return updated;
		},

		deleteTimeSlice: async (id: string): Promise<void> => {
			await repos.timeSlices.remove(LOCAL_USER, id);
		},

		/** Cascade a container's disappearance (a pursuit deleted, a commitment
		 *  dropped from the profile) — the row is unreachable without it. */
		removeSlicesForContainer: async (containerId: string): Promise<void> => {
			await repos.timeSlices.removeByContainer(LOCAL_USER, containerId);
		},

		/** Cascade a target's disappearance (a deleted project, step or todo). */
		removeSlicesForTarget: async (targetId: string): Promise<void> => {
			await repos.timeSlices.removeByTarget(LOCAL_USER, targetId);
		},

		// ── Cadences: recurring work that never becomes a step ────────────────

		getProjectCadences: async (projectId: string): Promise<ProjectCadence[]> => {
			if (!(await repos.projects.get(LOCAL_USER, projectId))) throw new Error('No such project');
			return repos.projectCadences.listByProject(LOCAL_USER, projectId);
		},

		addProjectCadence: async (
			projectId: string,
			req: CreateProjectCadenceRequest
		): Promise<ProjectCadence> => {
			if (!(await repos.projects.get(LOCAL_USER, projectId))) throw new Error('No such project');
			if (req.projectId !== projectId)
				throw new Error(
					"This belongs to a different project — try reopening the one you're editing."
				);
			assertCadenceWindow(req);
			return repos.projectCadences.createFor(LOCAL_USER, projectId, {
				title: req.title,
				recurrence: req.recurrence,
				...(req.from ? { from: req.from } : {}),
				...(req.to ? { to: req.to } : {}),
				archived: false,
				createdAt: core.nowIso()
			});
		},

		updateProjectCadence: async (
			projectId: string,
			cadenceId: string,
			patch: UpdateProjectCadenceRequest
		): Promise<ProjectCadence> => {
			const existing = await repos.projectCadences.get(LOCAL_USER, cadenceId);
			if (!existing || existing.projectId !== projectId) throw new Error('No such cadence');
			// The RESULTING window: a patch that moves only `to` can still put it
			// before a `from` that was already stored.
			assertCadenceWindow({ ...existing, ...patch });
			const updated = await repos.projectCadences.patch(LOCAL_USER, cadenceId, patch);
			if (!updated) throw new Error('No such cadence');
			return updated;
		},

		deleteProjectCadence: async (projectId: string, cadenceId: string): Promise<void> => {
			const existing = await repos.projectCadences.get(LOCAL_USER, cadenceId);
			if (!existing || existing.projectId !== projectId) return; // idempotent
			await repos.projectCadences.remove(LOCAL_USER, cadenceId);
		},

		removeCadencesForProject: async (projectId: string): Promise<void> => {
			await repos.projectCadences.removeByProject(LOCAL_USER, projectId);
		},

		// ── The ledger: what moved, and what it produced ──────────────────────

		getAchievements: async (subjectId?: string): Promise<Achievement[]> =>
			subjectId
				? repos.achievements.listBySubject(LOCAL_USER, subjectId)
				: repos.achievements.listByUser(LOCAL_USER),

		createAchievement: async (req: CreateAchievementRequest): Promise<Achievement> => {
			await assertSubject(req.subject);
			// Only `user` exists, which is the point — an achievement Pendi awarded
			// itself would be the tool taking credit for the person's work.
			return repos.achievements.createFor(LOCAL_USER, { ...req, source: 'user' });
		},

		updateAchievement: async (
			id: string,
			patch: UpdateAchievementRequest
		): Promise<Achievement> => {
			const updated = await repos.achievements.patch(LOCAL_USER, id, patch);
			if (!updated) throw new Error('No such achievement');
			return updated;
		},

		deleteAchievement: async (id: string): Promise<void> => {
			await repos.achievements.remove(LOCAL_USER, id);
		},

		getProgressEvents: async (opts: {
			subjectId?: string;
			from?: string;
			to?: string;
			limit?: number;
		}): Promise<ProgressEvent[]> =>
			opts.subjectId
				? repos.progressEvents.listBySubject(LOCAL_USER, opts.subjectId, opts.limit)
				: repos.progressEvents.listByUser(
						LOCAL_USER,
						{ ...(opts.from ? { from: opts.from } : {}), ...(opts.to ? { to: opts.to } : {}) },
						opts.limit
					),

		/** Record that a piece of pending work moved. `source` is a parameter
		 *  rather than a request field precisely so the payload cannot set it. */
		recordProgress: async (
			req: RecordProgressRequest,
			source: ProgressEvent['source'] = 'user'
		): Promise<ProgressEvent> => {
			await assertSubject(req.subject);
			return repos.progressEvents.appendFor(LOCAL_USER, {
				...req,
				at: req.at ?? core.nowIso(),
				source
			});
		},

		/** Mirror a write that already happened elsewhere. Swallows everything: a
		 *  ledger row records a change, it never gates one, so a failure here must
		 *  not roll back minutes the person actually logged. */
		mirrorProgress: async (event: Omit<ProgressEvent, 'id'>): Promise<void> => {
			try {
				await repos.progressEvents.appendFor(LOCAL_USER, event);
			} catch {
				/* best-effort — the authoritative write already landed */
			}
		},

		/** Cascade the ledger when its subject goes: both tables hang off the
		 *  same `subjectId`. */
		removeLedgerForSubject: async (subjectId: string): Promise<void> => {
			await Promise.all([
				repos.achievements.removeBySubject(LOCAL_USER, subjectId),
				repos.progressEvents.removeBySubject(LOCAL_USER, subjectId)
			]);
		}
	};
}

export type LocalCohesion = ReturnType<typeof makeLocalCohesion>;
