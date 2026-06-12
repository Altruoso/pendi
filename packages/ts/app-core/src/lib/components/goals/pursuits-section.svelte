<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type {
		CreatePursuitRequest,
		OnboardingProfile,
		Pursuit,
		PursuitSuggestion
	} from '@pendi/types';
	import { inCompletionCooldown } from '@pendi/engine';
	import { Button } from '@pendi/ui/button';
	import { Flag, PartyPopper, Plus } from '@lucide/svelte';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { media } from '$lib/media-store.svelte.js';
	import SuggestionChip from '$lib/components/settings/suggestion-chip.svelte';
	import PursuitCard from './pursuit-card.svelte';
	import PursuitEditor from './pursuit-editor.svelte';
	import FinishPushDialog from './finish-push-dialog.svelte';

	// The pursuits shelf: finite quests with progress and pace. Completions get
	// a celebration card and a short cooldown during which nothing suggests
	// "the next one" — the win breathes (Kivetz 2006; docs/GOALS.md).
	let {
		profile,
		pursuits = $bindable([]),
		loaded = $bindable(false)
	}: {
		profile: OnboardingProfile;
		pursuits?: Pursuit[];
		loaded?: boolean;
	} = $props();

	let suggestions = $state<PursuitSuggestion[]>([]);
	let allSuggestions = $state(false);
	let editorOpen = $state(false);
	let editing = $state<Pursuit | null>(null);
	let prefill = $state<Partial<CreatePursuitRequest> | null>(null);
	let pushFor = $state<Pursuit | null>(null);
	let pushOpen = $state(false);
	let celebrationDismissed = $state(false);

	const today = (): string => new Date().toISOString().slice(0, 10);
	const active = $derived(pursuits.filter((p) => p.status === 'active'));
	const shelved = $derived(pursuits.filter((p) => p.status === 'shelved'));
	const done = $derived(pursuits.filter((p) => p.status === 'done'));
	const cooling = $derived(inCompletionCooldown(pursuits, today()));
	const justFinished = $derived(
		[...done].sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))[0] ?? null
	);

	const mediaFor = (p: Pursuit) =>
		p.mediaId ? (media.tracked.find((t) => t.id === p.mediaId) ?? null) : null;

	function onChanged(updated: Pursuit) {
		if (updated.id.startsWith('deleted-')) {
			const realId = updated.id.slice('deleted-'.length);
			pursuits = pursuits.filter((p) => p.id !== realId);
			return;
		}
		pursuits = pursuits.some((p) => p.id === updated.id)
			? pursuits.map((p) => (p.id === updated.id ? updated : p))
			: [...pursuits, updated];
	}

	function openCreate() {
		editing = null;
		prefill = null;
		editorOpen = true;
	}

	function openEdit(p: Pursuit) {
		editing = p;
		prefill = null;
		editorOpen = true;
	}

	function openPush(p: Pursuit) {
		pushFor = p;
		pushOpen = true;
	}

	async function promote(s: PursuitSuggestion) {
		try {
			const p = s.mediaId
				? await api.promoteMediaToPursuit({ mediaId: s.mediaId })
				: await api.createPursuit({ title: s.title, kind: s.kind, progress: s.progress });
			onChanged(p);
			suggestions = suggestions.filter((x) => x !== s);
			toast.success(`"${p.title}" is a pursuit now.`);
		} catch {
			toast.error("Couldn't start that pursuit.");
		}
	}

	onMount(async () => {
		try {
			pursuits = await api.getPursuits();
		} catch {
			/* empty list renders the invitation */
		} finally {
			loaded = true;
		}
		// Promote candidates — quiet, only while the shelf has room, never
		// during the post-completion cooldown.
		try {
			const res = await api.getPursuitSuggestions();
			suggestions = res.suggestions;
		} catch (err) {
			if (!(err instanceof ServerRequiredError)) suggestions = [];
		}
	});
</script>

