<script lang="ts">
	import { toast } from 'svelte-sonner';
	import {
		CreatePursuitRequest,
		type Goal,
		type NatureTag,
		type Pursuit,
		type PursuitKind,
		type LibraryItem,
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
	import DateField from '@pendi/ui/date-field';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { ToggleGroup, ToggleGroupItem } from '@pendi/ui/toggle-group';
	import { Button } from '@pendi/ui/button';
	import { Label } from '@pendi/ui/label';
	import { Image as ImageIcon, ImagePlus, LoaderCircle, Trash2 } from '@lucide/svelte';
	import CoverPicker, { type CoverSelection } from './cover-picker.svelte';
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
	const natureOrder = (t: string) => NATURES.findIndex((n) => n.v === t);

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
	// NOTE: `imageUrl` is deliberately NOT seeded or sent. On edit the wire
	// value is derived (a presigned custom cover while one is set, a dead url
	// right after removing one), and round-tripping it would poison the stored
	// provider art. The cover preview reads it separately (coverUrl below);
	// covers change only through the dedicated cover endpoints.
	const seed = (): CreatePursuitRequest => ({
		title: pursuit?.title ?? prefill?.title ?? '',
		kind: kindSeed(),
		nature: pursuit?.nature ?? prefill?.nature ?? natureDefaultsForKind(kindSeed()),
		progress: pursuit?.progress ??
			prefill?.progress ?? { unit: 'hours', current: 0, minPerUnit: 60 },
		mediaId: pursuit?.mediaId ?? prefill?.mediaId,
		targetDate: pursuit?.targetDate ?? prefill?.targetDate,
		linkedGoalLabel: pursuit?.linkedGoalLabel ?? prefill?.linkedGoalLabel,
		appeal: pursuit?.appeal
	});

	// ── Cover (a LINK to an image library item, over any provider art) ─────
	// "Change" opens the shared picker (source alternatives + library +
	// upload). On an existing pursuit a choice commits immediately - it is
	// just a link. A NEW pursuit has no id yet, so the picked library item is
	// staged and linked right after the save creates it; the upload itself
	// already lives in the library either way, so Cancel loses nothing.
	let pickerOpen = $state(false);
	let coverUrl = $state<string | null>(null);
	let hasCustomCover = $state(false);
	let pendingItem = $state<LibraryItem | null>(null);
	let coverBusy = $state(false);

	const optionsLoader = $derived.by(() => {
		const p = pursuit;
		return p?.mediaId ? () => api.getPursuitCoverOptions(p.id).then((r) => r.options) : null;
	});

	async function applyPick(choice: CoverSelection) {
		if (pursuit) {
			const updated = await api.setPursuitCover(
				pursuit.id,
				choice.source === 'provider'
					? { source: 'provider', url: choice.url }
					: { source: 'library', itemId: choice.item.id }
			);
			coverUrl = updated.imageUrl ?? null;
			hasCustomCover = Boolean(updated.coverItemId);
			onSaved(updated);
		} else if (choice.source === 'library') {
			pendingItem = choice.item;
			coverUrl = choice.item.url;
		}
	}

	function clearPendingCover() {
		pendingItem = null;
		coverUrl = pursuit?.imageUrl ?? prefill?.imageUrl ?? null;
	}

	/** Unlink only - the image stays in the library, so nothing to confirm. */
	async function removeCustomCover() {
		if (!pursuit || coverBusy) return;
		coverBusy = true;
		try {
			const updated = await api.clearPursuitCover(pursuit.id);
			coverUrl = updated.imageUrl ?? null;
			hasCustomCover = false;
			onSaved(updated);
			toast.success('Back to the original art. The image stays in your library.');
		} catch {
			toast.error("Couldn't remove that cover.");
		} finally {
			coverBusy = false;
		}
	}

	const form = superForm(defaults(seed(), zod4(CreatePursuitRequest)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(CreatePursuitRequest),
		resetForm: false,
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			// An eternal practice carries no finish line or target date — strip
			// anything left over from a kind switch mid-edit. imageUrl is
			// stripped belt-and-braces with the seed above: this editor never
			// writes provider art (covers go through the cover endpoints).
			const data = {
				...(f.data.kind === 'eternal'
					? {
							...f.data,
							progress: { ...f.data.progress, total: undefined },
							targetDate: undefined
						}
					: f.data),
				imageUrl: undefined
			};
			try {
				let saved = pursuit
					? await api.updatePursuit(pursuit.id, data)
					: await api.createPursuit(data);
				if (pendingItem) {
					try {
						saved = await api.setPursuitCover(saved.id, {
							source: 'library',
							itemId: pendingItem.id
						});
					} catch {
						toast.error("Saved, but the cover didn't link. Try it again from Edit.");
					}
				}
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
		if (open) {
			reset({ data: seed() });
			pendingItem = null;
			coverUrl = pursuit?.imageUrl ?? prefill?.imageUrl ?? null;
			hasCustomCover = Boolean(pursuit?.coverItemId);
		}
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

		<!-- Cover: a link to an image in the user's library, over any provider
		     art. Choosing opens the shared picker; unlinking keeps the image. -->
		<div class="space-y-2">
			<Label id="pursuit-cover-label"
				>Cover <span class="text-muted-foreground">(optional)</span></Label
			>
			<div class="flex items-center gap-3">
				{#if coverUrl}
					<img src={coverUrl} alt="" class="h-20 w-14 shrink-0 rounded-lg border object-cover" />
				{:else}
					<span
						class="flex h-20 w-14 shrink-0 items-center justify-center rounded-lg border border-dashed text-muted-foreground"
					>
						<ImageIcon class="size-5" />
					</span>
				{/if}
				<div class="min-w-0 space-y-1.5">
					<div class="flex flex-wrap gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							aria-labelledby="pursuit-cover-label"
							disabled={coverBusy || $submitting}
							onclick={() => (pickerOpen = true)}
						>
							{#if coverBusy}
								<LoaderCircle class="size-4 animate-spin" />
							{:else}
								<ImagePlus class="size-4" />
							{/if}
							{coverUrl ? 'Change' : 'Add a cover'}
						</Button>
						{#if pendingItem}
							<Button
								type="button"
								variant="ghost"
								size="sm"
								disabled={coverBusy || $submitting}
								onclick={clearPendingCover}
							>
								Undo pick
							</Button>
						{:else if hasCustomCover && pursuit}
							<Button
								type="button"
								variant="ghost"
								size="sm"
								class="text-destructive"
								disabled={coverBusy || $submitting}
								onclick={removeCustomCover}
							>
								<Trash2 class="size-4" /> Remove
							</Button>
						{/if}
					</div>
					<p class="text-xs text-muted-foreground">
						{#if pendingItem}
							Links with the save. The image is already in your library.
						{:else if hasCustomCover}
							Your own cover, from your library. Removing it only unlinks the image.
						{:else}
							Art from the source, your library, or a fresh upload.
						{/if}
					</p>
				</div>
			</div>
		</div>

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
							value={[...($formData.nature ?? [])]}
							onValueChange={(v) =>
								($formData.nature = [...(v as NatureTag[])].sort(
									(a, b) => natureOrder(a) - natureOrder(b)
								))}
							class="flex-wrap"
							aria-label="What kind of time is it"
						>
							{#each NATURES as n (n.v)}
								<ToggleGroupItem
									value={n.v}
									size="sm"
									variant="outline"
									title={n.d}
									class="rounded-full px-3 text-xs flex-none"
								>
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
							onValueChange={(v) => ($formData.appeal = (v || undefined) as TaskAppeal | undefined)}
							items={[
								{ value: 'dread', label: 'Not my thing' },
								{ value: 'love', label: 'Love it' }
							]}
							size="sm"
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

		{#if $formData.kind !== 'eternal' && $formData.progress.total}
			<!-- The endowed-progress lever (docs/GOALS.md): the bar IS the control.
			     Dragging it edits `current`; the steppers above stay the typed door. -->
			<div class="space-y-1">
				<Slider
					min={0}
					max={$formData.progress.total}
					step={1}
					showValue
					formatValue={(v) =>
						`${v} ${$formData.progress.unit} · ${Math.min(100, Math.round((v / ($formData.progress.total || 1)) * 100))}%`}
					value={$formData.progress.current}
					onValueChange={(v) => ($formData.progress.current = v)}
					aria-label="Where are you already"
				/>
				{#if pct != null && pct > 0}
					<p class="text-xs text-muted-foreground">Already {pct}% in. A nice head start.</p>
				{/if}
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
						<DateField
							id={props.id}
							name={props.name}
							bind:value={$formData.targetDate}
							placeholder="Someday is fine too"
							quickSets={[
								{ label: 'In a month', offsetDays: 30 },
								{ label: 'In 3 months', offsetDays: 90 }
							]}
							aria-label="Target date"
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

<CoverPicker
	bind:open={pickerOpen}
	currentUrl={coverUrl}
	currentItemId={pendingItem?.id ?? pursuit?.coverItemId ?? null}
	loadOptions={optionsLoader}
	onPick={applyPick}
/>
