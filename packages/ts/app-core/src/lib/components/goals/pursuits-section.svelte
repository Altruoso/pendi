<script lang="ts">
	import { onMount } from 'svelte';
	import { flip } from 'svelte/animate';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import type {
		CreatePursuitRequest,
		OnboardingProfile,
		Pursuit,
		PursuitSuggestion
	} from '@pendi/types';
	import { inCompletionCooldown, pursuitPushUid, sortPursuits } from '@pendi/engine';
	import { Button } from '@pendi/ui/button';
	import LifeSection from '$lib/components/life-section.svelte';
	import { Flag, PartyPopper, Plus, Trash2 } from '@lucide/svelte';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { consumeLifeIntent, lifeIntent } from '$lib/life-intent.svelte.js';
	import { bumpPlanSignal } from '$lib/plan-signal.svelte.js';
	import { media } from '$lib/media-store.svelte.js';
	import SuggestionChip from '$lib/components/settings/suggestion-chip.svelte';
	import PursuitCard from './pursuit-card.svelte';
	import PursuitEditor from './pursuit-editor.svelte';
	import FinishPushDialog from './finish-push-dialog.svelte';
	import ExamPrepSection from './exam-prep-section.svelte';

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
	let sectionOpen = $state(false);
	let editorOpen = $state(false);
	let editing = $state<Pursuit | null>(null);
	let prefill = $state<Partial<CreatePursuitRequest> | null>(null);
	let pushFor = $state<Pursuit | null>(null);
	let pushOpen = $state(false);
	let celebrationDismissed = $state(false);
	// Pursuit ids whose finish-push schedule layer is currently live — read off
	// the resolved schedule (the push version carries `pursuit-push-<id>` blocks)
	// so the card can offer a manual Cancel, the counterpart to the chat tool.
	let activePushIds = $state<string[]>([]);

	async function refreshActivePushes() {
		try {
			const v = await api.getSchedule(today());
			const pushUids = new Set(
				v.blocks.filter((b) => b.uid.startsWith('pursuit-push-')).map((b) => b.uid)
			);
			activePushIds = pursuits.filter((p) => pushUids.has(pursuitPushUid(p.id))).map((p) => p.id);
		} catch {
			/* no schedule available (e.g. nothing booked) — leave the set as-is */
		}
	}

	async function cancelPush(p: Pursuit) {
		try {
			await api.cancelFinishPush(p.id);
			bumpPlanSignal();
			await refreshActivePushes();
			toast.success(`Finish push for "${p.title}" cancelled. Paused blocks are back.`);
		} catch {
			toast.error("Couldn't cancel the push just now.");
		}
	}

	const today = (): string => new Date().toISOString().slice(0, 10);
	// Canonical shelf order (drag order wins) — same comparator the server
	// and local mode use, so optimistic reorders never disagree with a fetch.
	const ordered = $derived(sortPursuits(pursuits));
	const active = $derived(ordered.filter((p) => p.status === 'active'));
	const shelved = $derived(ordered.filter((p) => p.status === 'shelved'));
	const done = $derived(ordered.filter((p) => p.status === 'done'));
	const cooling = $derived(inCompletionCooldown(pursuits, today()));
	const justFinished = $derived(
		[...done].sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))[0] ?? null
	);

	const mediaFor = (p: Pursuit) =>
		p.mediaId ? (media.tracked.find((t) => t.id === p.mediaId) ?? null) : null;

	// ── Drag-to-reorder (the active shelf) ──────────────────────────────────
	// Grip-initiated, like picking a block up on the day timeline — but a
	// dedicated handle never fights scrolling, so every pointer type drags
	// immediately. While dragging, the list live-shuffles (flip animates the
	// gap); the drop persists each id's position as its sortOrder.
	let listEl = $state<HTMLElement | null>(null);
	let dragId = $state<string | null>(null);
	let viewIds = $state<string[] | null>(null);

	const activeView = $derived.by(() => {
		if (!viewIds) return active;
		const by = new Map(active.map((p) => [p.id, p] as const));
		return viewIds.flatMap((id) => {
			const p = by.get(id);
			return p ? [p] : [];
		});
	});

	function gripDown(e: PointerEvent, p: Pursuit) {
		if (dragId || active.length < 2) return;
		e.preventDefault();
		dragId = p.id;
		viewIds = active.map((x) => x.id);
		window.addEventListener('pointermove', onDragMove);
		window.addEventListener('pointerup', onDragEnd);
		window.addEventListener('pointercancel', onDragEnd);
	}

	function onDragMove(e: PointerEvent) {
		if (!dragId || !viewIds || !listEl) return;
		const kids = [...listEl.children] as HTMLElement[];
		if (!kids.length) return;
		// offset* is transform-immune — stable while flip animations run.
		const y = e.clientY - listEl.getBoundingClientRect().top;
		const topOf = (el: HTMLElement) => el.offsetTop - (listEl?.offsetTop ?? 0);
		const from = viewIds.indexOf(dragId);
		let to = from;
		kids.forEach((el, i) => {
			const top = topOf(el);
			if (y >= top && y <= top + el.offsetHeight) to = i;
		});
		if (y < topOf(kids[0])) to = 0;
		const last = kids[kids.length - 1];
		if (y > topOf(last) + last.offsetHeight) to = kids.length - 1;
		if (to !== from) {
			const next = [...viewIds];
			next.splice(from, 1);
			next.splice(to, 0, dragId);
			viewIds = next;
		}
		// Long shelves: ease the page along when the pointer rides an edge.
		if (e.clientY < 80) window.scrollBy(0, -10);
		else if (e.clientY > window.innerHeight - 80) window.scrollBy(0, 10);
	}

	function onDragEnd() {
		window.removeEventListener('pointermove', onDragMove);
		window.removeEventListener('pointerup', onDragEnd);
		window.removeEventListener('pointercancel', onDragEnd);
		const ids = viewIds;
		dragId = null;
		if (!ids) return;
		if (ids.join('\n') === active.map((p) => p.id).join('\n')) {
			viewIds = null;
			return;
		}
		void commitOrder(ids);
	}

	/** Keyboard path for the same gesture: move a card one slot. */
	function nudge(p: Pursuit, dir: -1 | 1) {
		const ids = active.map((x) => x.id);
		const i = ids.indexOf(p.id);
		const j = i + dir;
		if (i < 0 || j < 0 || j >= ids.length) return;
		[ids[i], ids[j]] = [ids[j], ids[i]];
		void commitOrder(ids);
	}

	/** Explicit clearing — a finished pursuit shouldn't be stuck forever. */
	async function removePursuit(p: Pursuit) {
		try {
			await api.deletePursuit(p.id);
			pursuits = pursuits.filter((x) => x.id !== p.id);
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	async function commitOrder(ids: string[]) {
		// Optimistic: stamp positions locally (ordered/active re-derive), then
		// drop the drag view in the same beat — no flash, order is identical.
		pursuits = pursuits.map((p) => {
			const i = ids.indexOf(p.id);
			return i === -1 ? p : { ...p, sortOrder: i };
		});
		viewIds = null;
		try {
			pursuits = await api.reorderPursuits({ ids });
		} catch {
			toast.error("Couldn't save that order. It may not stick.");
		}
	}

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

	// A chat "Edit in form" hand-off for a pursuit: open the same editor the
	// cards use, prefilled. Reads lifeIntent.current so it re-runs when one
	// arrives; waits for `loaded` so an intent filed before the fetch lands.
	$effect(() => {
		if (!lifeIntent.current || !loaded) return;
		const req = consumeLifeIntent('pursuit');
		if (!req) return;
		const target =
			pursuits.find((p) => p.id === req.entityId) ??
			pursuits.find((p) => p.title.trim().toLowerCase() === req.label?.trim().toLowerCase());
		if (target) openEdit(target);
	});

	function openPush(p: Pursuit) {
		pushFor = p;
		pushOpen = true;
	}

	/** An exam plan landed (obligation pursuit + pinned practice) — refetch. */
	async function refreshPursuits() {
		try {
			pursuits = await api.getPursuits();
		} catch {
			/* keep what we have */
		}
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
		void refreshActivePushes();
	});
</script>

<div class="space-y-4">
	{#if !loaded}
		<div class="space-y-2">
			<div class="h-24 animate-pulse rounded-xl bg-muted"></div>
			<div class="h-24 animate-pulse rounded-xl bg-muted"></div>
		</div>
	{:else}
		<LifeSection
			icon={Flag}
			title="Pursuits"
			subtitle="Things you want to finish, paced with you."
			count={active.length}
			bind:open={sectionOpen}
		>
			{#snippet actions()}
				<Button variant="outline" size="sm" onclick={openCreate}>
					<Plus class="size-4" /> Add
				</Button>
			{/snippet}

			<div class="space-y-4">
				{#if justFinished && cooling && !celebrationDismissed}
					<!-- The celebration card — and deliberately NOT "what's next?". -->
					<div class="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
						<PartyPopper class="size-5 shrink-0 text-primary" />
						<p class="min-w-0 flex-1 text-sm">
							<span class="font-medium">{justFinished.title}</span>, finished. Let it breathe; the
							next thing can wait a few days.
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

				{#if active.length}
					<div bind:this={listEl} class="space-y-2.5">
						{#each activeView as p (p.id)}
							<div
								animate:flip={{ duration: 150 }}
								class="rounded-xl transition-shadow {dragId === p.id
									? 'shadow-lg ring-2 ring-primary/40'
									: ''} {dragId ? 'select-none' : ''}"
							>
								<PursuitCard
									pursuit={p}
									linkedMedia={mediaFor(p)}
									pushActive={activePushIds.includes(p.id)}
									{onChanged}
									onReload={refreshPursuits}
									onEdit={openEdit}
									onFinishPush={openPush}
									onCancelPush={cancelPush}
									onGrip={active.length > 1 ? (e) => gripDown(e, p) : undefined}
									onNudge={active.length > 1 ? (dir) => nudge(p, dir) : undefined}
								/>
							</div>
						{/each}
					</div>
				{:else}
					<div class="rounded-xl border border-dashed p-6 text-center">
						<Flag class="mx-auto size-6 text-muted-foreground" />
						<p class="mt-2 text-sm text-muted-foreground">
							Pick something you'd love to finish (a show, a game, a book), and Pendi will pace it
							with you. No streaks, no guilt, just a finish line worth reaching.
						</p>
					</div>
				{/if}

				{#if suggestions.length && !cooling}
					<div class="space-y-1.5">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Already on your lists
						</p>
						<p class="text-xs text-muted-foreground">
							From <a href={resolve('/life?tab=you')} class="underline-offset-2 hover:underline"
								>your library</a
							>. Tap one to give it a finish line.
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

				<ExamPrepSection {profile} {pursuits} onPlanned={refreshPursuits} />

				{#if shelved.length}
					<div class="space-y-2">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Shelved: waiting, not judging ({shelved.length})
						</p>
						<div class="space-y-2.5">
							{#each shelved as p (p.id)}
								<PursuitCard
									pursuit={p}
									linkedMedia={mediaFor(p)}
									pushActive={activePushIds.includes(p.id)}
									{onChanged}
									onReload={refreshPursuits}
									onEdit={openEdit}
									onFinishPush={openPush}
									onCancelPush={cancelPush}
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
									<Button
										type="button"
										variant="ghost"
										size="icon"
										class="shrink-0 text-muted-foreground hover:text-destructive"
										aria-label="Remove from finished"
										title="Remove: the win was real, the row doesn't have to stay"
										onclick={() => removePursuit(p)}
									>
										<Trash2 class="size-3.5" />
									</Button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			</div>
		</LifeSection>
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
	<FinishPushDialog
		bind:open={pushOpen}
		pursuit={pushFor}
		{profile}
		onBooked={refreshActivePushes}
	/>
{/if}
