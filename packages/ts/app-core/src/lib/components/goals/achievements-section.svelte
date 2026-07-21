<script lang="ts">
	/**
	 * Life › You › Cultivate — "What you've made".
	 *
	 * The ledger of what a practice PRODUCED, and the manual door to it. An
	 * `Achievement` is the answer to the deliberate-practice critique: accumulated
	 * hours explain about 5% of performance variance, while a well-defined
	 * completed unit is what the literature actually means by practice that works
	 * (docs/GOALS.md, "One ledger"). So this surface shows the things, and the
	 * things are written by the person's own hand.
	 *
	 * Three rules shape everything here:
	 *
	 * 1. **No effort figure, ever.** `Achievement` carries none on purpose: minute
	 *    deltas live in `progress_event` against the same subject, and a total
	 *    stored beside a title is one groupBy away from ranking practices by hours
	 *    spent — the standing scoreboard §4.4 forbids, built from the metric §2
	 *    calls least informative.
	 * 2. **`mayShowTally` decides whether a number may appear at all.** Owed time
	 *    yes; leisure, unstated and subject-gone all no. The register is projected
	 *    onto each row as an `AchievementView` so no surface has to re-fetch a
	 *    subject to learn what it may display.
	 * 3. **The section itself carries no count.** A running total across every
	 *    practice a person keeps is precisely the cross-subject score the evidence
	 *    rules out, and `LifeSection`'s count pill is optional for that reason.
	 */
	import type {
		Achievement,
		AchievementView,
		NatureTag,
		Project,
		Pursuit,
		ProgressSubject
	} from '@pendi/types';
	import { formatCalendarDate, mayShowTally } from '@pendi/types';
	import { onMount } from 'svelte';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import { Award, Pencil, Plus, Trash2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Textarea } from '@pendi/ui/textarea';
	import * as Select from '@pendi/ui/select';
	import DateField from '@pendi/ui/date-field';
	import EmptyState from '@pendi/ui/empty-state';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { api } from '$lib/api.js';
	import { projectsData } from '$lib/projects-data.svelte.js';
	import LifeSection from '$lib/components/life-section.svelte';

	let { pursuits = [] }: { pursuits?: Pursuit[] } = $props();

	let sectionOpen = $state(false);
	let loaded = $state(false);
	let rows = $state<Achievement[]>([]);

	const tz = getLocalTimeZone();
	const todayISO = today(tz).toString();

	onMount(() => {
		void load();
		if (!projectsData.loaded) void projectsData.load();
	});

	async function load() {
		try {
			rows = await api.getAchievements();
		} catch {
			/* an empty shelf is the honest fallback; nothing here is load-bearing */
		} finally {
			loaded = true;
		}
	}

	// ── Subjects ────────────────────────────────────────────────────────────
	// What a completion can belong to. Only the long-lived things a person
	// actually keeps are offered: a practice or a project. A to-do is already
	// finished by being ticked, and offering it would turn a chore list into a
	// trophy cabinet.
	interface SubjectOption {
		key: string;
		subject: ProgressSubject;
		label: string;
		natures?: NatureTag[];
	}
	const projectsById = $derived(
		new Map(projectsData.items.map((li) => [li.project.id, li.project] as [string, Project]))
	);
	const pursuitsById = $derived(new Map(pursuits.map((p) => [p.id, p] as [string, Pursuit])));
	const subjectOptions = $derived<SubjectOption[]>([
		...pursuits.map((p) => ({
			key: `pursuit:${p.id}`,
			subject: { kind: 'pursuit' as const, id: p.id },
			label: p.title,
			natures: p.nature
		})),
		...projectsData.items.map((li) => ({
			key: `project:${li.project.id}`,
			subject: { kind: 'project' as const, id: li.project.id },
			label: li.project.title,
			natures: li.project.nature
		}))
	]);

	/** The subject's declared register, projected onto the row.
	 *
	 *  Absent when the subject is gone — a shelved practice deletes nothing, but a
	 *  deleted one leaves its achievements behind by design, and the honest
	 *  reading of an absent register is "show no number", not "guess". */
	function naturesOf(subject: ProgressSubject): NatureTag[] | undefined {
		if (subject.kind === 'pursuit') return pursuitsById.get(subject.id)?.nature;
		if (subject.kind === 'project') return projectsById.get(subject.id)?.nature;
		// A step's register is its project's; the id is the step's, so the parent
		// is found through the loaded step map rather than by string surgery.
		if (subject.kind === 'project-step') {
			for (const [projectId, steps] of Object.entries(projectsData.steps)) {
				if (steps.some((s) => s.id === subject.id)) return projectsById.get(projectId)?.nature;
			}
		}
		return undefined;
	}
	function nameOf(subject: ProgressSubject): string {
		if (subject.kind === 'pursuit')
			return pursuitsById.get(subject.id)?.title ?? 'Something you kept';
		if (subject.kind === 'project') return projectsById.get(subject.id)?.title ?? 'A project';
		if (subject.kind === 'project-step') {
			for (const steps of Object.values(projectsData.steps)) {
				const hit = steps.find((s) => s.id === subject.id);
				if (hit) return hit.title;
			}
			return 'A step';
		}
		return 'Something you did';
	}

	/** Rows grouped under the thing they came out of, newest first inside each
	 *  group and the most recently added group first. */
	interface Shelf {
		key: string;
		name: string;
		/** The projected read shape — never a bare row, so the register travels
		 *  with the thing it governs. */
		views: AchievementView[];
		mayCount: boolean;
	}
	const shelves = $derived.by(() => {
		// A plain object rather than a Map: this is a local accumulator inside a
		// derivation, never reactive state, and the repo's lint rule (rightly)
		// cannot tell the two apart.
		const byKey: Record<string, Shelf> = {};
		const sorted = [...rows].sort((a, b) => b.completedAt.localeCompare(a.completedAt));
		for (const row of sorted) {
			const key = `${row.subject.kind}:${row.subject.id}`;
			const view: AchievementView = { row, natures: naturesOf(row.subject) };
			const shelf = byKey[key];
			if (shelf) {
				shelf.views.push(view);
				continue;
			}
			byKey[key] = {
				key,
				name: nameOf(row.subject),
				views: [view],
				// One decision per shelf, taken from the shared rule rather than
				// re-derived here. Every row on a shelf shares a subject, so they
				// share an answer.
				mayCount: mayShowTally(view)
			};
		}
		return Object.values(byKey);
	});

	// ── The form ────────────────────────────────────────────────────────────
	let editorOpen = $state(false);
	let editing = $state<Achievement | null>(null);
	let draftTitle = $state('');
	let draftSubject = $state('');
	let draftDate = $state(todayISO);
	let draftNote = $state('');
	let saving = $state(false);
	let confirmRemove = $state<Achievement | null>(null);
	let confirmOpen = $state(false);

	const draftSubjectLabel = $derived(
		subjectOptions.find((o) => o.key === draftSubject)?.label ?? 'Pick one'
	);

	function openCreate() {
		editing = null;
		draftTitle = '';
		draftSubject = subjectOptions[0]?.key ?? '';
		draftDate = todayISO;
		draftNote = '';
		editorOpen = true;
		sectionOpen = true;
	}
	function openEdit(row: Achievement) {
		editing = row;
		draftTitle = row.title;
		draftSubject = `${row.subject.kind}:${row.subject.id}`;
		draftDate = row.completedAt.slice(0, 10);
		draftNote = row.note ?? '';
		editorOpen = true;
	}

	async function save() {
		if (!draftTitle.trim() || saving) return;
		saving = true;
		try {
			if (editing) {
				// Only the wording and the note are editable: what happened and when
				// are the record, and correcting those is a delete plus a create.
				const updated = await api.updateAchievement(editing.id, {
					title: draftTitle.trim(),
					note: draftNote.trim() || undefined
				});
				rows = rows.map((r) => (r.id === updated.id ? updated : r));
			} else {
				const option = subjectOptions.find((o) => o.key === draftSubject);
				if (!option) return;
				const created = await api.createAchievement({
					subject: option.subject,
					title: draftTitle.trim(),
					// Local midday keeps the stored instant on the day the person picked,
					// whichever side of UTC they live on.
					completedAt: new Date(`${draftDate}T12:00:00`).toISOString(),
					note: draftNote.trim() || undefined
				});
				rows = [created, ...rows];
			}
			editorOpen = false;
		} catch (e) {
			toast.error("Couldn't save that just now.", {
				description: e instanceof Error ? e.message : undefined
			});
		} finally {
			saving = false;
		}
	}

	function askRemove(row: Achievement) {
		confirmRemove = row;
		confirmOpen = true;
	}
	async function remove() {
		const row = confirmRemove;
		if (!row) return;
		confirmRemove = null;
		try {
			await api.deleteAchievement(row.id);
			rows = rows.filter((r) => r.id !== row.id);
		} catch {
			toast.error("Couldn't remove that just now.");
		}
	}
