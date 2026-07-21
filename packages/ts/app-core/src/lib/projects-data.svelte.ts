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
	loaded = $state(false);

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
		} catch {
			/* the recommender simply sees no projects */
		} finally {
			// `finally`, not the end of the `try`: this flag is read as "the attempt
			// has settled", and a throwing fetch that left it false stranded the
			// achievements shelf on a pulsing skeleton forever instead of its empty
			// state — worst on the offline and on-device paths, where throwing is
			// the expected case rather than the rare one. `items` stays empty on
			// failure, so nothing downstream reads stale data as fresh.
			this.loaded = true;
		}
	};
}

export const projectsData = new ProjectsData();
