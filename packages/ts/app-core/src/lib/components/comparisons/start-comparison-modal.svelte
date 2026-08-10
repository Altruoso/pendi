<script lang="ts">
	// "Track something together" — the one create surface, reached from a friend's
	// page, a circle's page, or straight off a tracker you already keep. The
	// audience is fixed when you arrive from a relationship and picked here when
	// you arrive from a tracker; everything else is the same form, filling
	// CreateComparisonRequest field for field so the manual path and any future
	// assistant path cannot drift.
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
	import type {
		Circle,
		ComparisonMemberKind,
		ComparisonScope,
		TrackerComparison
	} from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import EmojiPicker from '@pendi/ui/emoji-picker';
	import * as Select from '@pendi/ui/select';
	import { api } from '$lib/api.js';
	import { comparisons } from '$lib/comparisons.svelte.js';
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

	let picked = $state<string | undefined>(undefined);
	let name = $state('');
	let unit = $state('');
	let emoji = $state<string | undefined>(undefined);
	let goal = $state<number | null>(null);
	let saving = $state(false);
	/** What the invitees join as. Together is the default because it is what most
	 *  people mean by this, not because one-way is a lesser arrangement. */
	let sharing = $state('both');
	const inviteAs = $derived<ComparisonMemberKind>(sharing === 'mine' ? 'watcher' : 'participant');
	// Once a field has been edited by hand it belongs to the user; a later
	// tracker change stops writing over it.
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
			picked = trackerId;
			name = '';
			unit = '';
			emoji = undefined;
			goal = null;
			choice = '';
			sharing = 'both';
			touched = { name: false, unit: false, emoji: false };
			void loadAudiences();
		});
	});

	// The prefill. Runs whenever the chosen tracker changes, and only fills what
	// the user has not made their own.
	$effect(() => {
		const id = picked;
		if (!id) return;
		const t = trackerState.resolve(id);
		if (!t) return;
		if (!touched.name) name = t.name;
		if (!touched.unit) unit = t.unit ?? '';
		if (!touched.emoji) emoji = t.emoji;
	});

	const resolvedScope = $derived<ComparisonScope | undefined>(
		audienceFixed ? scope : choice ? (choice.split(':')[0] as ComparisonScope) : undefined
	);
	const resolvedAudienceId = $derived(
		audienceFixed ? audienceId : choice ? choice.slice(choice.indexOf(':') + 1) : ''
	);
	const chosenLabel = $derived(
		audienceFixed ? (audienceLabel ?? '') : (options?.find((o) => o.value === choice)?.label ?? '')
	);
	const canSave = $derived(
		!!picked && !!name.trim() && !!resolvedScope && !!resolvedAudienceId && !saving
	);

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

	async function submit() {
		if (!picked || !resolvedScope || !resolvedAudienceId) return;
		saving = true;
		try {
			const created = await comparisons.create({
				scope: resolvedScope,
				audienceId: resolvedAudienceId,
				name: name.trim(),
				unit: unit.trim() || undefined,
				emoji: emoji || undefined,
				// Absent means the group is simply tracking, with nothing to fall
				// short of. A typed 0 is a goal of zero and is kept as one.
				target: goal === null || !Number.isFinite(goal) ? undefined : Math.max(0, goal),
				trackerId: picked,
				// Sent explicitly, both ways: the user answered this question on the
				// form, so the wire says what they said rather than leaning on the
				// absent case meaning the same thing.
				inviteAs
			});
			toast.success(chosenLabel ? `Offer sent to ${chosenLabel}.` : 'Offer sent.');
			open = false;
			onCreated?.(created);
		} catch {
			toast.error("Couldn't start that just now.");
		} finally {
			saving = false;
		}
	}
</script>

<ResponsiveModal
	bind:open
	title="Track something together"
	description="One thing to keep an eye on, day by day."
	class="sm:max-w-md"
>
	<div class="space-y-4">
		{#if !audienceFixed}
			<div class="space-y-1.5">
				<Label for="cmp-audience" class="text-xs">With</Label>
				{#if options === undefined}
					<div class="h-9 animate-pulse rounded-lg bg-muted"></div>
				{:else if options.length}
					<Select.Root type="single" bind:value={choice}>
						<Select.Trigger id="cmp-audience" class="w-full">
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
			</div>
		{/if}

		<div class="space-y-1.5">
			<p id="cmp-tracker-label" class="text-xs font-medium">Your tracker</p>
			<TrackerPickList bind:value={picked} labelledBy="cmp-tracker-label" />
			<!-- What picking one SHARES is said by the list itself, once, for every
			     door into contributing — see tracker-pick-list.svelte. This is the
			     other half of that sentence and the half only a create form owes:
			     naming one tracker does not put the rest of them in the room. -->
			<p class="text-xs text-muted-foreground">The rest of your trackers stay yours.</p>
		</div>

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

		<div class="space-y-1.5">
			<!-- "Tracking" for the thing, "watching" only for the person who puts
			     nothing in. This label names the metric, so it tracks. Mirrored
			     field-for-field by the edit form in `pages/comparison.svelte` — the two
			     are the same fields twice and have to read as one form. -->
			<Label for="cmp-name" class="text-xs">What you're tracking</Label>
			<div class="flex gap-2">
				<EmojiPicker
					value={emoji}
					onSelect={(e) => {
						touched.emoji = true;
						emoji = e;
					}}
					title="Pick an emoji for this"
				/>
				<Input
					id="cmp-name"
					bind:value={name}
					oninput={() => (touched.name = true)}
					maxlength={80}
					placeholder="Water, gym visits, pages read…"
				/>
			</div>
		</div>

		<div class="grid grid-cols-2 gap-2">
			<div class="space-y-1.5">
				<Label for="cmp-unit" class="text-xs">Unit</Label>
				<Input
					id="cmp-unit"
					bind:value={unit}
					oninput={() => (touched.unit = true)}
					maxlength={24}
					placeholder="glasses"
				/>
			</div>
			<div class="space-y-1.5">
				<Label for="cmp-goal" class="text-xs">Shared daily goal</Label>
				<Input id="cmp-goal" type="number" min="0" step="any" bind:value={goal} placeholder="—" />
			</div>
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
			<Button variant="ghost" onclick={() => (open = false)} disabled={saving}>Cancel</Button>
			<Button disabled={!canSave} onclick={submit}>
				{saving ? 'Sending…' : 'Send the offer'}
			</Button>
		</div>
	</div>
</ResponsiveModal>
