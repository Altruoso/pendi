<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type {
		OnboardingProfile,
		Commitment,
		CommitmentType,
		NatureTag,
		Weekday,
		TaskAppeal
	} from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Select from '@pendi/ui/select';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { ToggleGroup, ToggleGroupItem } from '@pendi/ui/toggle-group';
	import WeekdayPicker, { weekdayShort } from '@pendi/ui/weekday-picker';
	import TimeRangeField from '@pendi/ui/time-range-field';
	import DurationField from '@pendi/ui/duration-field';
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
	import { COMMITMENT_TYPES, COMMITMENT_LABEL } from './labels.js';
	import Time from '$lib/components/time.svelte';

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
	// Extra nature tags — a commitment is obligated by definition, but the
	// weekly team dinner is also social+leisure, community service social.
	// The tags color the balance lens; the minutes stay under the ceiling.
	const EXTRA_NATURES: { v: 'social' | 'leisure'; l: string; d: string }[] = [
		{ v: 'social', l: 'With people', d: 'counts toward connection too' },
		{ v: 'leisure', l: 'Leisure', d: 'restorative, not a grind' }
	];
	function save() {
		const c: Commitment = { ...draft, location: draft.location?.trim() || undefined };
		const list = $formData.commitments;
		$formData.commitments = editingId
			? list.map((x) => (x.id === editingId ? c : x))
			: [...list, c];
		open = false;
	}
	function remove(id: string) {
		$formData.commitments = $formData.commitments.filter((x) => x.id !== id);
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
		days.length >= 7
			? 'Every day'
			: days.length === 0
				? 'No set days'
				: days.map(weekdayShort).join(' · ');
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
			<WeekdayPicker
				value={draft.days}
				onValueChange={(v) => (draft.days = v as Weekday[])}
				quickSets
				aria-label="Which days"
			/>
		</div>

		<div class="space-y-1">
			<Label for="commit-start">When?</Label>
			<TimeRangeField
				id="commit-start"
				bind:start={draft.start}
				bind:end={draft.end}
				hour12={prefs.current.clock === '12h'}
				minMinutes={15}
				maxMinutes={960}
			/>
		</div>

		<div class="grid grid-cols-2 gap-3">
			<div class="space-y-1">
				<Label for="commit-loc">Location (optional)</Label>
				<Input id="commit-loc" bind:value={draft.location} placeholder="e.g. Office, Campus" />
			</div>
			<div class="space-y-1">
				<Label for="commit-commute">Commute</Label>
				<DurationField
					id="commit-commute"
					max={240}
					bind:value={draft.commuteMin}
					aria-label="Commute"
				/>
			</div>
		</div>

		<div class="space-y-1">
			<Label class="text-xs">
				Also counts as <span class="font-normal text-muted-foreground">(optional)</span>
			</Label>
			<ToggleGroup
				type="multiple"
				value={(draft.natures ?? []).filter((t) => t === 'social' || t === 'leisure')}
				onValueChange={(v) => {
					// Only the rendered tags are editable here; anything else a tool
					// stored on this commitment (e.g. 'personal') must survive the
					// rewrite, and 'obligation' is always kept by definition.
					const chosen = (v as NatureTag[]).filter((t) => t === 'social' || t === 'leisure');
					const kept = (draft.natures ?? []).filter(
						(t) => t !== 'social' && t !== 'leisure' && t !== 'obligation'
					);
					draft.natures = ['obligation', ...kept, ...chosen];
				}}
				class="w-full flex-wrap justify-start gap-1.5"
				aria-label="Also counts as"
			>
				{#each EXTRA_NATURES as n (n.v)}
					<ToggleGroupItem value={n.v} variant="chip" title={n.d} class="flex-none">
						{n.l}
					</ToggleGroupItem>
				{/each}
			</ToggleGroup>
			<p class="text-xs text-muted-foreground">
				Obligated either way, but a team dinner or volunteer shift can feed your social and leisure
				needs too, and the balance view will see it.
			</p>
		</div>

		<div class="space-y-1">
			<Label class="text-xs">
				How is it for you? <span class="font-normal text-muted-foreground">(optional)</span>
			</Label>
			<SegmentedControl
				value={draft.appeal ?? ''}
				onValueChange={(v) => (draft.appeal = v ? (v as TaskAppeal) : undefined)}
				items={[
					{ value: 'dread', label: 'Not my thing' },
					{ value: 'love', label: 'Love it' }
				]}
				aria-label="How is it for you"
			/>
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