</script>

<LifeSection
	icon={Award}
	title="What you've made"
	subtitle="The things a practice actually produced. Not hours, and never a score."
	bind:open={sectionOpen}
>
	{#snippet actions()}
		<Button
			variant="outline"
			size="sm"
			class="h-8 text-xs"
			onclick={openCreate}
			disabled={!subjectOptions.length}
		>
			<Plus class="size-3.5" /> Add
		</Button>
	{/snippet}

	{#if !loaded}
		<div class="h-16 animate-pulse rounded-xl bg-muted" aria-hidden="true"></div>
	{:else if !subjectOptions.length}
		<EmptyState
			icon={Award}
			title="Nothing to keep a record for yet."
			description="Start a practice or a project and whatever it produces can live here."
		/>
	{:else if !rows.length}
		<EmptyState
			icon={Award}
			title="Made something? Write it down."
			description="A finished piece, a passed grade, a song you can play through. The thing itself, in your own words."
		>
			<Button size="sm" onclick={openCreate}>Add the first one</Button>
		</EmptyState>
	{:else}
		<div class="space-y-4">
			{#each shelves as shelf (shelf.key)}
				<div>
					<div class="flex items-baseline gap-2 px-1">
						<h4 class="min-w-0 truncate text-sm font-medium">{shelf.name}</h4>
						{#if shelf.mayCount}
							<!-- A number here only where the person declared this owed time.
							     On anything they do for its own sake the list IS the answer. -->
							<span class="shrink-0 text-[11px] text-muted-foreground tabular-nums">
								{shelf.views.length === 1 ? '1 made' : `${shelf.views.length} made`}
							</span>
						{/if}
					</div>
					<ul class="mt-1 space-y-1">
						{#each shelf.views as view (view.row.id)}
							{@const row = view.row}
							<li class="group flex items-start gap-2 rounded-lg px-1 py-1.5 hover:bg-muted/40">
								<Award class="mt-0.5 size-4 shrink-0 text-primary" />
								<span class="min-w-0 flex-1">
									<span class="block text-sm">{row.title}</span>
									<span class="block text-[11px] text-muted-foreground">
										{formatCalendarDate(row.completedAt)}
										{#if row.note}&nbsp;· {row.note}{/if}
									</span>
								</span>
								<button
									type="button"
									class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted focus-visible:opacity-100"
									aria-label="Edit {row.title}"
									onclick={() => openEdit(row)}
								>
									<Pencil class="size-3.5" />
								</button>
								<button
									type="button"
									class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted hover:text-destructive focus-visible:opacity-100"
									aria-label="Remove {row.title}"
									onclick={() => askRemove(row)}
								>
									<Trash2 class="size-3.5" />
								</button>
							</li>
						{/each}
					</ul>
				</div>
			{/each}
		</div>
	{/if}
</LifeSection>

<ResponsiveModal
	bind:open={editorOpen}
	title={editing ? 'Edit this' : 'Something you made'}
	description={editing
		? 'The wording and the note. What happened and when stay as they were.'
		: 'In your own words, about something you finished.'}
>
	<div class="space-y-3">
		<div class="space-y-1">
			<label class="text-xs text-muted-foreground" for="ach-title">What was it?</label>
			<Input
				id="ach-title"
				bind:value={draftTitle}
				maxlength={160}
				placeholder="Played the whole piece through"
			/>
		</div>
		{#if !editing}
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">Out of</span>
				<Select.Root type="single" bind:value={draftSubject}>
					<Select.Trigger class="w-full min-w-0" aria-label="What it came out of">
						<span class="truncate">{draftSubjectLabel}</span>
					</Select.Trigger>
					<Select.Content>
						{#each subjectOptions as o (o.key)}
							<Select.Item value={o.key} label={o.label} />
						{/each}
					</Select.Content>
				</Select.Root>
			</div>
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">When</span>
				<DateField bind:value={draftDate} max={todayISO} clearable={false} aria-label="When" />
			</div>
		{/if}
		<div class="space-y-1">
			<label class="text-xs text-muted-foreground" for="ach-note">
				Anything worth remembering (optional)
			</label>
			<Textarea id="ach-note" bind:value={draftNote} maxlength={500} rows={3} />
		</div>
		<div class="flex justify-end">
			<Button onclick={save} disabled={!draftTitle.trim() || saving || (!editing && !draftSubject)}>
				{editing ? 'Save' : 'Add it'}
			</Button>
		</div>
	</div>
</ResponsiveModal>

{#if confirmRemove}
	<ConfirmDialog
		bind:open={confirmOpen}
		destructive
		title="Remove this from your record?"
		description={`"${confirmRemove.title}" goes off the shelf. It happened either way.`}
		confirmLabel="Remove"
		cancelLabel="Keep it"
		onConfirm={remove}
	/>
{/if}
