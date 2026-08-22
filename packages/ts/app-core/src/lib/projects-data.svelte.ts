// The projects the fulfillment recommender and widgets read, owned by the app —
// the widgets package stays pure and gets this threaded in through
// WidgetContext.projects. Only ACTIVE projects' steps are loaded: done and
// shelved ones never reach placement.
import type { Project, ProjectListItem, ProjectStep } from '@pendi/types';
import { api } from './api.js';

class ProjectsData {
	items = $state<ProjectListItem[]>([]);
	steps = $state<Record<string, ProjectStep[]>>({});
	/** From a load that SUCCEEDED. Gates the retry, and anything that would act on
	 *  `items` being authoritative. */
	loaded = $state(false);
	/**
	 * An attempt has finished, successfully or not. Gates SPINNERS, nothing else.
	 *
	 * "The attempt settled" and "we have the data" are different questions, and one
	 * flag cannot answer both: `ensureLoaded` short-circuits on `loaded`, so setting
	 * that in a `finally` leaves `items` empty for the rest of the session with no
	 * path to a retry — on exactly the offline and on-device paths where throwing is
	 * the expected case rather than the rare one.
	 */
	settled = $state(false);

	get active(): Project[] {
		return this.items.filter((li) => li.project.status === 'active').map((li) => li.project);
	}

	/** The bootstrap fetch, shared by every surface that just wants the data to
	 *  exist: `loaded` flips only at the END of `load()`, so sections mounting
	 *  together would each pass a `!loaded` guard and fire 1 + N requests.
	 *
	 *  Deliberately NOT applied to `load()` itself — that is the refetch a caller
	 *  runs right after a mutation, and handing it a request already in flight would
	 *  answer with data from before the change. */
	#bootstrap: Promise<void> | null = null;

	ensureLoaded = async (): Promise<void> => {
		if (this.loaded) return;
		this.#bootstrap ??= this.load().finally(() => (this.#bootstrap = null));
		return this.#bootstrap;
	};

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
			// A failed attempt is still a finished one, and a skeleton waiting on a load
			// that already failed never stops spinning.
			this.settled = true;
		}
	};
}

export const projectsData = new ProjectsData();
