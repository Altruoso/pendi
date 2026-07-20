import type {
	CreatePursuitRequest,
	DayOverride,
	FinishPushRequest,
	FinishPushResponse,
	GeneratedDayPlan,
	HealthSnapshot,
	LogPursuitProgressRequest,
	OnboardingProfile,
	Project,
	ProjectStep,
	Pursuit,
	PursuitLogEntry,
	SaveOverrideRequest,
	ScheduleUpdateRequest,
	ScheduleVersion,
	UpdatePursuitRequest
} from '@pendi/types';
import { COVER_ART_MAX_BYTES, COVER_ART_MIME } from '@pendi/types';
import type { PendiRepositories } from '@pendi/data';

/** The one user of an embedded database. */
export const LOCAL_USER = 'local';

/**
 * On-device custom covers (pursuits + tracked media): no S3, so `imageKey`
 * holds the image itself as an inline `data:` url — the same inline-base64
 * pattern the local avatar and Showcase library use. This resolves the
 * override at read: the data url is served AS `imageUrl` (every rendering
 * surface keeps working unchanged) while the stored provider url stays
 * untouched underneath, so clearing the key reverts to provider art —
 * byte-for-byte the hosted wire rule, minus the presigning.
 */
export const withLocalCover = <T extends { imageKey?: string; imageUrl?: string }>(row: T): T =>
	row.imageKey?.startsWith('data:image/') ? { ...row, imageUrl: row.imageKey } : row;

/** Validate a picked cover and inline it as a `data:` url (the local
 *  `imageKey`). Same type/size limits the hosted presign enforces. */
export async function inlineCoverData(file: Blob): Promise<string> {
	const mime = file.type.split(';')[0].trim().toLowerCase();
	if (!(COVER_ART_MIME as readonly string[]).includes(mime)) {
		throw new Error('A cover must be a PNG, JPEG, WebP or GIF image');
	}
	if (file.size > COVER_ART_MAX_BYTES) {
		throw new Error('Image must be 5 MB or smaller');
	}
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(reader.error ?? new Error('Could not read that image'));
		reader.onload = () => resolve(String(reader.result));
		reader.readAsDataURL(file);
	});
}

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
		return engine.expandSchedule(version.blocks, profile, date, undefined, overrides, {
			health,
			nextWakeOverride,
			pursuits,
			projects,
			projectSteps,
			// The ideal timeline anchors at the real today, like the server.
			projectsRefDate: todayStr()
		});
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
	 */
	async function saveOverride(
		input: SaveOverrideRequest,
		source: 'user' | 'llm' = 'user'
	): Promise<DayOverride> {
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

	async function removeOverride(date: string, uid: string): Promise<void> {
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

	function createPursuit(input: CreatePursuitRequest): Promise<Pursuit> {
		return repos.pursuits.createFor(LOCAL_USER, {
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
		});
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
		if (pursuit.completedAt && !next.completedAt) {
			await repos.pursuits.clearCompletion(LOCAL_USER, id);
			return withLocalCover({ ...updated, completedAt: undefined });
		}
		return withLocalCover(updated);
	}

	/**
	 * Patch a pursuit — the shared status/appeal door for both entry points
	 * (manual api + chat tools), mirroring the server's PursuitsService.update:
	 * a transition INTO done stamps `completedAt`, a transition out clears it.
	 */
	async function updatePursuit(id: string, patch: UpdatePursuitRequest): Promise<Pursuit> {
		const existing = await repos.pursuits.get(LOCAL_USER, id);
		if (!existing) throw new Error('No such pursuit');
		const data: Partial<Omit<Pursuit, 'id'>> = { ...patch };
		// While a custom cover overrides the display, the served `imageUrl` is
		// derived (the inline data url) — an edit round-tripping the form must
		// not overwrite the stored provider art with it. Same guard as hosted.
		if (existing.imageKey != null) delete data.imageUrl;
		const updated = await repos.pursuits.patch(LOCAL_USER, id, {
			...data,
			...(patch.status === 'done' && existing.status !== 'done' ? { completedAt: nowIso() } : {})
		});
		if (!updated) throw new Error('No such pursuit');
		if (patch.status && patch.status !== 'done' && existing.completedAt) {
			await repos.pursuits.clearCompletion(LOCAL_USER, id);
			return withLocalCover({ ...updated, completedAt: undefined });
		}
		return withLocalCover(updated);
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
		cancelFinishPush
	};
}

export type LocalCore = ReturnType<typeof makeLocalCore>;
