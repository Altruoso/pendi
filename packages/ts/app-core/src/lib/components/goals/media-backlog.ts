// Backlog derivation shared by the Playlist section and the Continue rail:
// for each tracked series, which aired episodes/chapters are still unwatched.
// Pure over the media store's three lists so both surfaces stay in step.
import type { MediaKind, MediaRelease, TrackedMedia } from '@pendi/types';

export type BacklogEntry = {
	t: TrackedMedia;
	/** Episodes assumed released so far (capped at the known total). */
	aired: number;
	/** Ascending release numbers not yet marked watched. */
	unwatched: number[];
};

/** "Ep 10" / "Ch 112" → 10 / 112; null for unnumbered labels (movies…). */
const epNumOf = (label: string): number | null => {
	const m = /(?:ep|episode|ch|chapter)\.?\s*#?(\d+)/i.exec(label);
	return m ? Number(m[1]) : null;
};

export const unitOf = (kind: MediaKind): string =>
	kind === 'manga' || kind === 'webtoon' || kind === 'fiction' || kind === 'book' ? 'Ch' : 'Ep';

export function computeBacklog(
	tracked: TrackedMedia[],
	releases: MediaRelease[],
	pastReleases: MediaRelease[]
): BacklogEntry[] {
	const numsFor = (list: MediaRelease[], t: TrackedMedia) =>
		list
			.filter((r) => r.provider === t.provider && r.externalId === t.externalId)
			.map((r) => epNumOf(r.label))
			.filter((n): n is number => n !== null);
	const out: BacklogEntry[] = [];
	for (const t of tracked) {
		if (t.completedAt) continue;
		const epCount = t.meta?.episodes ?? null;
		const future = numsFor(releases, t);
		const past = numsFor(pastReleases, t);
		let aired: number;
		if (future.length) aired = Math.min(...future) - 1;
		else if (past.length) aired = Math.max(...past);
		else if (epCount)
			aired = epCount; // no schedule info → assume it's all out
		else aired = 0; // ongoing, unknown count, nothing synced yet
		if (epCount) aired = Math.min(aired, epCount);
		const watched = new Set(t.watchedEpisodes);
		const unwatched: number[] = [];
		for (let n = 1; n <= aired; n++) if (!watched.has(n)) unwatched.push(n);
		if (unwatched.length) out.push({ t, aired, unwatched });
	}
	return out.sort((a, b) => a.t.title.localeCompare(b.t.title));
}
