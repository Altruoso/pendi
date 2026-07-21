// The projects the fulfillment recommender and widgets read, owned by the app
// (the widgets package stays pure — it gets this threaded in via
// WidgetContext.projects). Mirrors todos-data.svelte.ts in shape. Loads the
// list plus the steps of ACTIVE projects only (the recommender needs steps to
// judge health; done/shelved projects never reach placement).
import type { Project, ProjectListItem, ProjectStep } from '@pendi/types';
import { api } from './api.js';

class ProjectsData {
	items = $state<ProjectListItem[]>([]);
	steps = $state<Record<string, ProjectStep[]>>({});
	/** The data is actually here, from a load that SUCCEEDED. Gates the retry
	 *  and anything that would act on `items` being authoritative. */
	loaded = $state(false);
	/**
	 * An attempt has finished, successfully or not. Gates SPINNERS, nothing else.
	 *
	 * Two flags because one was doing two contradictory jobs. Flipping `loaded`
	 * in a `finally` fixed a skeleton that span forever after a failed fetch, and
	 * broke something worse in the same move: `ensureLoaded` short-circuits on
	 * `loaded`, so a single failed bootstrap left `items` empty for the rest of
	 * the session with no path to a retry — on exactly the offline and on-device
	 * paths where throwing is the expected case, not the rare one.
	 *
	 * "The attempt settled" and "we have the data" are different questions. A
	 * spinner wants the first; a retry, and any code about to conclude something
	 * from an empty list, wants the second.
	 */
	settled = $state(false);

	/** Active project entities, the shape composeFulfillment wants. */
	get active(): Project[] {
		return this.items.filter((li) => li.project.status === 'active').map((li) => li.project);
	}

	/** The bootstrap fetch, shared by every surface that just wants the data to
	 *  exist. `loaded` only flips at the END of `load()`, so three sections
	 *  mounting together all passed a `!loaded` guard and each fired 1 + N
	 *  requests; this coalesces them into one.
	 *
	 *  Deliberately NOT applied to `load()` itself: that is the refetch a caller
	 *  runs right after a mutation, and handing it a request already in flight
	 *  would answer with data from before the change. */
	#bootstrap: Promise<void> | null = null;

	/** Load once. Resolves immediately when the data is already here. */
	ensureLoaded = async (): Promise<void> => {
		if (this.loaded) return;
		this.#bootstrap ??= this.load().finally(() => (this.#bootstrap = null));
		return this.#bootstrap;
	};

	/** Refetch the list + active projects' steps (non-critical, quiet). */
	load = async () => {
		try {
			this.items = await api.getProjects();
			const active = this.items.filter((li) => li.project.status === 'active');
			const details = await Promise.all(
				active.map((li) => api.getProject(li.project.id).catch(() => null))
			);
			const map: Record<string, ProjectStep[]> = {};
			for (const d of details) if (d) map[d.project.id] = d.steps;
			this.steps = map;
			// Only on success: this is what `ensureLoaded` retries against.
			this.loaded = true;
		} catch {
			/* the recommender simply sees no projects */
		} finally {
			// Always: a failed attempt is still a finished one, and a skeleton that
			// waits for a load that already failed never stops spinning.
			this.settled = true;
		}
	};
}

export const projectsData = new ProjectsData();
