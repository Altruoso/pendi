<script lang="ts">
	/** A comfort cue, never an alarm (docs/PROJECTS.md fever zones) — hence no reds
	 *  anywhere in the map below. */
	import type { ProjectHealth } from '@pendi/types';

	let { health }: { health: ProjectHealth } = $props();

	const CHIP: Record<ProjectHealth, { label: string; cls: string }> = {
		ahead: { label: 'Ahead', cls: 'bg-primary/10 text-primary' },
		'on-track': { label: 'On track', cls: 'bg-muted text-muted-foreground' },
		'at-risk': { label: 'Getting tight', cls: 'bg-amber-500/15 text-amber-600' },
		behind: { label: 'Needs a look', cls: 'bg-orange-500/15 text-orange-700 dark:text-orange-400' },
		done: { label: 'Done', cls: 'bg-primary/10 text-primary' }
	};
</script>

<span class={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${CHIP[health].cls}`}>
	{CHIP[health].label}
</span>
