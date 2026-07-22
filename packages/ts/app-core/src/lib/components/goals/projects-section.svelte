<script lang="ts">
	/**
	 * Life › You › Cultivate — "Projects".
	 *
	 * `/projects` had zero doorways from Life: it was reachable only from the
	 * account menu, which is where settings live, not where a person's world
	 * lives. This is that doorway, in the established `LifeSection` grammar —
	 * collapsed by default, count pill, one `+ Add` in the header's actions slot
	 * — and it opens the same manual `ProjectEditor` the page does, so creating a
	 * project never requires leaving Life or asking Pendi.
	 *
	 * Deliberately a LIST, not a dashboard: no completion percentages, no "N
	 * active" badge on the tab, no ranking. Showing which projects exist is a
	 * fact about someone's week; turning the portfolio into a standing scoreboard
	 * is the thing docs/WELLBEING_EVIDENCE.md §4.4 forbids.
	 */
	import type { Project, ProjectDetail } from '@pendi/types';
	import { formatCalendarDate } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import { FolderKanban, Plus } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import EmptyState from '@pendi/ui/empty-state';
	import { effectiveShelf } from '@pendi/engine';
	import { projectsData } from '$lib/projects-data.svelte.js';
	import { lifeSignal, signalTouches } from '$lib/life-signal.svelte.js';
	import { consumeLifeIntent, lifeIntent } from '$lib/life-intent.svelte.js';
	import LifeSection from '$lib/components/life-section.svelte';
	import ProjectEditor from '$lib/components/projects/project-editor.svelte';

	let sectionOpen = $state(false);
	let editorOpen = $state(false);
	let editorProject = $state<Project | null>(null);

	const todayISO = today(getLocalTimeZone()).toString();
	/** What is in motion. A resting project keeps existing without being counted
	 *  at anyone — that is the point of a rest shelf. */
	const inMotion = $derived(
		projectsData.items.filter((li) => effectiveShelf(li.project, todayISO) === 'active')
	);

	onMount(() => {
		void projectsData.ensureLoaded();
	});

	// An AI-created project should appear here without a reload, the same way
	// every other Life anchor does.
	$effect(() => {
		void lifeSignal.version;
		if (signalTouches('project')) void projectsData.load();
	});

	// A chat card's "Edit in form" hands off to the manual editor. Projects live
	// on their own page, so the honest landing is that page with the project
	// expanded, rather than a half-editor with no steps around it.
	$effect(() => {
		// Wait for the attempt to SETTLE, then always consume. The consume is
		// one-shot, so resolving against an empty `items` permanently dismisses the
		// proposal and opens a blank create form — the failure this hand-off exists
		// to avoid.
		//
		// Gating on `loaded` (success) instead was worse than the bug it fixed: a
		// failed fetch left the intent sitting in the store for the rest of the
		// session, and ANY later successful load — an AI turn, a save, an accepted
		// invite — woke it, navigating the person somewhere or opening a create
		// modal by itself, long after the moment had passed. An action nobody just
		// asked for is worse than an action that failed. The siblings avoid this by
		// settling their own flag in a `finally`; same semantics, reached here
		// through the second flag.
		if (!lifeIntent.current || !projectsData.settled) return;
		const intent = consumeLifeIntent('project');
		if (!intent) return;
		if (!projectsData.loaded) {
			// Consumed so it cannot strand, and said out loud rather than silently
			// dropped or answered with an empty form that implies no such project.
			toast.error("Couldn't load your projects just now. Ask again in a moment.");
			return;
		}
		sectionOpen = true;
		// `label` first-class, not just `entityId`: the chat's preview card files
		// only a title, and it dismisses itself durably before handing over, so
		// falling through to an empty create form would lose the proposal AND show
		// a create form for a project that already exists.
		// Folded on BOTH sides, matching pursuits-section and commitments-editor.
		// A one-sided `=== label.trim()` is not the parity it looked like: the
		// agent echoes a title the person typed, and one different capital sent
		// the whole hand-off to the empty-form fallback.
		//
		// Exact first, THEN folded. Folding alone is strictly more permissive but
		// it changes which project wins on a case collision: with "Report" and
		// "REPORT" both present, the label "REPORT" resolved to "Report" — a
		// silent navigation to the wrong project, which is worse than the miss
		// this fold exists to fix. Exact-first keeps the fold as a fallback only.
		const raw = intent.label?.trim();
		const key = raw?.toLowerCase();
		const byLabel = raw
			? (projectsData.items.find((li) => li.project.title.trim() === raw) ??
				projectsData.items.find((li) => li.project.title.trim().toLowerCase() === key))
			: undefined;
		const id = intent.entityId ?? byLabel?.project.id;
		if (id) {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() is in the literal
			void goto(`${resolve('/projects')}?p=${encodeURIComponent(id)}`);
		} else {
			editorProject = null;
			editorOpen = true;
		}
	});

	function openCreate() {
		editorProject = null;
		editorOpen = true;
		sectionOpen = true;
	}

	async function onSaved(created: ProjectDetail | null) {
		await projectsData.load();
		if (created) {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() is in the literal
			void goto(`${resolve('/projects')}?p=${encodeURIComponent(created.project.id)}`);
		}
	}

	const summary = $derived(
		inMotion.length
			? inMotion
					.slice(0, 2)
					.map((li) => li.project.title)
					.join(', ')
			: undefined
	);
</script>

<LifeSection
	icon={FolderKanban}
	title="Projects"
	subtitle="Big things, broken into steps Pendi can find time for."
	count={inMotion.length || undefined}
	{summary}
	bind:open={sectionOpen}
>
	{#snippet actions()}
		<Button variant="outline" size="sm" class="h-8 text-xs" onclick={openCreate}>
			<Plus class="size-3.5" /> Add
		</Button>
	{/snippet}

	{#if !inMotion.length}
		<EmptyState
			icon={FolderKanban}
			title="Something you're building, studying for, or making?"
			description="Break it into steps with rough sizes and Pendi finds the time."
		>
			<Button size="sm" onclick={openCreate}>Start a project</Button>
		</EmptyState>
	{:else}
		<ul class="space-y-1">
			{#each inMotion as li (li.project.id)}
				<li>
					<a
						href="{resolve('/projects')}?p={encodeURIComponent(li.project.id)}"
						class="flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/40"
					>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-sm">{li.project.title}</span>
							<span class="block truncate text-xs text-muted-foreground">
								{li.stepsDone} of {li.stepsTotal} steps
								{#if li.project.targetDate}
									&nbsp;· due {formatCalendarDate(li.project.targetDate)}
								{/if}
							</span>
						</span>
					</a>
				</li>
			{/each}
		</ul>
		<div class="mt-2 px-2">
			<a
				href={resolve('/projects')}
				class="text-xs text-primary underline-offset-2 hover:underline"
			>
				Open Projects
			</a>
		</div>
	{/if}
</LifeSection>

<ProjectEditor bind:open={editorOpen} project={editorProject} {onSaved} />
