<script lang="ts">
	// Life › You "Trackers" — the one place to manage every tracker (and the reusable
	// groups that aggregated trackers fold over). A tracker is a surface over a signal
	// (self-logged, drawn from your activity, or ingested); here you create, edit and
	// delete them without needing a dashboard placement. Editing reuses the widget's
	// own tracker editor in `manage` mode (no view/span chrome) and the group manager,
	// both fed a small ctx wired straight to the shared tracker store.
	import { Button } from '@pendi/ui/button';
	import { BarChart3, Plus, Pencil, Trash2, Users } from '@lucide/svelte';
	import { TrackerConfig, GroupManager, type TrackerCtx } from '@pendi/widgets';
	import type { Tracker } from '@pendi/types';
	import { trackerState } from '$lib/tracker-state.svelte.js';
	import { api } from '$lib/api.js';
	import LifeSection from '$lib/components/life-section.svelte';

	let sectionOpen = $state(false);
	let editorOpen = $state(false);
	let editingId = $state<string | undefined>(undefined);
	let groupsOpen = $state(false);

	// The reactive list of the user's trackers (undefined while first loading).
	const trackers = $derived(trackerState.list());

	// A minimal WidgetContext exposing only the tracker ports the editor + group
	// manager read — wired to the same singletons today.svelte uses for the board.
	const ctx: TrackerCtx = {
		resolveTracker: (id) => trackerState.resolve(id),
		listTrackers: () => trackerState.list(),
		createTracker: (input) => trackerState.create(input),
		updateTracker: (id, patch) => trackerState.updateMeta(id, patch),
		deleteTracker: (id) => trackerState.remove(id),
		getTrackerSeries: (id, from, to) => trackerState.series(id, from, to),
		listTrackerSignals: () => api.listTrackerSignals(),
		listSignalRefs: (system) => trackerState.signalRefs(system),
		listTrackerGroups: () => trackerState.groups(),
		createTrackerGroup: (input) => trackerState.createGroup(input),
		updateTrackerGroup: (id, patch) => trackerState.updateGroup(id, patch),
		deleteTrackerGroup: (id) => trackerState.removeGroup(id)
	};

	function sourceLabel(t: Tracker): string {
		const unit = t.unit ? ` · ${t.unit}` : '';
		if (t.source === 'manual') return `You log it${unit}`;
		if (t.source === 'external') return `Fed externally${unit}`;
		// derived — note when it folds many sources / a group (an "aggregated" tracker).
		const spec = t.signal;
		const many = spec?.groupId || (spec?.sources?.length ?? 0) > 1;
		return `From your activity${many ? ' · combined' : ''}${unit}`;
	}

	function openCreate() {
		editingId = undefined;
		editorOpen = true;
	}
	function openEdit(id: string) {
		editingId = id;
		editorOpen = true;
	}
</script>

<LifeSection
	icon={BarChart3}
	title="Trackers"
	subtitle="Surfaces over what you do — logged by hand or drawn from your activity. Fold several together with a group."
	count={trackers?.length}
	bind:open={sectionOpen}
>
	{#snippet actions()}
		<div class="flex items-center gap-1.5">
			<Button variant="ghost" size="sm" onclick={() => (groupsOpen = true)}>
				<Users class="size-4" /> Groups
			</Button>
			<Button variant="outline" size="sm" onclick={openCreate}>
				<Plus class="size-4" /> Add
			</Button>
		</div>
	{/snippet}

	{#if trackers === undefined}
		<div class="space-y-2">
			<div class="h-14 animate-pulse rounded-xl bg-muted"></div>
			<div class="h-14 animate-pulse rounded-xl bg-muted"></div>
		</div>
	{:else if trackers.length}
		<div class="space-y-2">
			{#each trackers as t (t.id)}
				<div class="flex items-center gap-2.5 rounded-xl border p-3">
					<span class="text-lg leading-none">{t.emoji ?? '📊'}</span>
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm font-medium">{t.name}</p>
						<p class="truncate text-xs text-muted-foreground">{sourceLabel(t)}</p>
					</div>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						class="shrink-0 text-muted-foreground hover:text-foreground"
						aria-label="Edit {t.name}"
						onclick={() => openEdit(t.id)}
					>
						<Pencil class="size-4" />
					</Button>
				</div>
			{/each}
		</div>
	{:else}
		<div class="rounded-xl border border-dashed p-6 text-center">
			<BarChart3 class="mx-auto size-6 text-muted-foreground" />
			<p class="mt-2 text-sm text-muted-foreground">
				No trackers yet. Add one to watch something each day — a habit you log, episodes you watch,
				time on a project — or fold a few together into one.
			</p>
		</div>
	{/if}
</LifeSection>

<TrackerConfig bind:open={editorOpen} {ctx} trackerId={editingId} manage />
<GroupManager bind:open={groupsOpen} {ctx} />
