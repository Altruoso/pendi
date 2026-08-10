<script lang="ts">
	// The day's breaks, as a list you own rather than three fields you don't.
	//
	// This screen used to be Breakfast / Lunch / Dinner, hardcoded, and there was
	// nowhere in Pendi a coffee break belonged. Meals are now just the three
	// breaks a new account starts with: they can be renamed, retimed, skipped or
	// removed like any other, and an 11am coffee or an afternoon step outside is
	// the same kind of thing rather than a special case.
	//
	// The LIST binds straight into the shared profile form, so it autosaves with
	// the rest of the Life tab — no save button, same as its neighbours. The
	// add/edit MODAL does not: it is a self-contained draft with its own
	// `DayBreak` superform, and only a draft that validates is written back. That
	// split is what keeps a half-typed break from stopping the whole tab saving,
	// since the profile persists as one row and one invalid value holds all of it.
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import type { SuperForm } from 'sveltekit-superforms';
	import {
		DayBreak,
		DEFAULT_BREAK_MIN,
		breakDurationMin,
		type BreakAnchor,
		type BreakKind,
		type OnboardingProfile
	} from '@pendi/types';
	import { Coffee, Pencil, Plus, Trash2, UtensilsCrossed, Wind } from '@lucide/svelte';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Form from '@pendi/ui/form';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import * as Select from '@pendi/ui/select';
	import Stepper from '@pendi/ui/stepper';
	import TimeField from '@pendi/ui/time-field';
	import { formatClock } from '$lib/time-format.js';
	import { BREAK_CAP, BreakDraft, capNotice } from '$lib/profile-form-guard.js';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	const breaks = $derived($formData.essentials?.breaks ?? []);
	/** Non-null once the day is full: the reason, shown rather than implied. */
	const capReason = $derived(capNotice(breaks.length, BREAK_CAP, 'breaks'));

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
	/** Index being edited; -1 when adding. */
	let editing = $state(-1);

	const freshId = () =>
		`b${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

	/** Every key spelled out, so opening a plain break after a caffeinated one
	 *  can't inherit its milligrams through the reset merge. */
	const BLANK: DayBreak = {
		id: '',
		label: '',
		kind: 'pause',
		at: undefined,
		anchor: 'midday',
		durationMin: undefined,
		caffeineMg: undefined,
		skip: undefined
	};

	// The draft's own form. Seed FIRST (`defaults(data, adapter)`) — reversed, the
	// seed is read as options and silently dropped.
	//
	// `BreakDraft` is `DayBreak` with the label's refusals put into words; every
	// other bound is the entity's, untouched. Without it the one free-text field
	// in this modal answered a long paste with "Too big: expected string to have
	// <=40 characters", two taps away from the exam and committed-time modals on
	// this same tab saying it in Pendi's.
	const draftForm = superForm(defaults(BLANK, zod4(BreakDraft)), {
		SPA: true,
		resetForm: false,
		dataType: 'json',
		validators: zod4Client(BreakDraft),
		onUpdate({ form: f }) {
			if (!f.valid) return;
			commit(f.data);
		}
	});
	const { form: draft, enhance: draftEnhance } = draftForm;

	function add(preset?: Omit<DayBreak, 'id'>) {
		if (capReason) return;
		editing = -1;
		draftForm.reset({ data: { ...BLANK, ...preset, id: freshId() } });
		open = true;
	}
	function edit(i: number) {
		editing = i;
		draftForm.reset({ data: { ...BLANK, ...breaks[i] } });
		open = true;
	}
	/** Only ever reached from `onUpdate` with a validated draft. */
	function commit(value: DayBreak) {
		const next = [...breaks];
		const clean: DayBreak = {
			...value,
			label: value.label.trim(),
			...(value.kind === 'drink' ? {} : { caffeineMg: undefined })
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
		<Button
			variant="outline"
			size="sm"
			class="gap-1.5"
			disabled={!!capReason}
			onclick={() => add()}
		>
			<Plus class="size-4" /> Add a break
		</Button>
		{#each PRESETS.filter((p) => !breaks.some((b) => b.label === p.label)) as p (p.label)}
			<Button
				variant="ghost"
				size="sm"
				class="gap-1.5 text-muted-foreground"
				disabled={!!capReason}
				onclick={() => add(p)}
			>
				<Plus class="size-3.5" />
				{p.label}
			</Button>
		{/each}
	</div>

	{#if capReason}
		<p class="text-xs text-muted-foreground">{capReason}</p>
	{/if}
</div>

<ResponsiveModal
	bind:open
	id="break-editor"
	title={editing === -1 ? 'Add a break' : 'Edit break'}
	description="When you step away, and what for."
>
	<form method="POST" use:draftEnhance class="space-y-4">
		<Form.Field form={draftForm} name="label" class="space-y-1.5">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>What is it</Form.Label>
					<!-- No `maxlength`: a hard stop is invisible while typing and silently
					     truncates a paste. `DayBreak.label` owns the bound, the draft
					     refuses to commit until it holds, and the error says so. -->
					<Input {...props} bind:value={$draft.label} placeholder="Coffee" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<div class="space-y-1.5">
			<Label>Kind</Label>
			<Select.Root type="single" bind:value={$draft.kind}>
				<Select.Trigger class="w-full">
					{KINDS.find((k) => k.v === $draft.kind)?.l ?? 'Pick one'}
				</Select.Trigger>
				<Select.Content>
					{#each KINDS as k (k.v)}
						<Select.Item value={k.v} label={k.l} />
					{/each}
				</Select.Content>
			</Select.Root>
			<p class="text-xs text-muted-foreground">
				{KINDS.find((k) => k.v === $draft.kind)?.hint}
			</p>
		</div>

		<!-- TimeField / Stepper carry no formsnap control props, so the field wraps
		     only its errors — the same split about-you-fields uses for its ring. -->
		<div class="space-y-1.5">
			<Label for="break-at">When</Label>
			<TimeField id="break-at" class="h-9 w-full" bind:value={$draft.at} />
			<Form.Field form={draftForm} name="at" class="space-y-1.5">
				<Form.FieldErrors />
			</Form.Field>
			{#if $draft.at}
				<p class="text-xs text-muted-foreground">Pinned — Pendi plans around it.</p>
			{:else}
				<div class="flex items-center gap-2 pt-1">
					<span class="text-xs text-muted-foreground">Leave blank and place it in the</span>
					<Select.Root type="single" bind:value={$draft.anchor}>
						<Select.Trigger class="h-8 w-32">
							{ANCHORS.find((a) => a.v === $draft.anchor)?.l ?? 'Midday'}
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
				bind:value={$draft.durationMin}
				min={5}
				max={180}
				step={5}
				suffix="min"
				aria-label="Break length in minutes"
			/>
			<Form.Field form={draftForm} name="durationMin" class="space-y-1.5">
				<Form.FieldErrors />
			</Form.Field>
			<p class="text-xs text-muted-foreground">
				Blank uses the usual {DEFAULT_BREAK_MIN[$draft.kind]} minutes for a {KINDS.find(
					(k) => k.v === $draft.kind
				)?.l.toLowerCase()}.
			</p>
		</div>

		{#if $draft.kind === 'drink'}
			<div class="space-y-1.5">
				<Label>Caffeine</Label>
				<Stepper
					bind:value={$draft.caffeineMg}
					min={0}
					max={600}
					step={10}
					suffix="mg"
					aria-label="Caffeine in milligrams"
				/>
				<Form.Field form={draftForm} name="caffeineMg" class="space-y-1.5">
					<Form.FieldErrors />
				</Form.Field>
				<p class="text-xs text-muted-foreground">
					A flat white is about 130, a mug of tea about 47. Pendi lifts your energy curve where it
					lands, and mentions it if that's close to bed.
				</p>
			</div>
		{/if}

		<div class="flex items-center gap-2 pt-1">
			<Switch
				id="break-skip"
				checked={$draft.skip === true}
				onCheckedChange={(v) => ($draft.skip = v)}
			/>
			<Label for="break-skip" class="text-xs text-muted-foreground">
				Keep it set up, but don't schedule it
			</Label>
		</div>

		<div class="flex justify-end gap-2 pt-2">
			<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Button type="submit">
				{editing === -1 ? 'Add' : 'Save'}
			</Button>
		</div>
	</form>
</ResponsiveModal>
