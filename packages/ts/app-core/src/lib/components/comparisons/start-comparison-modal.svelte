<script lang="ts">
	// "Track something together" — the one create surface. It VALIDATES against
	// `CreateComparisonRequest` rather than a copy of its field names:
	// `StartComparisonForm` is that request with four fields extended and nothing
	// restated (`comparison-forms.ts`). "Who puts a tracker in" decides what the
	// invitees join AS, and the creator is a participant either way — `trackerId`
	// stays required — so one of these can never exist with nobody agreeing to be
	// seen.
	import { untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		type Circle,
		type ComparisonMemberKind,
		type ComparisonScope,
		type TrackerComparison
	} from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import EmojiPicker from '@pendi/ui/emoji-picker';
	import * as Select from '@pendi/ui/select';
	import { api } from '$lib/api.js';
	import { StartComparisonForm } from '$lib/comparison-forms.js';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { trackerState } from '$lib/tracker-state.svelte.js';
	import TrackerPickList from './tracker-pick-list.svelte';

	let {
		open = $bindable(false),
		scope,
		audienceId,
		audienceLabel,
		trackerId,
		onCreated
	}: {
		open?: boolean;
		/** Fixed audience kind. Omit (with `audienceId`) to let the user choose. */
		scope?: ComparisonScope;
		/** A friend's user id, or a circle id — read through `scope`. */
		audienceId?: string;
		/** Who it is with, for the copy ("Sam", "Book Club"). */
		audienceLabel?: string;
		/** Pre-chosen series, when this opened from a tracker you already keep. */
		trackerId?: string;
		onCreated?: (c: TrackerComparison) => void;
	} = $props();

	const audienceFixed = $derived(!!scope && !!audienceId);

	/** The chosen tracker, as the picker's own state rather than a read of
	 *  `$formData`: the prefill effect below WAKES on this and WRITES three other
	 *  form fields, and an effect that reads the form store and writes it re-runs
	 *  on its own output. */
	let picked = $state<string | undefined>(undefined);

	/** What the invitees join as. */
	let sharing = $state('both');
	const inviteAs = $derived<ComparisonMemberKind>(sharing === 'mine' ? 'watcher' : 'participant');
	// Once a field has been edited by hand it belongs to the user; a later tracker
	// change stops writing over it. NOT superforms' `$tainted`, which cannot do
	// this: tainted is set by any write to `$formData`, the prefill's own included,
	// so a first pick would freeze the name at the first tracker's.
	let touched = $state({ name: false, unit: false, emoji: false });

	// Encoded `friend:<userId>` / `circle:<circleId>` so one Select covers both
	// kinds without a second control.
	let choice = $state('');
	let options = $state<Array<{ value: string; label: string }> | undefined>(undefined);

	async function loadAudiences() {
		if (audienceFixed || options !== undefined) return;
		const [friends, circles] = await Promise.all([
			api.getFriends().catch(() => []),
			api.getCircles().catch((): Circle[] => [])
		]);
		options = [
			...friends
				.filter((f) => f.status === 'accepted')
				.map((f) => ({ value: `friend:${f.user.id}`, label: f.user.name })),
			...circles.map((c) => ({
				value: `circle:${c.id}`,
				label: `${c.emoji ? `${c.emoji} ` : ''}${c.name}`
			}))
		];
	}

	/** A fresh form. `scope` has no "nobody picked yet" value — both of its values
	 *  name a real audience — so an unpicked form sits on the incoming one and it
	 *  is `audienceId` that carries the emptiness, which is also where the Select's
	 *  error belongs. */
	function seed() {
		return {
			scope: scope ?? ('friend' as ComparisonScope),
			audienceId: audienceId ?? '',
			name: '',
			unit: '',
			emoji: undefined,
			target: undefined,
			trackerId: trackerId ?? '',
			inviteAs: 'participant' as ComparisonMemberKind
		};
	}

	const form = superForm(defaults(seed(), zod4(StartComparisonForm)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a failed
		// save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(StartComparisonForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				const created = await comparisons.create({
					scope: f.data.scope,
					audienceId: f.data.audienceId,
					name: f.data.name,
					unit: f.data.unit?.trim() || undefined,
					emoji: f.data.emoji || undefined,
					// Absent means the group is simply tracking, with nothing to fall
					// short of. A typed 0 is a goal OF zero and is kept as one.
					target: f.data.target,
					trackerId: f.data.trackerId,
					// Sent explicitly both ways: the user answered this on the form, so
					// the wire says what they said rather than leaning on the absent case
					// meaning the same thing.
					inviteAs: f.data.inviteAs
				});
				toast.success(chosenLabel ? `Offer sent to ${chosenLabel}.` : 'Offer sent.');
				open = false;
				onCreated?.(created);
			} catch (e) {
				toast.error(errorMessage(e, "Couldn't start that just now."));
			}
		}
	});
	const { form: formData, enhance, submitting, reset, validate } = form;

	/** A named function and not only an effect: re-opening the modal on the SAME
	 *  tracker writes a value that was already there, so nothing invalidates and no
	 *  effect wakes — and yet the form has just been emptied and needs filling. The
	 *  re-seed calls this itself for that case. */
	function prefillFrom(id: string | undefined) {
		if (!id) return;
		const t = trackerState.resolve(id);
		if (!t) return;
		if (!touched.name) $formData.name = t.name;
		if (!touched.unit) $formData.unit = t.unit ?? '';
		if (!touched.emoji) $formData.emoji = t.emoji;
	}

	// Re-seed on every opening: a form that remembers an abandoned draft offers it
	// back as if it were a decision. `untrack` is load-bearing — `loadAudiences`
	// READS `options` before its first await and `prefillFrom` reads the tracker
	// cache, so without it either fetch landing would re-run the reset and wipe
	// what the user had typed. Only `open` going true may re-seed this form.
	$effect(() => {
		if (!open) return;
		untrack(() => {
			reset({ data: seed() });
			picked = trackerId;
			sharing = 'both';
			choice = '';
			touched = { name: false, unit: false, emoji: false };
			// After the flags above, not before: a fresh form must not inherit the
			// last session's idea of which fields the user had claimed.
			prefillFrom(trackerId);
			void loadAudiences();
		});
	});

	const resolvedScope = $derived<ComparisonScope | undefined>(
		audienceFixed ? scope : choice ? (choice.split(':')[0] as ComparisonScope) : undefined
	);
	const resolvedAudienceId = $derived(
		audienceFixed ? (audienceId ?? '') : choice ? choice.slice(choice.indexOf(':') + 1) : ''
	);
	const chosenLabel = $derived(
		audienceFixed ? (audienceLabel ?? '') : (options?.find((o) => o.value === choice)?.label ?? '')
	);

	// The controls that are UI state rather than fields, writing their answers into
	// the request. Answering also clears the question: neither a Select nor a group
	// of buttons fires an `input` event, so superforms' per-field revalidation
	// never runs for these two and "Pick who this is with." would sit under a
	// control that has just been answered until the next press of Send.
	$effect(() => {
		const s = resolvedScope;
		const a = resolvedAudienceId;
		const t = picked ?? '';
		const kind = inviteAs;
		untrack(() => {
			if (s) $formData.scope = s;
			$formData.audienceId = a;
			$formData.trackerId = t;
			$formData.inviteAs = kind;
			if (a) void validate('audienceId', { update: 'errors' });
			if (t) void validate('trackerId', { update: 'errors' });
		});
	});

	// The prefill, for the two ways the answer can change while the form is up: a
	// different tracker picked, and the chosen tracker's row landing late (the
	// cache read below is what wakes this when the fetch returns).
	$effect(() => {
		const id = picked;
		if (!id) return;
		if (!trackerState.resolve(id)) return;
		untrack(() => prefillFrom(id));
	});

	/** "Both of us" reads wrong for a circle and "Everyone" reads wrong for one
	 *  friend, so the label follows the audience; the MEANING is identical. Same
	 *  rule for `sharingNote` below, where it is grammar: a circle label is a
	 *  group and takes a plural verb and plural company. */
	const togetherLabel = $derived(resolvedScope === 'circle' ? 'Everyone' : 'Both of us');
	const isCircle = $derived(resolvedScope === 'circle');
	const sharingNote = $derived(
		inviteAs === 'watcher'
			? isCircle
				? chosenLabel
					? `Everyone in ${chosenLabel} sees how yours is going and puts nothing in — people to keep you honest.`
					: 'Everyone in it sees how yours is going and puts nothing in — people to keep you honest.'
				: chosenLabel
					? `${chosenLabel} sees how yours is going and puts nothing in — someone to keep you honest.`
					: 'They see how yours is going and put nothing in — someone to keep you honest.'
			: isCircle
				? chosenLabel
					? `Everyone in ${chosenLabel} puts in one tracker of their own.`
					: 'Everyone puts in one tracker of their own.'
				: chosenLabel
					? `You and ${chosenLabel} each put in one tracker of your own.`
					: 'You each put in one tracker of your own.'
	);
