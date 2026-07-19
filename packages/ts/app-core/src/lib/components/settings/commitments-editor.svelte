<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type {
		OnboardingProfile,
		Commitment,
		CommitmentType,
		Weekday,
		TaskAppeal
	} from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Select from '@pendi/ui/select';
	import { Input } from '@pendi/ui/input';
	import TimeField from '@pendi/ui/time-field';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import LifeSection from '$lib/components/life-section.svelte';
	import {
		Plus,
		Pencil,
		Trash2,
		MapPin,
		Check,
		CheckCheck,
		type Icon as LucideIcon
	} from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { trackerState } from '$lib/tracker-state.svelte.js';
	import { consumeLifeIntent, lifeIntent } from '$lib/life-intent.svelte.js';
	import { COMMITMENT_TYPES, COMMITMENT_LABEL, WEEKDAYS } from './labels.js';
	import Time from '$lib/components/time.svelte';
	import CommuteField from './commute-field.svelte';

	// Passing `title` makes the editor own its section header (the Life tab): the
	// `+ Add` lives in that header's actions, the one place every section opens an
	// add from. Without `title` (onboarding) it keeps its plain field label, with
	// the same `+ Add` aligned to that label row — never at the end of the list.
	let {
		form,
		title,
		subtitle,
		icon
	}: {
		form: SuperForm<OnboardingProfile>;
		title?: string;
		subtitle?: string;
		icon?: typeof LucideIcon;
	} = $props();
	const { form: formData } = form;

	let open = $state(false);
	let sectionOpen = $state(false);
	let editingId = $state<string | null>(null);
	let draft = $state<Commitment>(blank());

	function blank(): Commitment {
		return {
			id: crypto.randomUUID().slice(0, 8),
			type: 'work',
			label: 'Work',
			days: ['MO', 'TU', 'WE', 'TH', 'FR'],
			start: '09:00',
			end: '17:00',
			location: '',
			commuteMin: 0
		};
	}

	function openAdd() {
		draft = blank();
		editingId = null;
		open = true;
	}
	function openEdit(c: Commitment) {
		draft = { ...c, days: [...c.days], location: c.location ?? '', commuteMin: c.commuteMin ?? 0 };
		editingId = c.id;
		open = true;
	}

	// A chat "Edit in form" hand-off: open this editor's modal prefilled for the
	// commitment the card named (matched by label), expanding the section behind
	// it. Consuming directly here is safe — no intent exists before the chat, so
	// onboarding never triggers it.
	$effect(() => {
		if (!lifeIntent.current) return;
		const req = consumeLifeIntent('commitment');
		if (!req) return;
		sectionOpen = true;
		const match = $formData.commitments.find(
			(c) => c.label.trim().toLowerCase() === req.label?.trim().toLowerCase()
		);
		if (match) openEdit(match);
	});
	function toggleDay(d: Weekday) {
		draft.days = draft.days.includes(d) ? draft.days.filter((x) => x !== d) : [...draft.days, d];
	}
	// Extra nature tags — a commitment is obligated by definition, but the
	// weekly team dinner is also social+leisure, community service social.
	// The tags color the balance lens; the minutes stay under the ceiling.
	const EXTRA_NATURES: { v: 'social' | 'leisure'; l: string; d: string }[] = [
		{ v: 'social', l: 'With people', d: 'counts toward connection too' },
		{ v: 'leisure', l: 'Leisure', d: 'restorative, not a grind' }
	];
	function toggleNature(tag: 'social' | 'leisure') {
		const cur = draft.natures ?? ['obligation'];
		draft.natures = cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag];
	}
	function save() {
		const c: Commitment = { ...draft, location: draft.location?.trim() || undefined };
		const list = $formData.commitments;
		$formData.commitments = editingId
			? list.map((x) => (x.id === editingId ? c : x))
			: [...list, c];
		open = false;
	}
	// A commitment is "the fixed anchors your day is built around" — its removal
	// is the highest-consequence delete on this tab, so it gets an Undo toast
	// (the warm pattern; never a blocking dialog). The removed row + its list
	// position are held by the toast; tapping Undo re-inserts it and the Life
	// tab's autosave re-persists the reversal the same way it persisted the
	// removal.
	function remove(id: string) {
		const list = $formData.commitments;
		const idx = list.findIndex((x) => x.id === id);
		if (idx === -1) return;
		const removed = $state.snapshot(list[idx]) as Commitment;
		$formData.commitments = list.filter((x) => x.id !== id);
		toast.success(`Removed “${removed.label}”`, {
			action: {
				label: 'Undo',
				onClick: () => {
					const cur = [...$formData.commitments];
					if (cur.some((x) => x.id === removed.id)) return;
					cur.splice(Math.min(idx, cur.length), 0, removed);
					$formData.commitments = cur;
				}
			}
		});
	}

	// Ambient capture, the SOLE explicit mark in the tracker system: a commitment
	// has no interaction to derive attendance from, so "did I actually make it
	// today" is a one-tap +1 into the shared per-day counter (a Tracker over this
	// commitment fills automatically). Only offered on the live Life tab (`title`),
	// never onboarding, where commitments aren't persisted yet. Additive by design —
	// a presence Tracker folds with `any`, a "how often" one with `sum`.
	let marking = $state<Set<string>>(new Set());
	let markedToday = $state<Set<string>>(new Set());
	async function markAttended(c: Commitment) {
		if (marking.has(c.id)) return;
		marking = new Set(marking).add(c.id);
		try {
			await api.markActivity({ system: 'commitment', ref: c.id });
			trackerState.invalidateSignal('commitment', c.id);
			markedToday = new Set(markedToday).add(c.id);
			toast.success(`Marked ${c.label} attended today`);
		} catch {
			toast.error("Couldn't log that just now.");
		} finally {
			marking = new Set([...marking].filter((x) => x !== c.id));
		}
	}
	const daysText = (days: Weekday[]) =>
		days.length >= 7 ? 'Every day' : days.length === 0 ? 'No set days' : days.join(' · ');
	const typeMeta = (t: CommitmentType) =>
		COMMITMENT_TYPES.find((x) => x.v === t) ?? COMMITMENT_TYPES[0];
