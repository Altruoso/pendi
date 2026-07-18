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
	function toggleNature(tag: NatureTag) {
		const cur = $formData.nature ?? [];
		$formData.nature = cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag];
	}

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
					<div class="flex flex-wrap gap-1.5" {...props}>
						{#each NATURES as n (n.v)}
							{@const on = ($formData.nature ?? []).includes(n.v)}
							<button
								type="button"
								class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
									? 'border-primary/50 bg-primary/10 font-medium'
									: 'text-muted-foreground hover:bg-muted'}"
								aria-pressed={on}
								title={n.d}
								onclick={() => toggleNature(n.v)}
							>
								{n.l}
							</button>
						{/each}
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
					<div class="flex flex-wrap gap-1.5" {...props}>
						{#each [{ v: 'dread', l: 'Not my thing' }, { v: 'love', l: 'Love it' }] as a (a.v)}
							{@const on = $formData.appeal === a.v}
							<button
								type="button"
								class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
									? 'border-primary/50 bg-primary/10 font-medium'
									: 'text-muted-foreground hover:bg-muted'}"
								aria-pressed={on}
								onclick={() => ($formData.appeal = on ? undefined : (a.v as TaskAppeal))}
							>
								{a.l}
							</button>
						{/each}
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
		</div>

		{#if pct != null && pct > 0}
			<div class="space-y-1">
				<div class="flex h-1.5 overflow-hidden rounded-full bg-muted">
					<div class="bg-primary" style="width:{pct}%"></div>
				</div>
				<p class="text-xs text-muted-foreground">Already {pct}% there.</p>
			</div>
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
						<Input {...props} type="date" bind:value={$formData.targetDate} />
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
