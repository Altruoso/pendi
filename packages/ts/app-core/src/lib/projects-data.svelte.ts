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
			this.loaded = true;
		} catch {
			/* the recommender simply sees no projects */
		}
	};
}

export const projectsData = new ProjectsData();
