<script lang="ts">
	// "Watch something together" — the one create surface for a media comparison.
	//
	// Validated against `StartMediaComparisonForm`, which is the wire DTO with its
	// two ids given a `min(1)` and nothing restated. The bare DTO is NOT enough:
	// its ids are `z.string()` because the service resolves them, so an unpicked
	// title validates, the POST 400s, and a mistake the form could name under the
	// list that asked becomes a generic failure.
	//
	// The subject is DERIVED from `mediaId` server-side: title, art, catalog
	// identity and medium are all read off the caller's own playlist row, so
	// nothing here restates them — a request carrying both the row id and the
	// identity has two sources for one fact and no way to be right when they
	// disagree. The creator is always a participant (`mediaId` stays required), so
	// one of these can never exist with nobody having agreed to be seen.
	import { onMount, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		type ComparisonMemberKind,
		type ComparisonScope,
		type MediaComparison
	} from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import * as Form from '@pendi/ui/form';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { Check, Tv } from '@lucide/svelte';
	import { errorMessage } from '$lib/error-message.js';
	import { media } from '$lib/media-store.svelte.js';
	import { mediaComparisons } from '$lib/media-comparisons.svelte.js';
	import { SHARES_ON_BINDING } from '$lib/media-comparison-view.js';
	import { StartMediaComparisonForm } from '$lib/media-comparison-forms.js';

	let {
		open = $bindable(false),
		scope,
		audienceId,
		audienceLabel,
		mediaId,
		onCreated
	}: {
		open?: boolean;
		scope: ComparisonScope;
		/** A friend's user id, or a circle id — read through `scope`. */
		audienceId: string;
		/** Who it is with, for the copy ("Sam", "Book Club"). */
		audienceLabel: string;
		/** Pre-chosen title, when this opened from a row you already track. */
		mediaId?: string;
		onCreated?: (c: MediaComparison) => void;
	} = $props();

	onMount(() => void media.load());

	/** The picker's own state rather than a read of `$formData`: the effect below
	 *  has to WAKE on this and then WRITE the request field, and an effect that
	 *  reads the form store and writes it re-runs on its own output. */
	let picked = $state<string | undefined>(undefined);

	let sharing = $state('both');
	const inviteAs = $derived<ComparisonMemberKind>(sharing === 'mine' ? 'watcher' : 'participant');

	/** In-progress titles lead: something already finished has nothing left to
	 *  follow. Completed rows stay reachable — a rewatch is real — just not first. */
	const options = $derived(
		[...media.tracked].sort((a, b) => Number(!!a.completedAt) - Number(!!b.completedAt))
	);

	function seed() {
		return {
			scope,
			audienceId,
			mediaId: mediaId ?? '',
			inviteAs: 'participant' as ComparisonMemberKind
		};
	}

	const form = superForm(defaults(seed(), zod4(StartMediaComparisonForm)), {
		SPA: true,
		// superforms' SPA mode resets to the defaults otherwise, so a failed save
		// would snap back over what the user chose.
		resetForm: false,
		validators: zod4Client(StartMediaComparisonForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				const created = await mediaComparisons.create({
					scope: f.data.scope,
					audienceId: f.data.audienceId,
					mediaId: f.data.mediaId,
					// Sent explicitly BOTH ways: the person answered this question, so the
					// wire says what they said rather than leaning on the absent case
					// happening to mean the same thing.
					inviteAs: f.data.inviteAs
				});
				toast.success(`Offer sent to ${audienceLabel}.`);
				open = false;
				onCreated?.(created);
			} catch (e) {
				toast.error(errorMessage(e, "Couldn't start that just now."));
			}
		}
	});
	const { form: formData, enhance, submitting, reset, validate } = form;

	// Re-seed on every opening: a form that remembers an abandoned draft offers it
	// back as if it were a decision. `untrack` keeps the media store's own load
	// from re-running the reset and wiping a choice mid-edit.
	$effect(() => {
		if (!open) return;
		untrack(() => {
			reset({ data: seed() });
			picked = mediaId;
			sharing = 'both';
		});
	});

	// The two controls that are UI state rather than fields, writing their answers
	// into the request. Revalidating by hand because a group of buttons fires no
	// `input` event, so superforms' per-field revalidation never runs for the
	// picker and its error would sit under a list that has just been answered.
	$effect(() => {
		const m = picked ?? '';
		const kind = inviteAs;
		untrack(() => {
			$formData.mediaId = m;
			$formData.inviteAs = kind;
			if (m) void validate('mediaId', { update: 'errors' });
		});
	});

	const isCircle = $derived(scope === 'circle');
	const togetherLabel = $derived(isCircle ? 'Everyone' : 'Both of us');
	/** Four sentences, one meaning: a circle label is a group and takes a plural
	 *  verb, which is what stops "Book Club follows along" from introducing the
	 *  least familiar arrangement in the feature as nonsense. */
	const sharingNote = $derived(
		inviteAs === 'watcher'
			? isCircle
				? `Everyone in ${audienceLabel} follows how far you've got and puts nothing in.`
				: `${audienceLabel} follows how far you've got and puts nothing in.`
			: isCircle
				? `Everyone in ${audienceLabel} puts their own copy in too.`
				: `You and ${audienceLabel} each put your own copy in.`
	);
