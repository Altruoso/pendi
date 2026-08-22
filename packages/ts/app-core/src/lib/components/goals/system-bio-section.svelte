<script lang="ts">
	// "Pendi's read on you" — an editable view of the AI-authored `understanding`.
	//
	// The form it binds is the whole Life tab's and the profile saves as ONE row,
	// so anything invalid here holds every other section's edits too. Hence a new
	// note is composed in a draft below and only joins the profile once it has
	// words (an empty one fails `UnderstandingNote.text.min(1)`), and every field
	// that can go invalid renders its own error.
	import { onDestroy, tick } from 'svelte';
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import * as Form from '@pendi/ui/form';
	import { Textarea } from '@pendi/ui/textarea';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import LifeSection from '$lib/components/life-section.svelte';
	import { BookHeart, Plus, Trash2, Sparkles } from '@lucide/svelte';
	import { NOTE_CAP, capNotice, draftNoteError } from '$lib/profile-form-guard.js';

	let {
		form,
		aiAvailable,
		onOpenChat
	}: {
		form: SuperForm<OnboardingProfile>;
		aiAvailable: boolean;
		onOpenChat: () => void;
	} = $props();
	const { form: formData } = form;

	const notes = $derived($formData.understanding?.notes ?? []);
	const isEmpty = $derived(!$formData.understanding?.summary?.trim() && notes.length === 0);
	/** Non-null once the list is full: the reason, shown rather than implied. */
	const capReason = $derived(capNotice(notes.length, NOTE_CAP, 'notes'));

	// On the FIRST real edit only, never on mount: an empty understanding would
	// churn the profile save on every page load.
	function ensure() {
		if (!$formData.understanding) $formData.understanding = { notes: [] };
		return $formData.understanding;
	}
	function setSummary(v: string) {
		ensure().summary = v;
	}

	// The draft lives HERE and not in `$formData`: an empty row is an invalid
	// profile, and that stops the entire Life tab autosaving with the offending
	// row three sections away.
	let composing = $state(false);
	let draft = $state('');
	let draftError = $state('');
	let draftEl = $state<HTMLInputElement | null>(null);
	/** Claimed by Cancel's pointerdown, which lands BEFORE the input's blur. */
	let discarding = false;

	function startNote() {
		if (capReason) return;
		// Back to what they were typing, rather than wiping it.
		if (composing) {
			draftEl?.focus();
			return;
		}
		composing = true;
		draft = '';
		draftError = '';
		void tick().then(() => draftEl?.focus());
	}
	function cancelNote() {
		composing = false;
		draft = '';
		draftError = '';
		discarding = false;
	}
	function commitNote() {
		const problem = draftNoteError(draft);
		if (problem) {
			draftError = problem;
			return;
		}
		// The opener is disabled at the cap, but Pendi can add a note from chat while
		// this draft is open — so say so rather than dropping the tap.
		if (capReason) {
			draftError = capReason;
			return;
		}
		const text = draft.trim();
		const u = ensure();
		u.notes = [
			...u.notes,
			{ id: crypto.randomUUID().slice(0, 8), text, at: new Date().toISOString() }
		];
		cancelNote();
	}
	function onDraftKey(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			commitNote();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			cancelNote();
		}
	}
	// The rest of this tab promises an edit just sticks, and the draft is the one
	// surface on it with a button, so pressing it must not be the only way to keep
	// what you typed. Cancel and Escape stay the way to throw it away; an EMPTY
	// draft is left as it is, so tapping Add still explains itself.
	function keepDraft() {
		if (composing && draft.trim()) commitNote();
	}
	function onDraftBlur() {
		// Cancel blurs this input on its way to being clicked, and Safari never moves
		// focus to a button at all, so `relatedTarget` cannot be asked. Its
		// pointerdown has already claimed the tap; honour that and stand down.
		if (discarding) {
			discarding = false;
			return;
		}
		keepDraft();
	}
	// Collapsing the section or leaving the sub-tab destroys this component with the
	// field still focused, and removing a focused element fires no blur.
	onDestroy(keepDraft);
	function removeNote(id: string) {
		if (!$formData.understanding) return;
		$formData.understanding.notes = $formData.understanding.notes.filter((n) => n.id !== id);
	}
