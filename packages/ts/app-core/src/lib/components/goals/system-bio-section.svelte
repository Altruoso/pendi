<script lang="ts">
	// "Pendi's read on you" — an editable view of the AI-authored `understanding`
	// (summary + notes). Bound to the shared profile form so edits autosave like
	// every other Me-tab section. The auto-generation is AI-only; the manual
	// summary/notes stay editable for everyone (never hide the user's data).
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import { Textarea } from '@pendi/ui/textarea';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import LifeSection from '$lib/components/life-section.svelte';
	import { BookHeart, Plus, Trash2, Sparkles } from '@lucide/svelte';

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

	// Create the store lazily on the FIRST real edit only — never on mount (an
	// empty understanding would churn the profile save on every page load).
	function ensure() {
		if (!$formData.understanding) $formData.understanding = { notes: [] };
		return $formData.understanding;
	}
	function setSummary(v: string) {
		ensure().summary = v;
	}
	function addNote() {
		const u = ensure();
		u.notes = [
			...u.notes,
			{ id: crypto.randomUUID().slice(0, 8), text: '', at: new Date().toISOString() }
		];
	}
	function removeNote(id: string) {
		if (!$formData.understanding) return;
		$formData.understanding.notes = $formData.understanding.notes.filter((n) => n.id !== id);
	}
</script>

{#snippet addBtn()}
	<Button
		type="button"
		variant="outline"
		size="sm"
		class="shrink-0"
		aria-label="Add a note"
		onclick={addNote}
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

	<Textarea
		value={$formData.understanding?.summary ?? ''}
		oninput={(e) => setSummary(e.currentTarget.value)}
		rows={4}
		maxlength={1200}
		placeholder="How Pendi sees you, in a few lines…"
		aria-label="Pendi's summary of you"
	/>

	{#if notes.length}
		<ul class="mt-3 space-y-2">
			{#each $formData.understanding!.notes as note (note.id)}
				<li class="flex items-start gap-2">
					<Input
						bind:value={note.text}
						class="h-9 flex-1"
						maxlength={200}
						aria-label="Note {note.category ?? ''}"
					/>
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
</LifeSection>
