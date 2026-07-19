<script lang="ts">
	import { toast } from 'svelte-sonner';
	import {
		CreatePursuitRequest,
		type Goal,
		type NatureTag,
		type Pursuit,
		type PursuitKind,
		type PursuitUnit,
		type TaskAppeal
	} from '@pendi/types';
	import { natureDefaultsForKind } from '@pendi/engine';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Form from '@pendi/ui/form';
	import * as Select from '@pendi/ui/select';
	import { Input } from '@pendi/ui/input';
	import Stepper from '@pendi/ui/stepper';
	import Slider from '@pendi/ui/slider';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { ToggleGroup, ToggleGroupItem } from '@pendi/ui/toggle-group';
	import DateField from '@pendi/ui/date-field';
	import { api } from '$lib/api.js';

	// Create/edit a pursuit. Endowed progress is a first-class field — "Where
	// are you already?" — because a started thing never begins at 0%
	// (docs/GOALS.md). Game totals prefill from the HowLongToBeat estimate.
	let {
		open = $bindable(false),
		pursuit = null,
		prefill = null,
		goals = [],
		onSaved
	}: {
		open?: boolean;
		/** Editing an existing pursuit (else creating). */
		pursuit?: Pursuit | null;
		/** Creation prefill (promote flows pass title/kind/totals here). */
		prefill?: Partial<CreatePursuitRequest> | null;
		/** Recurring hobbies (profile goals) a pursuit can advance. */
		goals?: Goal[];
		onSaved: (p: Pursuit) => void;
	} = $props();

	// Combinable nature tags — a funeral is social+obligation; a work meetup
	// adds leisure on top. The user's labels, never assumed.
	const NATURES: { v: NatureTag; l: string; d: string }[] = [
		{ v: 'personal', l: 'For me', d: 'your own time' },
		{ v: 'social', l: 'With people', d: 'counts as social time' },
		{ v: 'obligation', l: 'An obligation', d: 'owed, under your ceiling' },
		{ v: 'leisure', l: 'Leisure', d: 'restorative play, not effort' }
	];

	const KINDS: { v: PursuitKind; l: string }[] = [
		{ v: 'finish-game', l: 'Finish a game' },
		{ v: 'finish-show', l: 'Finish a show' },
		{ v: 'finish-book', l: 'Finish a book' },
		{ v: 'milestone', l: 'Reach a milestone' },
		{ v: 'one-off', l: 'One-off' },
		{ v: 'eternal', l: 'Eternal, no finish line' }
	];
	const UNITS: { v: PursuitUnit; l: string }[] = [
		{ v: 'hours', l: 'Hours' },
		{ v: 'percent', l: 'Percent' },
		{ v: 'episodes', l: 'Episodes' },
		{ v: 'chapters', l: 'Chapters' },
		{ v: 'pages', l: 'Pages' },
		{ v: 'sessions', l: 'Sessions' }
	];

	const kindSeed = (): PursuitKind => pursuit?.kind ?? prefill?.kind ?? 'finish-game';
	const seed = (): CreatePursuitRequest => ({
		title: pursuit?.title ?? prefill?.title ?? '',
		kind: kindSeed(),
		nature: pursuit?.nature ?? prefill?.nature ?? natureDefaultsForKind(kindSeed()),
		progress: pursuit?.progress ??
			prefill?.progress ?? { unit: 'hours', current: 0, minPerUnit: 60 },
		mediaId: pursuit?.mediaId ?? prefill?.mediaId,
		imageUrl: pursuit?.imageUrl ?? prefill?.imageUrl,
		targetDate: pursuit?.targetDate ?? prefill?.targetDate,
		linkedGoalLabel: pursuit?.linkedGoalLabel ?? prefill?.linkedGoalLabel,
		appeal: pursuit?.appeal
	});

	const form = superForm(defaults(seed(), zod4(CreatePursuitRequest)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(CreatePursuitRequest),
		resetForm: false,
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			// An eternal practice carries no finish line or target date — strip
			// anything left over from a kind switch mid-edit.
			const data =
				f.data.kind === 'eternal'
					? {
							...f.data,
							progress: { ...f.data.progress, total: undefined },
							targetDate: undefined
						}
					: f.data;
			try {
				const saved = pursuit
					? await api.updatePursuit(pursuit.id, data)
					: await api.createPursuit(data);
				open = false;
				onSaved(saved);
				toast.success(pursuit ? 'Saved.' : `"${saved.title}" is a pursuit now.`);
			} catch {
				toast.error("Couldn't save that pursuit.");
			}
		}
	});
	const { form: formData, enhance, submitting, reset } = form;

	// Re-seed whenever the dialog opens for a different pursuit/prefill.
	$effect(() => {
		if (open) reset({ data: seed() });
	});

	const pct = $derived(
		$formData.progress.total
			? Math.min(100, Math.round(($formData.progress.current / $formData.progress.total) * 100))
			: null
	);
	// With a finish line set, "where are you already?" becomes a draggable
	// slider whose fill IS the progress bar (goal-gradient made touchable);
	// without one there is no max, so the stepper stays.
	const hasSlider = $derived($formData.kind !== 'eternal' && ($formData.progress.total ?? 0) > 0);