</script>

<!-- This button stays put when the section is collapsed and the line below is not
     on screen, so it carries the reason itself rather than going quietly dead. -->
{#snippet addBtn()}
	<Button
		type="button"
		variant="outline"
		size="sm"
		class="shrink-0"
		aria-label={capReason ? `Add a note. ${capReason}` : 'Add a note'}
		disabled={!!capReason}
		onclick={startNote}
	>
		<Plus class="size-4" /> Add note
	</Button>
{/snippet}

<LifeSection
	icon={BookHeart}
	title="Pendi's read on you"
	count={notes.length}
	subtitle="A living note Pendi keeps as it gets to know you. Yours to edit or clear anytime."
>
	{#snippet actions()}
		{@render addBtn()}
	{/snippet}

	<!-- Directly under the header, because that is where "Add note" is: a reason for
	     a disabled control forty rows below it is a reason nobody reads. -->
	{#if capReason}
		<p class="mb-3 text-xs text-muted-foreground">{capReason}</p>
	{/if}

	{#if !aiAvailable}
		<p class="mb-3 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
			Pendi builds this as you chat. It needs an AI connection — sign in, or add your own key under
			Settings › Advanced. You can still write your own notes below.
		</p>
	{:else if isEmpty}
		<div class="mb-3 rounded-lg bg-muted/60 px-3 py-3 text-sm text-muted-foreground">
			<p class="mb-2">Chat with Pendi and it'll start getting to know you.</p>
			<Button type="button" variant="secondary" size="sm" onclick={onOpenChat}>
				<Sparkles class="size-4" /> Talk to Pendi
			</Button>
		</div>
	{/if}

	<Form.Field {form} name="understanding.summary">
		<Form.Control>
			{#snippet children({ props })}
				<Textarea
					{...props}
					value={$formData.understanding?.summary ?? ''}
					oninput={(e) => setSummary(e.currentTarget.value)}
					rows={4}
					placeholder="How Pendi sees you, in a few lines…"
					aria-label="Pendi's summary of you"
				/>
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	{#if notes.length}
		<ul class="mt-3 space-y-2">
			{#each $formData.understanding!.notes as note, i (note.id)}
				<li class="flex items-start gap-2">
					<Form.Field {form} name={`understanding.notes[${i}].text`} class="min-w-0 flex-1">
						<Form.Control>
							{#snippet children({ props })}
								<Input
									{...props}
									bind:value={note.text}
									class="h-9"
									aria-label="Note {note.category ?? ''}"
								/>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors />
					</Form.Field>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						class="size-9 shrink-0 text-muted-foreground"
						aria-label="Remove note"
						onclick={() => removeNote(note.id)}
					>
						<Trash2 class="size-4" />
					</Button>
				</li>
			{/each}
		</ul>
	{/if}

	{#if composing}
		<div class="mt-3 flex items-start gap-2">
			<div class="min-w-0 flex-1 space-y-1">
				<Input
					bind:ref={draftEl}
					bind:value={draft}
					class="h-9"
					placeholder="Something worth remembering about you…"
					aria-label="New note"
					aria-invalid={draftError ? 'true' : undefined}
					oninput={() => (draftError = '')}
					onkeydown={onDraftKey}
					onblur={onDraftBlur}
				/>
				{#if draftError}
					<p class="text-sm font-medium text-destructive">{draftError}</p>
				{/if}
			</div>
			<Button type="button" size="sm" class="h-9 shrink-0" onclick={commitNote}>Add</Button>
			<Button
				type="button"
				variant="ghost"
				size="sm"
				class="h-9 shrink-0"
				onpointerdown={() => (discarding = true)}
				onclick={cancelNote}
			>
				Cancel
			</Button>
		</div>
	{/if}
</LifeSection>
