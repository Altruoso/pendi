import type {
	CreatePursuitRequest,
	DayOverride,
	FinishPushRequest,
	FinishPushResponse,
	GeneratedDayPlan,
	HealthSnapshot,
	LogPursuitProgressRequest,
	OnboardingProfile,
	PlanConflictDecision,
	Project,
	ProjectStep,
	Pursuit,
	PursuitLogEntry,
	SaveOverrideRequest,
	ScheduleUpdateRequest,
	ScheduleVersion,
	UpdatePursuitRequest
} from '@pendi/types';
import type { PendiRepositories, PursuitPatch } from '@pendi/data';

/** The one user of an embedded database. */
export const LOCAL_USER = 'local';

type Engine = typeof import('@pendi/engine');

/**
 * The on-device planning/pursuit logic shared by BOTH entry points — the api
 * adapter (`makeLocalApi`, the manual UI path) and the agent's `ToolCtx`
 * (`makeLocalToolCtx`, the BYOK chat path). Carving it out keeps the subtle
 * bits (override merge, finish-push composition, progress logging) in ONE
 * place so the two doors can never drift apart. Every method takes a `source`
 * where the server records provenance ('user' for the manual path, 'llm' for a
 * chat tool), defaulting to 'user'.
 */
export function makeLocalCore(repos: PendiRepositories, engine: Engine) {
	// The DEVICE's wall-clock date, never UTC: on-device the user's clock is
	// the system clock, and the UI requests plans for local dates — a UTC
	// anchor would disagree with it for hours every day off-meridian.
	const todayStr = () => engine.todayInTz();
	const nowIso = () => new Date().toISOString();

	async function currentVersion(date: string): Promise<ScheduleVersion | null> {
		const versions = await repos.schedules.listByUser(LOCAL_USER);
		return engine.resolveSchedule(versions, date);
	}

	/** Resolve (or lazily create) the schedule and expand one day, like the server. */
	async function planFor(
		profile: OnboardingProfile,
		date: string,
		health?: HealthSnapshot,
		nowMin?: number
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
		const own = await repos.overrides.byDate(LOCAL_USER, date);
		// Imported calendar events are this day's FIXED ANCHORS, exactly as on the
		// server (PlansService.generateForDate) — in-memory `add` overrides that
		// are never persisted, so they can never leak into an exported .ics.
		// Local mode is a first-class planning surface: an imported .ics has to
		// shape the day here too, or on-device import would be a read-only museum.
		//
		// `externalEventAnchors` is the SAME function the server calls, deliberately:
		// cross-source merging, provenance and the ceiling note are one behaviour, and
		// a second on-device implementation of it is a second thing to keep in step.
		const external = await repos.externalEvents
			.byUserAndDate(LOCAL_USER, date)
			.then(async (events) => {
				// A calendar the user switched off keeps its rows (re-enabling
				// costs no re-import) but stops shaping days — the per-day event
				// query keys only on (user, date), so the gate belongs here, the
				// same way PlansService does it on the server. The same read
				// carries each source's user-given NAME, which is what lets the
				// timeline say which calendar a block arrived from; deriving the
				// gate and the labels separately is how a name ends up on a source
				// the gate already dropped.
				const sourceNames = new Map(
					(await repos.calendarSources.listByUser(LOCAL_USER))
						.filter((s) => s.enabled !== false)
						.map((s) => [s.id, s.name] as const)
				);
				return engine.externalEventAnchors(events, {
					excludedUids: new Set(own.filter((o) => o.op === 'exclude').map((o) => o.uid)),
					enabledSourceIds: new Set(sourceNames.keys()),
					sourceNames,
					// "Yes, those two are the same meeting" has to reach the importer,
					// or the pair keeps rendering as two blocks after the user said it
					// was one — the answer would suppress the question and change
					// nothing they can see.
					mergedPairs: await mergedConflictKeys()
				});
			})
			.catch(() => ({ overrides: [] as DayOverride[], notes: [] as string[] }));
		const overrides = external.overrides.length ? [...own, ...external.overrides] : own;
		const nextDay = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
		const nextWakeOverride = engine.wakeOverrideOf(
			await repos.overrides.byDate(LOCAL_USER, nextDay).catch(() => [])
		);
		// Pursuits work fully offline: suggestion blocks + quota reports come
		// from the same engine code the server runs.
		const pursuits = await repos.pursuits.listByUser(LOCAL_USER).catch(() => []);
		// Active projects + their steps: the day mirrors the ideal timeline's
		// planned sessions, ahead of pursuit leisure (docs/PROJECTS.md) —
		// mirrors PlansService exactly.
		const projects = (
			await repos.projects.listByUser(LOCAL_USER).catch(() => [] as Project[])
		).filter((p) => p.status === 'active');
		const projectSteps: Record<string, ProjectStep[]> = {};
		if (projects.length) {
			for (const p of projects) projectSteps[p.id] = [];
			const steps = await repos.projectSteps
				.listByUser(LOCAL_USER)
				.catch(() => [] as ProjectStep[]);
			for (const s of steps) projectSteps[s.projectId]?.push(s);
		}
		const plan = engine.expandSchedule(version.blocks, profile, date, undefined, overrides, {
			health,
			nextWakeOverride,
			pursuits,
			projects,
			projectSteps,
			// The ideal timeline anchors at the real today, like the server.
			projectsRefDate: todayStr(),
			nowMin,
			// What the import pass had to say for itself (today: the ceiling
			// dropped events). A missing afternoon is owed an explanation
			// offline exactly as much as online.
			externalNotes: external.notes,
			// Same as the server: a duplicate the user settled as "two different
			// meetings" must stop hiding the double-booking underneath it.
			distinctPairs: await distinctConflictKeys()
		});
		return hideSettledConflicts(plan);
	}

	/**
	 * Drop the clashes this user has already answered — the on-device twin of
	 * `PlansService.hideSettledConflicts`, and the reason plan conflicts are not
	 * `serverOnly`: a local user generates their own days, so they find their own
	 * clashes and must be able to settle them. Gating resolution on connectivity
	 * would leave them staring at two blocks with no way to tell Pendi how the
	 * two relate.
	 *
	 * Same rules as the server, on purpose. Every resolution suppresses (all
	 * three are permanent statements about the PAIR, not about one morning);
	 * `undefined` in stays `undefined` out, because absent means "the pass did
	 * not run" and never "no conflicts"; a failed read suppresses nothing, since
	 * being re-asked is a nuisance and a hidden clash is a missed appointment.
	 *
	 * THIS function never touches `blocks` — it only decides what still gets
	 * asked. The one answer that does change the day is `merged`, and it acts
	 * upstream in the importer (see `mergedConflictKeys`), folding a pair the
	 * user identified as one meeting into one anchor spanning the UNION of what
	 * both calendars claim. That is not Pendi moving something it does not own:
	 * no busy minute is invented or dropped, and the fold is the user's own
	 * statement about their own calendars being honoured.
	 */
	/** The clashes answered `distinct` — "not the same meeting". Threaded into the
	 *  conflict pass so a settled duplicate stops suppressing the real
	 *  double-booking underneath it. Fails open to empty. */
	async function distinctConflictKeys(): Promise<Set<string>> {
		const answered = await repos.planConflictDecisions
			.byUser(LOCAL_USER)
			.catch(() => [] as PlanConflictDecision[]);
		return new Set(answered.filter((d) => d.resolution === 'distinct').map((d) => d.key));
	}

	/** The clashes answered `merged`, for the importer to fold. Fails open to an
	 *  empty set: nothing folds, which shows a duplicate that could have been
	 *  tidied — better than a read error making a real commitment vanish. */
	async function mergedConflictKeys(): Promise<Set<string>> {
		const answered = await repos.planConflictDecisions
			.byUser(LOCAL_USER)
			.catch(() => [] as PlanConflictDecision[]);
		return new Set(answered.filter((d) => d.resolution === 'merged').map((d) => d.key));
	}

	async function hideSettledConflicts(plan: GeneratedDayPlan): Promise<GeneratedDayPlan> {
		const conflicts = plan.conflicts;
		if (!conflicts?.length) return plan;
		const answered = await repos.planConflictDecisions
			.byUser(LOCAL_USER)
			.catch(() => [] as PlanConflictDecision[]);
		if (!answered.length) return plan;
		// `PlanConflictDecision.key` IS the `PlanConflict.id` being answered, so
		// this is a plain lookup rather than a second derivation of the identity.
		const settled = new Set(answered.map((d) => d.key));
		const remaining = conflicts.filter((c) => !settled.has(c.id));
		return remaining.length === conflicts.length ? plan : { ...plan, conflicts: remaining };
	}

	async function requireProfile(): Promise<OnboardingProfile> {
		const profile = await repos.profiles.get(LOCAL_USER);
		if (!profile) throw new Error('No local profile yet');
		return profile;
	}

	/**
	 * Mirror the server: patches MERGE into the day's existing override (marking
	 * a moved block done must not un-move it); a null value clears that key; an
	 * empty modify removes the override entirely. Returns the upserted override
	 * (or the input echo when it cleared — callers that need a value, like the
	 * chat tool port, never read the cleared case).
	 *
	 * Also mirrors the server's imported-anchor rule: an `extcal-` uid never gets
	 * a persisted `add` (its add is in-memory, and a stored one would duplicate
	 * the block on the day forever), so a this-day edit lands as the `modify`
	 * that `expandSchedule` layers onto it.
	 */
	async function saveOverride(
		input: SaveOverrideRequest,
		source: 'user' | 'llm' = 'user'
	): Promise<DayOverride> {
		let op = engine.isExternalEventUid(input.uid) && input.op === 'add' ? 'modify' : input.op;
		let patch = input.patch;
		if (op === 'modify' || op === 'add') {
			const existing = (await repos.overrides.byDate(LOCAL_USER, input.date)).find(
				(o) => o.uid === input.uid && o.op !== 'exclude'
			);
			if (existing) {
				op = existing.op === 'add' ? 'add' : op;
				patch = { ...existing.patch, ...input.patch };
			}
			patch = Object.fromEntries(
				Object.entries(patch ?? {}).filter(([, v]) => v != null)
			) as DayOverride['patch'];
			if (op === 'modify' && Object.keys(patch ?? {}).length === 0) {
				await repos.overrides.remove(LOCAL_USER, input.date, input.uid).catch(() => {});
				return {
					id: `${input.date}:${input.uid}`,
					date: input.date,
					uid: input.uid,
					op: 'exclude',
					source,
					createdAt: nowIso()
				};
			}
		}
		const override: DayOverride = {
			id: `${input.date}:${input.uid}`,
			date: input.date,
			uid: input.uid,
			op,
			patch,
			source,
			createdAt: nowIso()
		};
		await repos.overrides.upsert(LOCAL_USER, override);
		return override;
	}

	/** Imported calendar anchors have no stored row to delete, so taking one off
	 *  the day is an `exclude` — the only thing `externalEventAnchors` reads. */
	async function removeOverride(date: string, uid: string): Promise<void> {
		if (engine.isExternalEventUid(uid)) {
			// Bidirectional, exactly as on the server. An imported event has no
			// stored row to delete, so hiding it can only be recorded as an
			// `exclude` — and if one is already there the caller is UNDOING the
			// hide, where re-upserting would silently re-affirm it. Deleting the
			// exclusion is the only un-hide an imported event can have.
			const excluded = await repos.overrides
				.byDate(LOCAL_USER, date)
				.then((rows) => rows.some((o) => o.uid === uid && o.op === 'exclude'))
				.catch(() => false);
			if (excluded) {
				await repos.overrides.remove(LOCAL_USER, date, uid);
			} else {
				await repos.overrides.upsert(LOCAL_USER, {
					id: `${date}:${uid}`,
					date,
					uid,
					op: 'exclude',
					source: 'user',
					createdAt: nowIso()
				});
			}
			return;
		}
		await repos.overrides.remove(LOCAL_USER, date, uid);
	}

	async function getSchedule(date?: string): Promise<ScheduleVersion> {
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
			source: 'profile',
			createdAt: nowIso()
		};
	}

	async function updateSchedule(input: ScheduleUpdateRequest): Promise<ScheduleVersion> {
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
	}

	// ── Covers (a LINK to an image library item) — the on-device twin of the
	// hosted LibraryService.withCover: the item's inline bytes serve as a
	// data: url in the imageUrl slot; a dangling link falls back to provider
	// art; unlinking never touches the item (it is the user's asset).
	async function coverDataUrl(itemId: string): Promise<string | undefined> {
		const row = await repos.library.byId(itemId).catch(() => null);
		if (!row || row.user !== LOCAL_USER || row.kind !== 'media') return undefined;
		if (!row.blobData || !row.mimeType.startsWith('image/')) return undefined;
		return `data:${row.mimeType};base64,${row.blobData}`;
	}

	async function withCover<T extends { coverItemId?: string; imageUrl?: string }>(
		row: T
	): Promise<T> {
		if (!row.coverItemId) return row;
		const url = await coverDataUrl(row.coverItemId);
		return url ? { ...row, imageUrl: url } : row;
	}

	/** Can this item back a cover link? Mirrors hosted canLinkAsCover. */
	async function canLinkAsCover(itemId: string): Promise<boolean> {
		return (await coverDataUrl(itemId)) != null;
	}

	async function createPursuit(input: CreatePursuitRequest): Promise<Pursuit> {
		const now = nowIso();
		// Endowed progress is recorded as an explicit log entry, not a silent
		// starting number, so it can be corrected and audited like any other.
		const endowed: PursuitLogEntry | undefined =
			input.progress.current > 0
				? {
						at: now,
						delta: input.progress.current,
						note: 'credited at creation',
						source: 'media-sync' as const
					}
				: undefined;
		const created = await repos.pursuits.createFor(LOCAL_USER, {
			...input,
			nature: input.nature?.length ? input.nature : engine.natureDefaultsForKind(input.kind),
			status: 'active',
			log: endowed ? [endowed] : [],
			createdAt: now
		});
		// …and into the one ledger, exactly as the hosted PursuitsService does —
		// otherwise a promoted pursuit's ledger opens at zero while its own log
		// opens at six episodes (issue #180).
		if (endowed) {
			try {
				await repos.progressEvents.appendFor(LOCAL_USER, {
					at: endowed.at,
					subject: { kind: 'pursuit', id: created.id },
					delta: endowed.delta,
					unit: created.progress.unit,
					...(endowed.note ? { note: endowed.note } : {}),
					source: endowed.source
				});
			} catch {
				/* best-effort — the authoritative write already landed */
			}
		}
		return created;
	}

	async function logPursuitProgress(
		id: string,
		input: LogPursuitProgressRequest,
		source: PursuitLogEntry['source'] = 'user'
	): Promise<Pursuit> {
		const pursuit = await repos.pursuits.get(LOCAL_USER, id);
		if (!pursuit) throw new Error('No such pursuit');
		// Same rule as the server's PursuitsService: a media-linked pursuit
		// logs against its honest finish line, so a machine-aimed open-run
		// total (the cour count) can be caught up to but never completed at.
		// A total re-aimed in THIS request is the user's own word, so the
		// heuristic stands down for it, exactly like hosted.
		const linkedMeta =
			input.total == null && pursuit.mediaId
				? (await repos.trackedMedia.listByUser(LOCAL_USER)).find((m) => m.id === pursuit.mediaId)
						?.meta
				: undefined;
		const delta = input.delta ?? (input.current ?? 0) - pursuit.progress.current;
		const next = engine.applyProgressLogWithMedia(
			pursuit,
			{
				at: nowIso(),
				delta,
				note: input.note,
				source
			},
			linkedMeta
		);
		const updated = await repos.pursuits.patch(LOCAL_USER, id, {
			progress: next.progress,
			log: next.log,
			status: next.status,
			...(next.completedAt ? { completedAt: next.completedAt } : {})
		});
		if (!updated) throw new Error('No such pursuit');
		// Mirror into the one ledger (issue #180), exactly as the hosted
		// PursuitsService does. `pursuit.log` stays authoritative and capped at
		// 100; the `progress_event` row is the uncapped, addressable copy. A
		// reader takes ONE of the two, never both, or every minute counts twice.
		// Best-effort: a ledger row records a change, it never gates one.
		if (delta) {
			try {
				await repos.progressEvents.appendFor(LOCAL_USER, {
					at: next.log[next.log.length - 1]?.at ?? nowIso(),
					subject: { kind: 'pursuit', id },
					delta,
					// The pursuit's OWN unit — hours and minutes both live in that
					// table and differ by 60, which is why the unit is stored.
					unit: next.progress.unit,
					...(input.note ? { note: input.note } : {}),
					source
				});
			} catch {
				/* best-effort — the authoritative write already landed */
			}
		}
		if (pursuit.completedAt && !next.completedAt) {
			await repos.pursuits.clearCompletion(LOCAL_USER, id);
			return withCover({ ...updated, completedAt: undefined });
		}
		return withCover(updated);
	}

	/**
	 * Patch a pursuit — the shared status/appeal door for both entry points
	 * (manual api + chat tools), mirroring the server's PursuitsService.update:
	 * a transition INTO done stamps `completedAt`, a transition out clears it.
	 */
	async function updatePursuit(id: string, patch: UpdatePursuitRequest): Promise<Pursuit> {
		const existing = await repos.pursuits.get(LOCAL_USER, id);
		if (!existing) throw new Error('No such pursuit');
		// `PursuitPatch`, not `Partial<Pursuit>`: a `null` targetDate /
		// linkedGoalLabel / appeal is the person taking it off, and narrowing it
		// here would drop the clear on this runtime only — the one place a
		// divergence between hosted and on-device is hardest to notice.
		const data: PursuitPatch = { ...patch };
		// While a custom cover overrides the display, the served `imageUrl` is
		// derived (the linked item's data url) — an edit round-tripping the form
		// must not overwrite the stored provider art with it. Same guard as hosted.
		if (existing.coverItemId != null) delete data.imageUrl;
		const updated = await repos.pursuits.patch(LOCAL_USER, id, {
			...data,
			...(patch.status === 'done' && existing.status !== 'done' ? { completedAt: nowIso() } : {})
		});
		if (!updated) throw new Error('No such pursuit');
		if (patch.status && patch.status !== 'done' && existing.completedAt) {
			await repos.pursuits.clearCompletion(LOCAL_USER, id);
			return withCover({ ...updated, completedAt: undefined });
		}
		return withCover(updated);
	}

	async function planFinishPush(
		id: string,
		input: FinishPushRequest,
		source: 'user' | 'llm' = 'user'
	): Promise<FinishPushResponse> {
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
			source,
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
	}

	async function cancelFinishPush(id: string): Promise<void> {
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
	}

	return {
		todayStr,
		nowIso,
		currentVersion,
		planFor,
		requireProfile,
		saveOverride,
		removeOverride,
		getSchedule,
		updateSchedule,
		createPursuit,
		logPursuitProgress,
		updatePursuit,
		planFinishPush,
		cancelFinishPush,
		withCover,
		canLinkAsCover
	};
}

export type LocalCore = ReturnType<typeof makeLocalCore>;