</script>

<ResponsiveModal
	bind:open
	title="Track something together"
	description="One thing to keep an eye on, day by day."
	class="sm:max-w-md"
>
	<form method="POST" use:enhance class="space-y-4">
		{#if !audienceFixed}
			<Form.Field {form} name="audienceId" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs">With</Form.Label>
						{#if options === undefined}
							<div class="h-9 animate-pulse rounded-lg bg-muted"></div>
						{:else if options.length}
							<Select.Root type="single" bind:value={choice}>
								<Select.Trigger {...props} class="w-full">
									{chosenLabel || 'Choose a friend or a circle'}
								</Select.Trigger>
								<Select.Content>
									{#each options as o (o.value)}
										<Select.Item value={o.value} label={o.label} />
									{/each}
								</Select.Content>
							</Select.Root>
						{:else}
							<p class="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
								This one is for two. Add a friend or start a circle, and it'll be here.
							</p>
						{/if}
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		{/if}

		<!-- No `Form.Control` on this one, deliberately: the list is a labelled
		     GROUP of buttons, not a single focusable control, and handing it a
		     control's id and aria would claim a shape it does not have. The field
		     wrapper is here for the one thing it does owe — somewhere for "you
		     haven't picked one yet" to appear, right under the list that asks. -->
		<Form.Field {form} name="trackerId" class="space-y-1.5">
			<p id="cmp-tracker-label" class="text-xs font-medium">Your tracker</p>
			<TrackerPickList bind:value={picked} labelledBy="cmp-tracker-label" />
			<!-- What picking one SHARES is said once by tracker-pick-list.svelte. This
			     is the half only a create form owes: naming one tracker does not put
			     the rest of them in the room. -->
			<p class="text-xs text-muted-foreground">The rest of your trackers stay yours.</p>
			<Form.FieldErrors />
		</Form.Field>

		<div class="space-y-1.5">
			<p class="text-xs font-medium">Who puts a tracker in</p>
			<SegmentedControl
				bind:value={sharing}
				onValueChange={(v) => {
					// The control allows deselecting and there is no third arrangement,
					// so an empty value falls back rather than leaving the row with
					// nothing lit and the form silently meaning "together".
					if (!v) sharing = 'both';
				}}
				items={[
					{ value: 'both', label: togetherLabel },
					{ value: 'mine', label: 'Just me' }
				]}
				size="sm"
				aria-label="Who puts a tracker in"
			/>
			<p class="text-xs text-muted-foreground">{sharingNote}</p>
		</div>

		<Form.Field {form} name="name" class="space-y-1.5">
			<Form.Control>
				{#snippet children({ props })}
					<!-- "Tracking" for the thing, "watching" only for the person who puts
					     nothing in; this label names the metric. Mirrored field for field
					     by the edit form in `pages/comparison.svelte`. -->
					<Form.Label class="text-xs">What you're tracking</Form.Label>
					<div class="flex gap-2">
						<EmojiPicker
							value={$formData.emoji}
							onSelect={(e) => {
								touched.emoji = true;
								$formData.emoji = e;
							}}
							title="Pick an emoji for this"
						/>
						<!-- No `maxlength`, deliberately, here or on any free-text field in
						     this form: a character that never appears is an absence rather
						     than feedback, and on a paste a hard stop is silent truncation
						     — the machine keeping the first N characters and discarding the
						     rest without a word. The ceiling is kept by the schema instead,
						     which takes the whole paste and says it is a little long, so
						     the words survive and the PERSON chooses which of them matter.
						     See comparison-forms.ts. -->
						<Input
							{...props}
							bind:value={$formData.name}
							oninput={() => (touched.name = true)}
							placeholder="Water, gym visits, pages read…"
						/>
					</div>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<div class="grid grid-cols-2 gap-2">
			<Form.Field {form} name="unit" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs">Unit</Form.Label>
						<Input
							{...props}
							bind:value={$formData.unit}
							oninput={() => (touched.unit = true)}
							placeholder="glasses"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field {form} name="target" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs">Shared daily goal</Form.Label>
						<!-- An emptied number input hands back `null`, which is neither a goal
					     nor the absence of one. A typed NEGATIVE is deliberately left alone
					     to reach the validator: clamping it to 0 would silently swap it for
					     a goal OF zero, which is a real and different statement. -->
						<Input
							{...props}
							type="number"
							step="any"
							bind:value={
								() => $formData.target,
								(v) =>
									($formData.target = typeof v === 'number' && Number.isFinite(v) ? v : undefined)
							}
							placeholder="—"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		</div>
		<!-- A DEFAULT, not one line across everybody: anyone measured against a goal
		     on their own tracker is measured against that one, in their own unit.
		     Mirrored word for word by the edit form in `pages/comparison.svelte`. -->
		<p class="text-xs text-muted-foreground">
			A default for anyone whose own tracker sets no goal — where somebody has one, theirs counts.
			Leave it empty to just track.
		</p>

		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={() => (open = false)} disabled={$submitting}>Cancel</Button>
			<Form.Button disabled={$submitting}>
				{$submitting ? 'Sending…' : 'Send the offer'}
			</Form.Button>
		</div>
	</form>
</ResponsiveModal>
