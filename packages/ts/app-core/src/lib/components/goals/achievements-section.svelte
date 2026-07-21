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
	 * 2. **No number anywhere on this surface, gated or otherwise.** A per-shelf
	 *    "3 made" passes every written rule — `mayShowTally` would allow it on
	 *    owed time — and is still wrong here: §4.6 warns that tracking "sessions
	 *    logged" on a creative project is how you end up with sessions, and
	 *    counting completed units re-imports that quantity metric one level up,
	 *    against a shelf whose entire justification is that the unit beats the
	 *    count. §4.1 makes it worse by making it permanent, since removing a
	 *    tracker later costs more than never shipping it. On a shelf of three
	 *    rows the list IS the count. `mayShowTally` stays the correct hook for a
	 *    surface that genuinely needs a figure; this one does not, which is why
	 *    no register is projected here either.
	 * 3. **The section carries no count pill**, for the same reason one level up:
	 *    a running total across every practice a person keeps is precisely the
	 *    cross-subject score the evidence rules out.
	 */
	import type { Achievement, Project, Pursuit, ProgressSubject } from '@pendi/types';
	import { formatCalendarDate } from '@pendi/types';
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
	/**
	 * "Nothing to keep a record for yet" is a claim about the person's PURSUITS
	 * and PROJECTS, not about the ledger — and those arrive on their own clocks
	 * (pursuits are passed down as the Life page loads them; projects come from a
	 * shared store). Gating that branch on the achievements fetch alone told a
	 * returning user they had nothing, and hid the record they came to see.
	 */
	// `settled`, not `loaded`: this gates the SKELETON, and the question a
	// skeleton asks is "has the attempt finished", not "did it succeed". A failed
	// fetch leaves `loaded` false by design (so the load can be retried), which
	// would spin here forever instead of resolving to something.
	//
	// What it resolves TO still has to distinguish the two, which is why the
	// template branches on `loaded` again below: "nothing to keep a record for"
	// is a statement about the person's life, and a failed request is not
	// evidence for it.
	const subjectsReady = $derived(pursuits.length > 0 || projectsData.settled);

	const tz = getLocalTimeZone();
	// Re-read whenever the form opens: captured once at init, a session left open
	// across midnight caps the picker at yesterday.
	let todayISO = $state(today(tz).toString());

	onMount(() => {
		void load();
		void projectsData.ensureLoaded();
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
	}
	const projectsById = $derived(
		new Map(projectsData.items.map((li) => [li.project.id, li.project] as [string, Project]))
	);
	const pursuitsById = $derived(new Map(pursuits.map((p) => [p.id, p] as [string, Pursuit])));
	const subjectOptions = $derived<SubjectOption[]>([
		...pursuits.map((p) => ({
			key: `pursuit:${p.id}`,
			subject: { kind: 'pursuit' as const, id: p.id },
			label: p.title
		})),
		...projectsData.items.map((li) => ({
			key: `project:${li.project.id}`,
			subject: { kind: 'project' as const, id: li.project.id },
			label: li.project.title
		}))
	]);

	/** What a shelf is called, and — for a step — what it belongs to.
	 *
	 *  A sub-goal severed from its purpose is what gets delayed forever
	 *  (WELLBEING_EVIDENCE §5), so a step never appears here as a bare title. The
	 *  create form offers no steps, but re-homing and the agent both write them. */
	function nameOf(subject: ProgressSubject): { title: string; parent?: string } | null {
		if (subject.kind === 'pursuit') {
			const hit = pursuitsById.get(subject.id);
			return hit ? { title: hit.title } : null;
		}
		if (subject.kind === 'project') {
			const hit = projectsById.get(subject.id);
			return hit ? { title: hit.title } : null;
		}
		if (subject.kind === 'project-step') {
			// `projectsData.steps` only holds ACTIVE projects' steps, so a step on a
			// finished or resting project is genuinely unresolvable here rather than
			// merely missing — it folds into the shelf below with everything else
			// whose subject we cannot name.
			for (const [projectId, steps] of Object.entries(projectsData.steps)) {
				const hit = steps.find((st) => st.id === subject.id);
				if (hit) return { title: hit.title, parent: projectsById.get(projectId)?.title };
			}
			return null;
		}
		return null;
	}

	/** Where a row goes when its subject cannot be named.
	 *
	 *  One shelf, not one per orphan. Naming each unresolvable subject "A step"
	 *  produced a column of identical headings that looked like a rendering fault.
	 *  The rows keep their own titles, which is where the meaning actually lives.
	 *
	 *  The heading deliberately claims NOTHING about why the subject is missing,
	 *  because this shelf cannot tell. A subject can be unresolvable because it
	 *  was deleted, OR because it is a step on a RESTING project — and `steps`
	 *  only carries active projects. An earlier heading here said "Things you have
	 *  since let go", which reads a rested project as an abandoned one and puts a
	 *  small accusation under work someone merely paused. §4.5 is explicit that
	 *  resting must never read as failure, and "let go" is that section's own word
	 *  for abandonment. What is true in every case is only that the thing was
	 *  finished and its subject has moved on. */
	const ORPHAN_KEY = '__unnamed__';

	/** Rows grouped under the thing they came out of, newest first inside each
	 *  group and the most recently added group first. */
	interface Shelf {
		key: string;
		name: string;
		parent?: string;
		rows: Achievement[];
	}
	const shelves = $derived.by(() => {
		// A plain object rather than a Map: this is a local accumulator inside a
		// derivation, never reactive state, and the repo's lint rule (rightly)
		// cannot tell the two apart.
		const byKey: Record<string, Shelf> = {};
		const sorted = [...rows].sort((a, b) => b.completedAt.localeCompare(a.completedAt));
		for (const row of sorted) {
			const named = nameOf(row.subject);
			const key = named ? `${row.subject.kind}:${row.subject.id}` : ORPHAN_KEY;
			const shelf = byKey[key];
			if (shelf) {
				shelf.rows.push(row);
				continue;
			}
			byKey[key] = {
				key,
				name: named?.title ?? 'Finished along the way',
				parent: named?.parent,
				rows: [row]
			};
		}
		// The orphan shelf sits last: it is a footnote, not a heading.
		return Object.values(byKey).sort(
			(a, b) => (a.key === ORPHAN_KEY ? 1 : 0) - (b.key === ORPHAN_KEY ? 1 : 0)
		);
	});

	// ── The form ────────────────────────────────────────────────────────────
	let editorOpen = $state(false);
	let editing = $state<Achievement | null>(null);
	let draftTitle = $state('');
	let draftSubject = $state('');
	// Seeded properly by openCreate/openEdit; this initial value is never shown.
	let draftDate = $state(today(tz).toString());
	let draftNote = $state('');
	let saving = $state(false);
	let confirmRemove = $state<Achievement | null>(null);
	let confirmOpen = $state(false);

	const draftSubjectLabel = $derived(
		subjectOptions.find((o) => o.key === draftSubject)?.label ?? 'Pick one'
	);

	function openCreate() {
		editing = null;
		todayISO = today(tz).toString();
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
		// The same UTC slice the list renders with, so the picker and the row can
		// never disagree about which day this was.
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
					// `null`, not `undefined` and not "". The update is a merge and JSON
					// drops an explicit `undefined`, so omitting the key silently keeps
					// the old note. "" also clears in effect — every reader guards
					// truthily — but it stores an empty string where the field means
					// "there is no note", and `UpdateAchievementRequest.note` is
					// nullable exactly so removal is expressible, not approximated.
					note: draftNote.trim() || null
				});
				rows = rows.map((r) => (r.id === updated.id ? updated : r));
			} else {
				const option = subjectOptions.find((o) => o.key === draftSubject);
				if (!option) return;
				const created = await api.createAchievement({
					subject: option.subject,
					title: draftTitle.trim(),
					// UTC midday, written as a literal rather than parsed through `Date`.
					// The read is a UTC calendar slice (`formatCalendarDate` parses
					// `iso.slice(0, 10)`), so a LOCAL midday only survives an offset
					// within ±12h: at Apia (+13) and Kiritimati (+14) it stores the
					// previous UTC day and renders a day early, and at Etc/GMT+12 a day
					// late. Anchoring to the same clock the reader uses removes the class
					// of bug rather than one instance of it.
					completedAt: `${draftDate}T12:00:00Z`,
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
	{:else if rows.length}
		<!-- A record that exists is shown FIRST, whatever else is still arriving.
		     No load order can hide what someone already wrote down. -->
		<div class="space-y-4">
			{#each shelves as shelf (shelf.key)}
				<div>
					<!-- No tally beside the name, by choice rather than by rule: see the
					     header of this file. The rows below are the answer. -->
					<div class="flex items-baseline gap-2 px-1">
						<h4 class="min-w-0 truncate text-sm font-medium">{shelf.name}</h4>
						{#if shelf.parent}
							<span class="shrink-0 truncate text-[11px] text-muted-foreground">
								in {shelf.parent}
							</span>
						{/if}
					</div>
					<ul class="mt-1 space-y-1">
						{#each shelf.rows as row (row.id)}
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
	{:else if !subjectsReady}
		<div class="h-16 animate-pulse rounded-xl bg-muted" aria-hidden="true"></div>
	{:else if !subjectOptions.length && !projectsData.loaded}
		<!-- The attempt finished but the projects fetch FAILED, so an empty list is
		     not evidence of an empty life. "Nothing to keep a record for yet" is a
		     claim about the person; this is a claim about the network, which is the
		     only one we can actually support here. -->
		<EmptyState
			icon={Award}
			title="Couldn't load what you're working on."
			description="Your record is safe. Pull to refresh, or come back in a moment."
		/>
	{:else if !subjectOptions.length}
		<EmptyState
			icon={Award}
			title="Nothing to keep a record for yet."
			description="Start a practice or a project and whatever it produces can live here."
		/>
	{:else}
		<EmptyState
			icon={Award}
			title="Made something? Write it down."
			description="A finished piece, a passed grade, a song you can play through. The thing itself, in your own words."
		>
			<Button size="sm" onclick={openCreate}>Add the first one</Button>
		</EmptyState>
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
