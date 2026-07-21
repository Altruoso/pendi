<script lang="ts">
	/**
	 * Life › You › Your world — "What your committed time goes to".
	 *
	 * The middle layer of the timeline, between "a nine-hour workday" and "the
	 * task I am doing at 11am". A person has already given those hours; this is
	 * where they say what happens inside them.
	 *
	 * **Net-zero on the calendar by construction.** Nothing declared here invents
	 * an evening hour for work someone is already sitting in a building for: it
	 * only subdivides time they already committed, and the days it runs can narrow
	 * the commitment's own days but never widen them (docs/PROJECTS.md).
	 *
	 * Where this and a project's own daily time describe the same project, **this
	 * is the finer statement and wins on the days it covers** — so the form says
	 * that out loud rather than letting someone set two numbers and wonder which
	 * one the plan used.
	 *
	 * The internal words for all of this ("slice", "container", "target") appear
	 * nowhere in the interface.
	 */
	import type { OnboardingProfile, TimeSlice, TimeSliceTarget, Weekday } from '@pendi/types';
	import { formatDuration } from '@pendi/types';
	import { onMount } from 'svelte';
	import { CalendarClock, Pencil, Plus, X } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import * as Select from '@pendi/ui/select';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import DurationField from '@pendi/ui/duration-field';
	import EmptyState from '@pendi/ui/empty-state';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import WeekdayPicker from '@pendi/ui/weekday-picker';
	import { api } from '$lib/api.js';
	import { projectsData } from '$lib/projects-data.svelte.js';
	import LifeSection from '$lib/components/life-section.svelte';

	let { profile = null }: { profile?: OnboardingProfile | null } = $props();

	let sectionOpen = $state(false);
	let loaded = $state(false);
	let slices = $state<TimeSlice[]>([]);

	const commitments = $derived(profile?.commitments ?? []);
	const commitmentById = $derived(new Map(commitments.map((c) => [c.id, c])));
	const projectById = $derived(
		new Map(projectsData.items.map((li) => [li.project.id, li.project]))
	);

	onMount(() => {
		void load();
		if (!projectsData.loaded) void projectsData.load();
	});
	async function load() {
		try {
			slices = await api.getTimeSlices();
		} catch {
			/* nothing declared is the honest empty state */
		} finally {
			loaded = true;
		}
	}

	/** Only commitments are offered as somewhere to split: a pursuit can hold one
	 *  too, but a pursuit's time is already what it is for, so the question only
	 *  reads as a question on committed hours. */
	const mine = $derived(
		slices
			.filter((s) => !s.archived && s.container.kind === 'commitment')
			.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
	);
	const nameOfTarget = (t: TimeSliceTarget): string => {
		if (t.kind === 'open') return t.label;
		if (t.kind === 'project') return projectById.get(t.id)?.title ?? 'A project';
		return 'Something you keep';
	};
	const insideOf = (id: string) => commitmentById.get(id)?.label ?? 'a commitment';

	// ── The form ────────────────────────────────────────────────────────────
	let editorOpen = $state(false);
	let editing = $state<TimeSlice | null>(null);
	let draftInside = $state('');
	let draftFor = $state<'open' | 'project'>('open');
	let draftLabel = $state('');
	let draftProject = $state('');
	let draftMinutes = $state<number | undefined>(60);
	let draftDays = $state<string[]>([]);
	let saving = $state(false);
	let confirmRow = $state<TimeSlice | null>(null);
	let confirmOpen = $state(false);

	const insideLabel = $derived(commitmentById.get(draftInside)?.label ?? 'Pick one');
	const projectLabel = $derived(projectById.get(draftProject)?.title ?? 'Pick one');
	/** The commitment's own days. Anything outside them cannot be chosen, because
	 *  this narrows and never widens. */
	const allowedDays = $derived(commitmentById.get(draftInside)?.days ?? []);
	const disabledDays = $derived(
		(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const).filter(
			(d) => allowedDays.length > 0 && !allowedDays.includes(d)
		)
	);
	/** Said out loud in the form: this and the project's own daily time are the
	 *  same number from two directions, and only one of them is used. */
	const projectHasBudget = $derived(
		draftFor === 'project' ? (projectById.get(draftProject)?.dailyBudgetMin ?? null) : null
	);
	const valid = $derived(
		!!draftInside && !!draftMinutes && (draftFor === 'open' ? !!draftLabel.trim() : !!draftProject)
	);

	function openCreate() {
		editing = null;
		draftInside = commitments[0]?.id ?? '';
		draftFor = 'open';
		draftLabel = '';
		draftProject = projectsData.items[0]?.project.id ?? '';
		draftMinutes = 60;
		draftDays = [];
		editorOpen = true;
		sectionOpen = true;
	}
	function openEdit(row: TimeSlice) {
		editing = row;
		draftInside = row.container.id;
		draftFor = row.target.kind === 'project' ? 'project' : 'open';
		draftLabel = row.target.kind === 'open' ? row.target.label : (row.label ?? '');
		draftProject = row.target.kind === 'project' ? row.target.id : '';
		draftMinutes = row.minutesPerDay;
		draftDays = row.days ? [...row.days] : [];
		editorOpen = true;
	}

	async function save() {
		if (!valid || !draftMinutes || saving) return;
		saving = true;
		try {
			const target: TimeSliceTarget =
				draftFor === 'open'
					? { kind: 'open', label: draftLabel.trim() }
					: { kind: 'project', id: draftProject };
			const body = {
				container: { kind: 'commitment' as const, id: draftInside },
				target,
				minutesPerDay: draftMinutes,
				...(draftDays.length ? { days: draftDays as Weekday[] } : {}),
				// Purposeful time with nothing behind it has no entity to inherit
				// whose-time-is-this from, and guessing it from the words someone typed
				// is the one inference the evidence forbids. Committed hours are owed
				// time, so that is what an unnamed split inside them is.
				...(draftFor === 'open' ? { natures: ['obligation' as const] } : {})
			};
			if (editing) await api.updateTimeSlice(editing.id, body);
			else await api.createTimeSlice(body);
			editorOpen = false;
			await load();
		} catch (e) {
			toast.error("Couldn't save that just now.", {
				description: e instanceof Error ? e.message : undefined
			});
		} finally {
			saving = false;
		}
	}

	function askRemove(row: TimeSlice) {
		confirmRow = row;
		confirmOpen = true;
	}
	async function remove() {
		const row = confirmRow;
		if (!row) return;
		confirmRow = null;
		try {
			await api.deleteTimeSlice(row.id);
			await load();
		} catch {
			toast.error("Couldn't remove that just now.");
		}
	}