<div class="space-y-4">
	{#if !loaded}
		<div class="space-y-2">
			<div class="h-24 animate-pulse rounded-xl bg-muted"></div>
			<div class="h-24 animate-pulse rounded-xl bg-muted"></div>
		</div>
	{:else}
		{#if justFinished && cooling && !celebrationDismissed}
			<!-- The celebration card — and deliberately NOT "what's next?". -->
			<div class="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
				<PartyPopper class="size-5 shrink-0 text-primary" />
				<p class="min-w-0 flex-1 text-sm">
					<span class="font-medium">{justFinished.title}</span> — finished. Let it breathe; the next thing
					can wait a few days.
				</p>
				<button
					type="button"
					class="shrink-0 text-xs text-muted-foreground hover:text-foreground"
					onclick={() => (celebrationDismissed = true)}
				>
					Dismiss
				</button>
			</div>
		{/if}

		<div class="flex items-center justify-between">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				{active.length ? `Active (${active.length})` : 'Pursuits'}
			</p>
			<Button variant="outline" size="sm" onclick={openCreate}>
				<Plus class="size-3.5" /> New pursuit
			</Button>
		</div>

		{#if active.length}
			<div class="space-y-2.5">
				{#each active as p (p.id)}
					<PursuitCard
						pursuit={p}
						linkedMedia={mediaFor(p)}
						{onChanged}
						onEdit={openEdit}
						onFinishPush={openPush}
					/>
				{/each}
			</div>
		{:else}
			<div class="rounded-xl border border-dashed p-6 text-center">
				<Flag class="mx-auto size-6 text-muted-foreground" />
				<p class="mt-2 text-sm text-muted-foreground">
					Pick something you'd love to finish — a show, a game, a book — and Pendi will pace it with
					you. No streaks, no guilt, just a finish line worth reaching.
				</p>
			</div>
		{/if}

		{#if suggestions.length && !cooling}
			<div class="space-y-1.5">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Already on your lists
				</p>
				<p class="text-xs text-muted-foreground">
					Things you track in <a href="/goals?tab=lists" class="underline-offset-2 hover:underline"
						>Lists</a
					> that could become pursuits — anything there promotes from its detail view too.
				</p>
				{#each allSuggestions ? suggestions : suggestions.slice(0, 4) as s (s.title)}
					<SuggestionChip
						label={s.title}
						blurb={s.blurb}
						imageUrl={s.imageUrl}
						icon={Flag}
						onadd={() => promote(s)}
					/>
				{/each}
				{#if suggestions.length > 4}
					<button
						type="button"
						class="w-full rounded-lg border border-dashed px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted"
						onclick={() => (allSuggestions = !allSuggestions)}
					>
						{allSuggestions ? 'Show fewer' : `Show all ${suggestions.length}`}
					</button>
				{/if}
			</div>
		{/if}

		{#if shelved.length}
			<div class="space-y-2">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Shelved — waiting, not judging ({shelved.length})
				</p>
				<div class="space-y-2.5">
					{#each shelved as p (p.id)}
						<PursuitCard
							pursuit={p}
							linkedMedia={mediaFor(p)}
							{onChanged}
							onEdit={openEdit}
							onFinishPush={openPush}
						/>
					{/each}
				</div>
			</div>
		{/if}

		{#if done.length}
			<div class="space-y-1.5">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Finished ({done.length})
				</p>
				<ul class="space-y-1.5">
					{#each done.slice(0, 8) as p (p.id)}
						<li class="flex items-center gap-2.5 rounded-xl border p-2.5 opacity-80">
							{#if p.imageUrl}
								<img
									src={p.imageUrl}
									alt=""
									class="h-10 w-7 shrink-0 rounded object-cover"
									loading="lazy"
								/>
							{:else}
								<PartyPopper class="size-4 shrink-0 text-muted-foreground" />
							{/if}
							<span class="min-w-0 flex-1 truncate text-sm">{p.title}</span>
							{#if p.completedAt}
								<span class="shrink-0 text-xs text-muted-foreground"
									>{p.completedAt.slice(0, 10)}</span
								>
							{/if}
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}
</div>

<PursuitEditor
	bind:open={editorOpen}
	pursuit={editing}
	{prefill}
	goals={profile.goals}
	onSaved={onChanged}
/>

{#if pushFor}
	<FinishPushDialog bind:open={pushOpen} pursuit={pushFor} {profile} onBooked={() => {}} />
{/if}
