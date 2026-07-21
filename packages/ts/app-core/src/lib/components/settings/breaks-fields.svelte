<script lang="ts">
	// The day's breaks, as a list you own rather than three fields you don't.
	//
	// This screen used to be Breakfast / Lunch / Dinner, hardcoded, and there was
	// nowhere in Pendi a coffee break belonged. Meals are now just the three
	// breaks a new account starts with: they can be renamed, retimed, skipped or
	// removed like any other, and an 11am coffee or an afternoon step outside is
	// the same kind of thing rather than a special case.
	//
	// Everything binds straight into the shared profile form, so it autosaves
	// with the rest of the Life tab — no save button, same as its neighbours.
	import type { SuperForm } from 'sveltekit-superforms';
	import {
		DEFAULT_BREAK_MIN,
		breakDurationMin,
		type BreakAnchor,
		type BreakKind,
		type DayBreak,
		type OnboardingProfile
	} from '@pendi/types';
	import { Coffee, Pencil, Plus, Trash2, UtensilsCrossed, Wind } from '@lucide/svelte';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import * as Select from '@pendi/ui/select';
	import Stepper from '@pendi/ui/stepper';
	import TimeField from '@pendi/ui/time-field';
	import { formatClock } from '$lib/time-format.js';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	const breaks = $derived($formData.essentials?.breaks ?? []);

	const KINDS: { v: BreakKind; l: string; hint: string }[] = [
		{ v: 'meal', l: 'Meal', hint: 'Placed with the circadian rules food actually needs.' },
		{
			v: 'drink',
			l: 'Drink',
			hint: 'Coffee, tea, anything sippable. Caffeine counts toward your energy.'
		},
		{
			v: 'pause',
			l: 'Something else',
			hint: 'A smoke, fresh air, a stretch. Time away is time away.'
		}
	];
	const ANCHORS: { v: BreakAnchor; l: string }[] = [
		{ v: 'morning', l: 'Morning' },
		{ v: 'midday', l: 'Midday' },
		{ v: 'evening', l: 'Evening' }
	];
	const ICON = { meal: UtensilsCrossed, drink: Coffee, pause: Wind };

	/** Quick starts. Presets prefill an editable form — never a final answer. */
	const PRESETS: Omit<DayBreak, 'id'>[] = [
		{ label: 'Breakfast', kind: 'meal', anchor: 'morning' },
		{ label: 'Lunch', kind: 'meal', anchor: 'midday' },
		{ label: 'Dinner', kind: 'meal', anchor: 'evening' },
		{ label: 'Coffee', kind: 'drink', anchor: 'morning', caffeineMg: 130 },
		{ label: 'Tea', kind: 'drink', anchor: 'midday', caffeineMg: 47 },
		{ label: 'Step outside', kind: 'pause', anchor: 'midday' }
	];

	let open = $state(false);
	let draft = $state<DayBreak | null>(null);
	/** Index being edited; -1 when adding. */
	let editing = $state(-1);

	const freshId = () =>
		`b${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

	function add(preset?: Omit<DayBreak, 'id'>) {
		editing = -1;
		draft = preset
			? { ...preset, id: freshId() }
			: { id: freshId(), label: '', kind: 'pause', anchor: 'midday' };
		open = true;
	}
	function edit(i: number) {
		editing = i;
		draft = { ...breaks[i] };
		open = true;
	}
	function commit() {
		if (!draft || !draft.label.trim()) return;
		const next = [...breaks];
		const clean: DayBreak = {
			...draft,
			label: draft.label.trim(),
			...(draft.kind === 'drink' ? {} : { caffeineMg: undefined })
		};
		if (editing === -1) next.push(clean);
		else next[editing] = clean;
		$formData.essentials = { ...$formData.essentials, breaks: next };
		open = false;
	}
	function remove(i: number) {
		$formData.essentials = {
			...$formData.essentials,
			breaks: breaks.filter((_, j) => j !== i)
		};
	}
	function setSkip(i: number, skip: boolean) {
		const next = [...breaks];
		next[i] = { ...next[i], skip };
		$formData.essentials = { ...$formData.essentials, breaks: next };
	}

	const whenLabel = (b: DayBreak) => (b.at ? formatClock(b.at) : `Auto · ${b.anchor}`);
</script>

<div class="space-y-2">
	{#each breaks as b, i (b.id)}
		{@const Icon = ICON[b.kind]}
		<div class="flex items-center gap-3 rounded-xl border p-3 {b.skip ? 'opacity-60' : ''}">
			<Icon class="size-4 shrink-0 text-muted-foreground" />
			<button
				type="button"
				class="min-w-0 flex-1 text-left"
				onclick={() => edit(i)}
				aria-label="Edit {b.label}"
			>
				<p class="truncate text-sm font-medium">{b.label}</p>
				<p class="truncate text-xs text-muted-foreground">
					{b.skip ? 'Not scheduled; the time stays free.' : whenLabel(b)}
					{#if !b.skip}· {breakDurationMin(b)} min{/if}
					{#if !b.skip && b.kind === 'drink' && b.caffeineMg}· {b.caffeineMg} mg{/if}
				</p>
			</button>
			<Switch
				checked={b.skip !== true}
				aria-label="Schedule {b.label}"
				onCheckedChange={(v) => setSkip(i, !v)}
			/>
			<Button
				variant="ghost"
				size="icon"
				class="size-8 shrink-0 text-muted-foreground hover:text-foreground"
				aria-label="Edit {b.label}"
				onclick={() => edit(i)}
			>
				<Pencil class="size-4" />
			</Button>
			<Button
				variant="ghost"
				size="icon"
				class="size-8 shrink-0 text-muted-foreground hover:text-destructive"
				aria-label="Remove {b.label}"
				onclick={() => remove(i)}
			>
				<Trash2 class="size-4" />
			</Button>
		</div>
	{/each}

	{#if !breaks.length}
		<p class="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
			No breaks yet. Your day runs straight through.
		</p>
	{/if}

	<div class="flex flex-wrap gap-2 pt-1">
		<Button variant="outline" size="sm" class="gap-1.5" onclick={() => add()}>
			<Plus class="size-4" /> Add a break
		</Button>
		{#each PRESETS.filter((p) => !breaks.some((b) => b.label === p.label)) as p (p.label)}
			<Button
				variant="ghost"
				size="sm"
				class="gap-1.5 text-muted-foreground"
				onclick={() => add(p)}
			>
				<Plus class="size-3.5" />
				{p.label}
			</Button>
		{/each}
	</div>
</div>

<ResponsiveModal
	bind:open
	id="break-editor"
	title={editing === -1 ? 'Add a break' : 'Edit break'}
	description="When you step away, and what for."
>
	{#if draft}
		<div class="space-y-4">
			<div class="space-y-1.5">
				<Label for="break-label">What is it</Label>
				<Input id="break-label" bind:value={draft.label} placeholder="Coffee" maxlength={40} />
			</div>

			<div class="space-y-1.5">
				<Label>Kind</Label>
				<Select.Root type="single" bind:value={draft.kind}>
					<Select.Trigger class="w-full">
						{KINDS.find((k) => k.v === draft?.kind)?.l ?? 'Pick one'}
					</Select.Trigger>
					<Select.Content>
						{#each KINDS as k (k.v)}
							<Select.Item value={k.v} label={k.l} />
						{/each}
					</Select.Content>
				</Select.Root>
				<p class="text-xs text-muted-foreground">
					{KINDS.find((k) => k.v === draft?.kind)?.hint}
				</p>
			</div>

			<div class="space-y-1.5">
				<Label for="break-at">When</Label>
				<TimeField id="break-at" class="h-9 w-full" bind:value={draft.at} />
				{#if draft.at}
					<p class="text-xs text-muted-foreground">Pinned — Pendi plans around it.</p>
				{:else}
					<div class="flex items-center gap-2 pt-1">
						<span class="text-xs text-muted-foreground">Leave blank and place it in the</span>
						<Select.Root type="single" bind:value={draft.anchor}>
							<Select.Trigger class="h-8 w-32">
								{ANCHORS.find((a) => a.v === draft?.anchor)?.l ?? 'Midday'}
							</Select.Trigger>
							<Select.Content>
								{#each ANCHORS as a (a.v)}
									<Select.Item value={a.v} label={a.l} />
								{/each}
							</Select.Content>
						</Select.Root>
					</div>
				{/if}
			</div>

			<div class="space-y-1.5">
				<Label>How long</Label>
				<Stepper
					bind:value={draft.durationMin}
					min={5}
					max={180}
					step={5}
					suffix="min"
					aria-label="Break length in minutes"
				/>
				<p class="text-xs text-muted-foreground">
					Blank uses the usual {DEFAULT_BREAK_MIN[draft.kind]} minutes for a {KINDS.find(
						(k) => k.v === draft?.kind
					)?.l.toLowerCase()}.
				</p>
			</div>

			{#if draft.kind === 'drink'}
				<div class="space-y-1.5">
					<Label>Caffeine</Label>
					<Stepper
						bind:value={draft.caffeineMg}
						min={0}
						max={600}
						step={10}
						suffix="mg"
						aria-label="Caffeine in milligrams"
					/>
					<p class="text-xs text-muted-foreground">
						A flat white is about 130, a mug of tea about 47. Pendi lifts your energy curve where it
						lands, and mentions it if that's close to bed.
					</p>
				</div>
			{/if}

			<div class="flex items-center gap-2 pt-1">
				<Switch
					id="break-skip"
					checked={draft.skip === true}
					onCheckedChange={(v) => draft && (draft.skip = v)}
				/>
				<Label for="break-skip" class="text-xs text-muted-foreground">
					Keep it set up, but don't schedule it
				</Label>
			</div>

			<div class="flex justify-end gap-2 pt-2">
				<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
				<Button onclick={commit} disabled={!draft.label.trim()}>
					{editing === -1 ? 'Add' : 'Save'}
				</Button>
			</div>
		</div>
	{/if}
</ResponsiveModal>