</script>

<ResponsiveModal
	bind:open
	title="Watch something together"
	description="One title, followed side by side."
	class="sm:max-w-md"
>
	<form method="POST" use:enhance class="space-y-4">
		<!-- No `Form.Control` on purpose: the list is a labelled GROUP of buttons,
		     not one focusable control, so a control's id and aria would claim a shape
		     it does not have. The field wrapper is here only to give the error
		     somewhere to appear, under the list that asks. -->
		<Form.Field {form} name="mediaId" class="space-y-1.5">
			<p id="mc-title-label" class="text-xs font-medium">Which title</p>
			{#if !media.loaded && !options.length}
				<div class="space-y-1.5">
					<div class="h-12 animate-pulse rounded-lg bg-muted"></div>
					<div class="h-12 animate-pulse rounded-lg bg-muted"></div>
				</div>
			{:else if options.length}
				<!-- `role="group"`, not `radiogroup`: a radiogroup PROMISES arrow-key
				     movement and a single tab stop, so the roles without the behaviour
				     announce "radio, 1 of 5" for an interaction that does not exist. Same
				     call `tracker-pick-list.svelte` makes. -->
				<div
					class="max-h-56 space-y-1.5 overflow-y-auto scroll-fade-y [--scroll-fade:8px]"
					role="group"
					aria-labelledby="mc-title-label"
				>
					{#each options as t (t.id)}
						{@const chosen = picked === t.id}
						<button
							type="button"
							aria-pressed={chosen}
							onclick={() => (picked = t.id)}
							class="flex w-full items-center gap-2.5 rounded-lg border p-2 text-left transition-colors {chosen
								? 'border-primary bg-primary/5'
								: 'hover:bg-muted/60'}"
						>
							{#if t.imageUrl}
								<img
									src={t.imageUrl}
									alt=""
									class="h-11 w-8 shrink-0 rounded-md object-cover"
									loading="lazy"
								/>
							{:else}
								<span
									class="flex h-11 w-8 shrink-0 items-center justify-center rounded-md bg-muted"
								>
									<Tv class="size-4 text-muted-foreground" />
								</span>
							{/if}
							<span class="min-w-0 flex-1">
								<span class="block truncate text-sm font-medium">{t.title}</span>
								<span class="block truncate text-xs text-muted-foreground">
									{t.completedAt ? 'Finished' : `${t.watchedEpisodes.length} marked`}
								</span>
							</span>
							{#if chosen}
								<Check class="size-4 shrink-0 text-primary" />
							{/if}
						</button>
					{/each}
				</div>
				<!-- From the one constant both doors read, so this sentence and the one
				     met when accepting cannot become two that almost agree. -->
				<p class="text-xs text-muted-foreground">{SHARES_ON_BINDING}</p>
			{:else}
				<div class="rounded-xl border border-dashed p-4 text-center">
					<p class="text-sm">Your playlist is empty so far.</p>
					<p class="mt-1 text-xs text-muted-foreground">
						Add a show, book or game in Life › You › Playlist, and it can be the one you follow
						together.
					</p>
				</div>
			{/if}
			<Form.FieldErrors />
		</Form.Field>

		{#if options.length}
			<div class="space-y-1.5">
				<p class="text-xs font-medium">Who puts a copy in</p>
				<SegmentedControl
					bind:value={sharing}
					onValueChange={(v) => {
						// The control allows deselecting, and there is no third arrangement,
						// so '' falls back rather than leaving the row unlit while the form
						// silently means "together".
						if (!v) sharing = 'both';
					}}
					items={[
						{ value: 'both', label: togetherLabel },
						{ value: 'mine', label: 'Just me' }
					]}
					size="sm"
					aria-label="Who puts a copy in"
				/>
				<p class="text-xs text-muted-foreground">{sharingNote}</p>
			</div>
		{/if}

		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={() => (open = false)} disabled={$submitting}>Cancel</Button>
			{#if options.length}
				<Form.Button disabled={$submitting}>
					{$submitting ? 'Sending…' : 'Send the offer'}
				</Form.Button>
			{/if}
		</div>
	</form>
</ResponsiveModal>