</script>

{#snippet addBtn()}
	<Button
		type="button"
		variant="outline"
		size="sm"
		class="shrink-0"
		aria-label="Add a commitment"
		onclick={openAdd}
	>
		<Plus class="size-4" /> Add
	</Button>
{/snippet}

<div class="space-y-3">
	{#if title}
		<LifeSection
			{icon}
			{title}
			{subtitle}
			count={$formData.commitments.length}
			bind:open={sectionOpen}
		>
			{#snippet actions()}
				{@render addBtn()}
			{/snippet}
			{@render commitmentList()}
		</LifeSection>
	{:else}
		<div class="flex items-start justify-between gap-3">
			<div class="min-w-0">
				<Label>Your scheduled commitments</Label>
				<p class="text-sm text-muted-foreground">
					Work, school, classes, regular appointments: the fixed anchors your day is built around.
					No assumed Mon–Fri or 9–5.
				</p>
			</div>
			{@render addBtn()}
		</div>
		{@render commitmentList()}
	{/if}

	{#snippet commitmentList()}
		{#if $formData.commitments.length}
			<ul class="space-y-2">
				{#each $formData.commitments as c (c.id)}
					{@const Meta = typeMeta(c.type)}
					<li class="flex items-center gap-3 rounded-xl border p-3">
						<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
							<Meta.icon class="size-4" />
						</span>
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-medium">{c.label}</p>
							<p class="text-xs text-muted-foreground">
								{COMMITMENT_LABEL[c.type]} · {daysText(c.days)} · <Time value={c.start} />–<Time
									value={c.end}
								/>
								{#if c.location}
									<span class="inline-flex items-center gap-0.5"
										>· <MapPin class="size-3" />{c.location}</span
									>
								{/if}
								{#if c.commuteMin}
									· {c.commuteMin}m commute
								{/if}
							</p>
						</div>
						{#if title}
							{@const done = markedToday.has(c.id)}
							<Button
								type="button"
								variant="ghost"
								size="icon"
								class={done ? 'text-primary' : 'text-muted-foreground hover:text-primary'}
								disabled={marking.has(c.id)}
								aria-label={done
									? `${c.label} marked attended today`
									: `Mark ${c.label} attended today`}
								title={done ? 'Attended today' : 'Attended today?'}
								onclick={() => markAttended(c)}
							>
								{#if done}<CheckCheck class="size-4" />{:else}<Check class="size-4" />{/if}
							</Button>
						{/if}
						<Button
							type="button"
							variant="ghost"
							size="icon"
							aria-label="Edit {c.label}"
							onclick={() => openEdit(c)}
						>
							<Pencil class="size-4" />
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							class="text-muted-foreground hover:text-destructive"
							aria-label="Remove {c.label}"
							onclick={() => remove(c.id)}
						>
							<Trash2 class="size-4" />
						</Button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
				No commitments yet. Add one if your days have fixed obligations; leave it empty if they
				don't.
			</p>
		{/if}
	{/snippet}
</div>

<ResponsiveModal
	bind:open
	title={editingId ? 'Edit commitment' : 'Add commitment'}
	contentClass="sm:max-w-md"
>
	<div class="space-y-4">
		<div class="grid grid-cols-2 gap-3">
			<div class="space-y-1">
				<Label>Type</Label>
				<Select.Root type="single" bind:value={draft.type}>
					<Select.Trigger class="w-full">{COMMITMENT_LABEL[draft.type]}</Select.Trigger>
					<Select.Content>
						{#each COMMITMENT_TYPES as t (t.v)}
							<Select.Item value={t.v} label={t.l} />
						{/each}
					</Select.Content>
				</Select.Root>
			</div>
			<div class="space-y-1">
				<Label for="commit-label">Label</Label>
				<Input id="commit-label" bind:value={draft.label} placeholder="e.g. Work, Biology 101" />
			</div>
		</div>

		<div class="space-y-1">
			<Label>Which days?</Label>
			<div class="flex flex-wrap gap-1.5">
				{#each WEEKDAYS as d (d.v)}
					<button
						type="button"
						onclick={() => toggleDay(d.v)}
						class={'rounded-full border px-3 py-1 text-xs transition-colors ' +
							(draft.days.includes(d.v)
								? 'border-primary bg-primary text-primary-foreground'
								: 'bg-muted text-muted-foreground hover:bg-muted/70')}
					>
						{d.l}
					</button>
				{/each}
			</div>
		</div>

		<div class="grid grid-cols-2 gap-3">
			<div class="space-y-1">
				<Label for="commit-start">Start</Label>
				<TimeField
					id="commit-start"
					hour12={prefs.current.clock === '12h'}
					bind:value={draft.start}
				/>
			</div>
			<div class="space-y-1">
				<Label for="commit-end">End</Label>
				<TimeField id="commit-end" hour12={prefs.current.clock === '12h'} bind:value={draft.end} />
			</div>
		</div>

		<div class="grid grid-cols-2 gap-3">
			<div class="space-y-1">
				<Label for="commit-loc">Location (optional)</Label>
				<Input id="commit-loc" bind:value={draft.location} placeholder="e.g. Office, Campus" />
			</div>
			<div class="space-y-1">
				<Label for="commit-commute">Commute</Label>
				<CommuteField id="commit-commute" bind:value={draft.commuteMin} />
			</div>
		</div>

		<div class="space-y-1">
			<Label class="text-xs">
				Also counts as <span class="font-normal text-muted-foreground">(optional)</span>
			</Label>
			<div class="flex flex-wrap gap-1.5">
				{#each EXTRA_NATURES as n (n.v)}
					{@const on = (draft.natures ?? []).includes(n.v)}
					<button
						type="button"
						title={n.d}
						aria-pressed={on}
						class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
							? 'border-primary/50 bg-primary/10 font-medium'
							: 'text-muted-foreground hover:bg-muted'}"
						onclick={() => toggleNature(n.v)}
					>
						{n.l}
					</button>
				{/each}
			</div>
			<p class="text-xs text-muted-foreground">
				Obligated either way, but a team dinner or volunteer shift can feed your social and leisure
				needs too, and the balance view will see it.
			</p>
		</div>

		<div class="space-y-1">
			<Label class="text-xs">
				How is it for you? <span class="font-normal text-muted-foreground">(optional)</span>
			</Label>
			<div class="flex flex-wrap gap-1.5">
				{#each [{ v: 'dread', l: 'Not my thing' }, { v: 'love', l: 'Love it' }] as a (a.v)}
					{@const on = draft.appeal === a.v}
					<button
						type="button"
						aria-pressed={on}
						class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
							? 'border-primary/50 bg-primary/10 font-medium'
							: 'text-muted-foreground hover:bg-muted'}"
						onclick={() => (draft.appeal = on ? undefined : (a.v as TaskAppeal))}
					>
						{a.l}
					</button>
				{/each}
			</div>
			<p class="text-xs text-muted-foreground">
				Still happens either way. A dreaded class gets extra runway into it and a tiny first step;
				leaving it needs no wind-down, so the time right after stays free.
			</p>
		</div>

		<Button type="button" class="w-full" onclick={save} disabled={!draft.label.trim()}>
			{editingId ? 'Save commitment' : 'Add commitment'}
		</Button>
	</div>
</ResponsiveModal>