</script>

<ResponsiveModal
	bind:open
	title={pursuit ? 'Edit pursuit' : 'New pursuit'}
	description={$formData.kind === 'eternal'
		? "A practice you'll never be done with. Pendi keeps the lifetime ledger, no finish line."
		: 'Something finite you want to finish. Pendi paces it with you, never at you.'}
	contentClass="sm:max-w-md"
>
	<form method="POST" use:enhance class="space-y-4">
		<Form.Field {form} name="title">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Title</Form.Label>
					<Input
						{...props}
						bind:value={$formData.title}
						placeholder={$formData.kind === 'eternal'
							? 'Perfect the piano'
							: 'Red Dead Redemption 2'}
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<div class="grid grid-cols-2 gap-3">
			<Form.Field {form} name="kind">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Kind</Form.Label>
						<Select.Root type="single" bind:value={$formData.kind} name={props.name}>
							<Select.Trigger {...props} class="w-full min-w-0">
								<span class="truncate">{KINDS.find((k) => k.v === $formData.kind)?.l}</span>
							</Select.Trigger>
							<Select.Content>
								{#each KINDS as k (k.v)}
									<Select.Item value={k.v} label={k.l} />
								{/each}
							</Select.Content>
						</Select.Root>
					{/snippet}
				</Form.Control>
			</Form.Field>

			<Form.Field {form} name="progress.unit">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Measured in</Form.Label>
						<Select.Root type="single" bind:value={$formData.progress.unit} name={props.name}>
							<Select.Trigger {...props} class="w-full min-w-0">
								<span class="truncate">{UNITS.find((u) => u.v === $formData.progress.unit)?.l}</span
								>
							</Select.Trigger>
							<Select.Content>
								{#each UNITS as u (u.v)}
									<Select.Item value={u.v} label={u.l} />
								{/each}
							</Select.Content>
						</Select.Root>
					{/snippet}
				</Form.Control>
			</Form.Field>
		</div>

		<Form.Field {form} name="nature">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>What kind of time is it?</Form.Label>
					<div {...props}>
						<ToggleGroup
							type="multiple"
							value={$formData.nature ?? []}
							onValueChange={(v) => ($formData.nature = v as NatureTag[])}
							class="w-full flex-wrap justify-start gap-1.5"
							aria-label="What kind of time is it"
						>
							{#each NATURES as n (n.v)}
								<ToggleGroupItem value={n.v} variant="chip" title={n.d} class="flex-none">
									{n.l}
								</ToggleGroupItem>
							{/each}
						</ToggleGroup>
					</div>
				{/snippet}
			</Form.Control>
			<Form.Description>
				{#if ($formData.nature ?? []).includes('obligation')}
					Owed: to yourself, your career, your people. Sessions count under your obligations ceiling{(
						$formData.nature ?? []
					).includes('social')
						? ', and as connection too'
						: ''}, never out of your own time.
				{:else}
					Tags combine: a watch party is "for me + with people + leisure". Your call entirely:
					leetcode is work for most and leisure for some.
				{/if}
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>

		<Form.Field {form} name="appeal">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>
						How is it for you? <span class="text-muted-foreground">(optional)</span>
					</Form.Label>
					<div {...props}>
						<SegmentedControl
							value={$formData.appeal ?? ''}
							onValueChange={(v) => ($formData.appeal = v ? (v as TaskAppeal) : undefined)}
							items={[
								{ value: 'dread', label: 'Not my thing' },
								{ value: 'love', label: 'Love it' }
							]}
							aria-label="How is it for you"
						/>
					</div>
				{/snippet}
			</Form.Control>
			<Form.Description>
				A pursuit you're forcing through gets a first step and never counts as something you'd lose
				hours to; one you love earns landing room when your stopping dial is on.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>

		<div class="grid grid-cols-2 gap-3">
			{#if $formData.kind !== 'eternal'}
				<Form.Field {form} name="progress.total">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>The finish line</Form.Label>
							<Stepper
								id={props.id}
								name={props.name}
								min={0}
								bind:value={$formData.progress.total}
								suffix={$formData.progress.unit}
								aria-label="The finish line"
							/>
						{/snippet}
					</Form.Control>
					{#if prefill?.progress?.total && $formData.progress.total === prefill.progress.total && $formData.kind === 'finish-game'}
						<Form.Description>HowLongToBeat estimate; adjust to taste.</Form.Description>
					{/if}
					<Form.FieldErrors />
				</Form.Field>
			{/if}

			{#if !hasSlider}
				<Form.Field
					{form}
					name="progress.current"
					class={$formData.kind === 'eternal' ? 'col-span-2' : ''}
				>
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>
								{$formData.kind === 'eternal'
									? 'How much is already behind you?'
									: 'Where are you already?'}
							</Form.Label>
							<Stepper
								id={props.id}
								name={props.name}
								min={0}
								allowEmpty={false}
								value={$formData.progress.current}
								onValueChange={(v) => ($formData.progress.current = v ?? 0)}
								suffix={$formData.progress.unit}
								aria-label="Where are you already"
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			{/if}
		</div>

		{#if hasSlider}
			<!-- The endowed-progress hook made touchable: the slider's fill IS the
			     progress bar, and the typed field stays for exact numbers. -->
			<Form.Field {form} name="progress.current">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Where are you already?</Form.Label>
						<div class="flex items-end gap-3">
							<Slider
								id={props.id}
								min={0}
								max={$formData.progress.total ?? 100}
								step={1}
								showValue
								formatValue={(v) => `${v} ${$formData.progress.unit}`}
								value={$formData.progress.current}
								onValueChange={(v) => ($formData.progress.current = v)}
								aria-label="Where are you already"
								class="min-w-0 flex-1"
							/>
							<Input
								type="number"
								inputmode="decimal"
								min="0"
								step="any"
								name={props.name}
								class="h-9 w-20 shrink-0 text-right tabular-nums"
								aria-label="Exact progress, {$formData.progress.unit}"
								bind:value={$formData.progress.current}
							/>
						</div>
					{/snippet}
				</Form.Control>
				{#if pct != null && pct > 0}
					<Form.Description>Already {pct}% there. A nice head start.</Form.Description>
				{/if}
				<Form.FieldErrors />
			</Form.Field>
		{/if}

		{#if $formData.kind === 'eternal'}
			<p class="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
				A lifelong practice: log time, watch it grow. No finish line, no target date, ever. That's
				the point.
			</p>
		{:else}
			<Form.Field {form} name="targetDate">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label
							>Target date <span class="text-muted-foreground">(optional)</span></Form.Label
						>
						<DateField
							{...props}
							bind:value={$formData.targetDate}
							clearable
							quickSets={[
								{ label: 'In a month', offsetDays: 30 },
								{ label: 'In 3 months', offsetDays: 90 }
							]}
						/>
					{/snippet}
				</Form.Control>
			</Form.Field>
		{/if}

		{#if goals.length}
			<Form.Field {form} name="linkedGoalLabel">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Advances a practice <span class="text-muted-foreground">(optional)</span>
						</Form.Label>
						<Select.Root
							type="single"
							bind:value={
								() => $formData.linkedGoalLabel ?? '',
								(v) => ($formData.linkedGoalLabel = v || undefined)
							}
							name={props.name}
						>
							<Select.Trigger {...props} class="w-full min-w-0">
								<span class="truncate">{$formData.linkedGoalLabel ?? 'None'}</span>
							</Select.Trigger>
							<Select.Content>
								<Select.Item value="" label="None" />
								{#each goals as g (g.label)}
									<Select.Item value={g.label} label={g.label} />
								{/each}
							</Select.Content>
						</Select.Root>
					{/snippet}
				</Form.Control>
			</Form.Field>
		{/if}

		<div class="flex justify-end gap-2 pt-1">
			<Form.Button variant="ghost" type="button" onclick={() => (open = false)}>Cancel</Form.Button>
			<Form.Button disabled={$submitting}>
				{$submitting ? 'Saving…' : pursuit ? 'Save' : 'Start the pursuit'}
			</Form.Button>
		</div>
	</form>
</ResponsiveModal>