</script>

<LifeSection
	icon={CalendarClock}
	title="What your committed time goes to"
	subtitle="Hours you already gave, split into what actually happens in them. Nothing new is added to your day."
	count={mine.length || undefined}
	bind:open={sectionOpen}
>
	{#snippet actions()}
		<Button
			variant="outline"
			size="sm"
			class="h-8 text-xs"
			onclick={openCreate}
			disabled={!commitments.length}
		>
			<Plus class="size-3.5" /> Add
		</Button>
	{/snippet}

	{#if !loaded}
		<div class="h-16 animate-pulse rounded-xl bg-muted" aria-hidden="true"></div>
	{:else if !commitments.length}
		<EmptyState
			icon={CalendarClock}
			title="Nothing committed yet."
			description="Add a commitment above and you can say what happens inside it."
		/>
	{:else if !mine.length}
		<EmptyState
			icon={CalendarClock}
			title="Four hours on one thing, two on another?"
			description="Say how a committed stretch actually breaks down and the plan follows it."
		>
			<Button size="sm" onclick={openCreate}>Split some time</Button>
		</EmptyState>
	{:else}
		<ul class="space-y-1">
			{#each mine as row (row.id)}
				<li class="group flex min-h-11 items-center gap-2.5 rounded-lg px-1 hover:bg-muted/40">
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm">{nameOfTarget(row.target)}</span>
						<span class="block truncate text-[11px] text-muted-foreground">
							{formatDuration(row.minutesPerDay)} inside {insideOf(row.container.id)}
							{#if row.days?.length}&nbsp;· {row.days.join(', ')}{/if}
						</span>
					</span>
					<button
						type="button"
						class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted focus-visible:opacity-100"
						aria-label="Edit {nameOfTarget(row.target)}"
						onclick={() => openEdit(row)}
					>
						<Pencil class="size-3.5" />
					</button>
					<button
						type="button"
						class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted hover:text-destructive focus-visible:opacity-100"
						aria-label="Remove {nameOfTarget(row.target)}"
						onclick={() => askRemove(row)}
					>
						<X class="size-3.5" />
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</LifeSection>

<ResponsiveModal
	bind:open={editorOpen}
	title={editing ? 'Edit this' : 'Split some committed time'}
	description="This takes its hours from the commitment it sits in. Your day does not get any longer."
>
	<div class="space-y-4">
		<div class="space-y-1">
			<span class="text-xs text-muted-foreground">Inside</span>
			<Select.Root type="single" bind:value={draftInside}>
				<Select.Trigger class="w-full min-w-0" aria-label="Inside which commitment">
					<span class="truncate">{insideLabel}</span>
				</Select.Trigger>
				<Select.Content>
					{#each commitments as c (c.id)}
						<Select.Item value={c.id} label={c.label} />
					{/each}
				</Select.Content>
			</Select.Root>
		</div>

		<fieldset class="space-y-1.5">
			<legend class="text-xs text-muted-foreground">What for</legend>
			<div class="flex gap-2">
				<Button
					variant={draftFor === 'open' ? 'secondary' : 'outline'}
					size="sm"
					class="h-8 flex-1 text-xs"
					aria-pressed={draftFor === 'open'}
					onclick={() => (draftFor = 'open')}
				>
					Just a kind of work
				</Button>
				<Button
					variant={draftFor === 'project' ? 'secondary' : 'outline'}
					size="sm"
					class="h-8 flex-1 text-xs"
					aria-pressed={draftFor === 'project'}
					disabled={!projectsData.items.length}
					onclick={() => (draftFor = 'project')}
				>
					A project
				</Button>
			</div>
		</fieldset>

		{#if draftFor === 'open'}
			<div class="space-y-1">
				<label class="text-xs text-muted-foreground" for="split-label">Call it</label>
				<Input id="split-label" bind:value={draftLabel} maxlength={80} placeholder="Marketing" />
			</div>
		{:else}
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">Which project</span>
				<Select.Root type="single" bind:value={draftProject}>
					<Select.Trigger class="w-full min-w-0" aria-label="Which project">
						<span class="truncate">{projectLabel}</span>
					</Select.Trigger>
					<Select.Content>
						{#each projectsData.items as li (li.project.id)}
							<Select.Item value={li.project.id} label={li.project.title} />
						{/each}
					</Select.Content>
				</Select.Root>
			</div>
		{/if}

		<div class="space-y-1">
			<span class="text-xs text-muted-foreground">How long, each day it runs</span>
			<DurationField bind:value={draftMinutes} min={5} max={1440} step={15} aria-label="How long" />
			{#if projectHasBudget != null}
				<p class="text-xs text-muted-foreground">
					This project already asks for {formatDuration(projectHasBudget)} a day. On the days below, this
					number is the one Pendi uses.
				</p>
			{/if}
		</div>

		<div class="space-y-1">
			<span class="text-xs text-muted-foreground">Which days (optional)</span>
			<WeekdayPicker bind:value={draftDays} disabled={disabledDays} aria-label="Which days" />
			<p class="text-xs text-muted-foreground">
				Leave it blank for every day the commitment runs. You can only narrow it, never widen it.
			</p>
		</div>

		<div class="flex justify-end">
			<Button onclick={save} disabled={!valid || saving}>{editing ? 'Save' : 'Add it'}</Button>
		</div>
	</div>
</ResponsiveModal>

{#if confirmRow}
	<ConfirmDialog
		bind:open={confirmOpen}
		destructive
		title={`Stop splitting out "${nameOfTarget(confirmRow.target)}"?`}
		description="The commitment keeps all its hours. They just stop being spoken for."
		confirmLabel="Remove"
		cancelLabel="Keep it"
		onConfirm={remove}
	/>
{/if}
