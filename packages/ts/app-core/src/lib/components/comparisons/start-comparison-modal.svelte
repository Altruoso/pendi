<script lang="ts">
	// "Track something together" — the one create surface, reached from a friend's
	// page, a circle's page, or straight off a tracker you already keep. The
	// audience is fixed when you arrive from a relationship and picked here when
	// you arrive from a tracker; everything else is the same form, filling
	// CreateComparisonRequest field for field so the manual path and any future
	// assistant path cannot drift.
	//
	// It VALIDATES against that request too, not merely against a copy of its
	// field names. The schema below is `CreateComparisonRequest` itself, extended
	// in three places and restated in none: the two ids it declares as
	// `z.string()` are tightened to `.min(1)`, because an empty string is what
	// "nothing picked yet" looks like on a picker; and `name` is re-checked after
	// a trim, so a name of spaces is caught here rather than sent as an empty one.
	// Every length and sign limit — 80, 24, 16, nonnegative — comes from the
	// request, including the `maxlength` on the two text inputs, which is READ off
	// the schema rather than typed in beside it.
	//
	// Picking a tracker PREFILLS the shared metric's name, unit and emoji — a
	// convenience, never a commitment: every prefilled field stays editable, and
	// once you have touched one it is yours and nothing overwrites it.
	//
	// Sharing is not a trade. "Who puts a tracker in" decides what the people
	// being invited join AS: participants who put one in too, or watchers who see
	// how yours is going and put nothing in. The creator is always a participant
	// either way — `trackerId` below stays required — so one of these can never
	// exist with nobody having agreed to be seen.
	import { untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		CreateComparisonRequest,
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

	/**
	 * The wire request, tightened only where a picker's "nothing yet" needs a
	 * name. `audienceId` and `trackerId` are `z.string()` on the wire — the
	 * service resolves them, and an empty one is a 400 — so `.min(1)` here says
	 * the same refusal in the form's own words, next to the control that answers
	 * it, instead of a round trip.
	 *
	 * `name` is re-checked AFTER the trim because the shared `min(1)` runs before
	 * it: a name of three spaces satisfies the schema and trims away to nothing.
	 * Nothing else is redeclared — a limit written twice is a limit that will one
	 * day be two different numbers.
	 */
	const StartComparisonForm = CreateComparisonRequest.extend({
		audienceId: CreateComparisonRequest.shape.audienceId.min(1, 'Pick who this is with.'),
		trackerId: CreateComparisonRequest.shape.trackerId.min(1, 'Pick one of your trackers.'),
		name: CreateComparisonRequest.shape.name.trim().min(1, 'Give this a name.')
	});

	// The typing limits, read off the request rather than copied beside it. An
	// input that stops where the schema stops means the length rule is kept by
	// the field, and it can never be kept WRONGLY.
	const NAME_MAX = CreateComparisonRequest.shape.name.maxLength ?? undefined;
	const UNIT_MAX = CreateComparisonRequest.shape.unit.unwrap().maxLength ?? undefined;

	const audienceFixed = $derived(!!scope && !!audienceId);

	/**
	 * The chosen tracker, as the picker's own state rather than as a read of
	 * `$formData`. That is not a stylistic preference: the prefill effect below
	 * has to WAKE on this value and then WRITE three other form fields, and an
	 * effect that reads the form store and writes it is an effect that re-runs on
	 * its own output. `picked` is the tracked source; the request field is
	 * written from it, the way `choice` writes `scope`/`audienceId`.
	 */
	let picked = $state<string | undefined>(undefined);

	/** What the invitees join as. Together is the default because it is what most
	 *  people mean by this, not because one-way is a lesser arrangement. */
	let sharing = $state('both');
	const inviteAs = $derived<ComparisonMemberKind>(sharing === 'mine' ? 'watcher' : 'participant');
	// Once a field has been edited by hand it belongs to the user; a later
	// tracker change stops writing over it.
	//
	// These are NOT superforms' `$tainted`, and cannot be. Tainted is set by any
	// write to `$formData`, the prefill's own writes included — so the moment a
	// first tracker pick fills the name, tainted can no longer tell "we wrote
	// this" from "they typed this", and every later pick would leave the name
	// frozen at the first tracker's.
	let touched = $state({ name: false, unit: false, emoji: false });

	// The audience picker's own state, used only when no audience was handed in.
	// Encoded `friend:<userId>` / `circle:<circleId>` so one Select covers both
	// kinds without a second control — the same one-field-keyed-by-scope shape
	// the request itself uses.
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

	/**
	 * A fresh form. `scope` has no "nobody picked yet" value — both of its values
	 * name a real audience — so an unpicked form sits on the incoming one (or
	 * `friend`) and it is `audienceId` that carries the emptiness. That is the
	 * right field for it: "who is this with" was asked once, by the Select, and
	 * that is where its answer's error belongs.
	 */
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
					// short of. A typed 0 is a goal of zero and is kept as one; a typed
					// negative is refused by the field, never rounded up into one.
					target: f.data.target,
					trackerId: f.data.trackerId,
					// Sent explicitly, both ways: the user answered this question on the
					// form, so the wire says what they said rather than leaning on the
					// absent case meaning the same thing.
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

	// Re-seed on every opening: a form that remembers an abandoned draft offers it
	// back as if it were a decision.
	//
	// `untrack` is load-bearing, not tidiness. `loadAudiences` READS `options`
	// before its first await, so without it this effect depends on the very state
	// its own fetch assigns — the audience list landing would re-run the reset and
	// wipe whatever the user had already typed or picked. The only thing that may
	// re-seed this form is `open` going true.
	$effect(() => {
		if (!open) return;
		untrack(() => {
			reset({ data: seed() });
			picked = trackerId;
			sharing = 'both';
			choice = '';
			touched = { name: false, unit: false, emoji: false };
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

	// The controls that are UI state rather than fields — the tracker pick, the
	// encoded audience choice, the sharing arrangement — writing their answers
	// into the request. Tracked on those values only, with every write untracked,
	// so this can never turn into a form that re-runs on its own output.
	//
	// Answering also clears the question. Neither a Select nor a group of buttons
	// fires an `input` event, so superforms' own per-field revalidation never runs
	// for these two, and "Pick who this is with." would otherwise sit under a
	// control that has just been answered until the next press of Send. Errors
	// only — the values are already written, right above.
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

	// The prefill. Runs whenever the chosen tracker (or the tracker itself)
	// changes, and only fills what the user has not made their own.
	$effect(() => {
		const id = picked;
		if (!id) return;
		const t = trackerState.resolve(id);
		if (!t) return;
		untrack(() => {
			if (!touched.name) $formData.name = t.name;
			if (!touched.unit) $formData.unit = t.unit ?? '';
			if (!touched.emoji) $formData.emoji = t.emoji;
		});
	});

	/**
	 * "Both of us" reads wrong for a circle and "Everyone" reads wrong for one
	 * friend, so the label follows the audience. The MEANING is identical.
	 *
	 * The same rule governs `sharingNote` below, and it is grammar and not
	 * decoration: a circle label is a group, so it takes a plural verb and plural
	 * company. "Book Club sees how yours is going … someone to keep you honest"
	 * is the sentence a group audience turns into nonsense, and it introduces the
	 * least familiar arrangement in the feature, which is the worst place for a
	 * reader to trip.
	 */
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
			<!-- What picking one SHARES is said by the list itself, once, for every
			     door into contributing — see tracker-pick-list.svelte. This is the
			     other half of that sentence and the half only a create form owes:
			     naming one tracker does not put the rest of them in the room. -->
			<p class="text-xs text-muted-foreground">The rest of your trackers stay yours.</p>
			<Form.FieldErrors />
		</Form.Field>

		<div class="space-y-1.5">
			<p class="text-xs font-medium">Who puts a tracker in</p>
			<SegmentedControl
				bind:value={sharing}
				onValueChange={(v) => {
					// The control allows deselecting; there is no third arrangement, so
					// an empty value falls back to the default rather than leaving the
					// row with nothing lit and the form silently meaning "together".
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
					     nothing in. This label names the metric, so it tracks. Mirrored
					     field-for-field by the edit form in `pages/comparison.svelte` — the
					     two are the same fields twice and have to read as one form. -->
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
						<Input
							{...props}
							bind:value={$formData.name}
							oninput={() => (touched.name = true)}
							maxlength={NAME_MAX}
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
							maxlength={UNIT_MAX}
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
						<!-- An emptied number input hands back `null`, which is neither a
						     goal nor the absence of one; `undefined` is how this field
						     spells "no shared default". Nothing else is normalised here —
						     a typed negative reaches the validator and comes back as a
						     field error, because clamping it to 0 would silently swap it
						     for a goal OF zero, which is a real and different statement. -->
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
		<!-- A DEFAULT, not one line across everybody. Anyone measured against a goal
		     on their own tracker is measured against that one, in their own unit —
		     "8 of 12 cups" and "3 of 8 litres" are both real days and neither is the
		     other. Mirrored word for word by the edit form in `pages/comparison.svelte`. -->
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
