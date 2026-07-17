<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import type { MediaDetail, MediaKind, TrackedMedia } from '@pendi/types';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import { ExternalLink, Flag } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { media } from '$lib/media-store.svelte.js';

	// The watchlist's metadata + per-episode progress dialog (moved here with
	// the tracker from the Reader page). Reads/writes through the media store
	// so every list reflects a change instantly.
	let {
		item = $bindable(null),
		isPursuit = () => false,
		onPromote
	}: {
		/** The tracked row to show; set to null to close. */
		item?: TrackedMedia | null;
		/** Is this media item already a pursuit? (hides the promote action) */
		isPursuit?: (t: TrackedMedia) => boolean;
		/** "Make it a pursuit" — finite items get a finish line up front;
		 *  ongoing ones promote with an open total. */
		onPromote?: (t: TrackedMedia) => void;
	} = $props();

	let rich = $state<MediaDetail | null>(null);
	let loading = $state(false);
	let progressBusy = $state(false);

	// The live row from the store (a patch elsewhere updates this view too).
	const t = $derived(item ? (media.tracked.find((x) => x.id === item!.id) ?? item) : null);

	$effect(() => {
		const cur = item;
		rich = null;
		if (!cur) return;
		loading = true;
		void api
			.getMediaDetail(cur.provider, cur.externalId, cur.kind)
			.then((r) => {
				if (item?.id === cur.id) rich = r;
			})
			.catch(() => {})
			.finally(() => {
				if (item?.id === cur.id) loading = false;
			});
	});

	async function patchProgress(input: { watchedEpisodes?: number[]; completed?: boolean }) {
		if (!t || progressBusy) return;
		progressBusy = true;
		try {
			await media.patch(t.id, input);
		} catch {
			toast.error("Couldn't save your progress.");
		} finally {
			progressBusy = false;
		}
	}

	function toggleEpisode(n: number) {
		if (!t) return;
		const cur = new SvelteSet(t.watchedEpisodes);
		if (cur.has(n)) cur.delete(n);
		else cur.add(n);
		void patchProgress({ watchedEpisodes: [...cur] });
	}

	async function untrack() {
		if (!t) return;
		const gone = t;
		item = null;
		try {
			await media.untrack(gone);
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	const episodeCount = (x: TrackedMedia, r: MediaDetail | null): number =>
		r?.episodes ?? x.meta?.episodes ?? 0;
	const unitOf = (kind: MediaKind): string =>
		kind === 'manga' || kind === 'webtoon' || kind === 'fiction' || kind === 'book' ? 'Ch' : 'Ep';
	/** No finish line *yet* still makes a pursuit: an ongoing show promotes
	 *  with an open total — progress logs from day one, and the finish line
	 *  arrives whenever the show's does (or the user sets a catch-up target).
	 *  Strictly a serialized-media state — only kinds that *publish over time*
	 *  can be ongoing. A game or book without a total just lacks an estimate. */
	const SERIAL_KINDS = new Set<MediaKind>(['anime', 'tv', 'manga', 'webtoon', 'fiction']);
	const ongoing = (x: TrackedMedia): boolean =>
		SERIAL_KINDS.has(x.kind) && x.meta?.episodes == null;
	/** A game HLTB doesn't know (yet) — promotes fine, the finish line is yours. */
	const unsizedGame = (x: TrackedMedia): boolean =>
		x.kind === 'game' && x.meta?.hltbMainHours == null;
</script>

<Dialog.Root open={item !== null} onOpenChange={(v) => !v && (item = null)}>
	<Dialog.Content class="max-h-[85vh] overflow-y-auto sm:max-w-xl">
		{#if t}
			{@const eps = episodeCount(t, rich)}
			{@const unit = unitOf(t.kind)}
			{@const watched = new Set(t.watchedEpisodes)}
			<Dialog.Header>
				<Dialog.Title class="pr-6 leading-snug">{rich?.title ?? t.title}</Dialog.Title>
				<Dialog.Description class="capitalize">
					{[
						t.kind,
						rich?.year,
						rich?.status,
						eps ? `${eps} ${unit === 'Ch' ? 'chapters' : 'episodes'}` : null,
						rich?.runtimeMin ? `${rich.runtimeMin} min` : null
					]
						.filter(Boolean)
						.join(' · ')}
				</Dialog.Description>
			</Dialog.Header>

			<div class="flex gap-4">
				{#if rich?.imageUrl ?? t.imageUrl}
					<img
						src={rich?.imageUrl ?? t.imageUrl}
						alt=""
						class="h-36 w-24 shrink-0 rounded-lg object-cover"
					/>
				{/if}
				<div class="min-w-0 flex-1 space-y-2">
					{#if rich?.genres?.length}
						<div class="flex flex-wrap gap-1.5">
							{#each rich.genres.slice(0, 6) as g (g)}
								<span class="rounded-full border px-2 py-0.5 text-xs text-muted-foreground"
									>{g}</span
								>
							{/each}
						</div>
					{/if}
					{#if loading}
						<div class="h-16 animate-pulse rounded-lg bg-muted"></div>
					{:else if rich?.description}
						<p
							class="line-clamp-6 text-sm leading-relaxed whitespace-pre-line text-muted-foreground"
						>
							{rich.description}
						</p>
					{:else}
						<p class="text-sm text-muted-foreground">No description available.</p>
					{/if}
				</div>
			</div>

			{#if eps}
				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							{unit === 'Ch' ? 'Chapters' : 'Episodes'}, tap to mark watched
						</p>
						<span class="text-xs tabular-nums text-muted-foreground">
							{t.watchedEpisodes.length}/{eps}
						</span>
					</div>
					<!-- Progress so far, at a glance. -->
					<div class="flex h-1.5 overflow-hidden rounded-full bg-muted">
						<div class="bg-primary" style="width:{(t.watchedEpisodes.length / eps) * 100}%"></div>
					</div>
					<div class="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pt-1">
						{#each Array(eps), idx (idx)}
							{@const n = idx + 1}
							<button
								type="button"
								disabled={progressBusy}
								aria-pressed={watched.has(n)}
								class={`min-w-9 rounded-md border px-2 py-1.5 text-xs tabular-nums transition-colors ${watched.has(n) ? 'border-primary/40 bg-primary/15 font-medium text-primary' : 'text-muted-foreground hover:bg-muted'}`}
								onclick={() => toggleEpisode(n)}
							>
								{n}
							</button>
						{/each}
					</div>
					<div class="flex justify-end gap-2 pt-1">
						{#if t.watchedEpisodes.length < eps}
							<Button
								variant="ghost"
								size="sm"
								disabled={progressBusy}
								onclick={() =>
									patchProgress({ watchedEpisodes: Array.from({ length: eps }, (_, k) => k + 1) })}
							>
								Mark all watched
							</Button>
						{:else}
							<Button
								variant="ghost"
								size="sm"
								disabled={progressBusy}
								onclick={() => patchProgress({ watchedEpisodes: [], completed: false })}
							>
								Reset progress
							</Button>
						{/if}
					</div>
				</div>
			{:else}
				<!-- No episode count (movies, games, books without data): one switch. -->
				<div class="flex items-center justify-between gap-4 rounded-lg border p-3">
					<div class="space-y-0.5">
						<Label for="media-completed" class="text-sm font-medium">
							{t.completedAt ? 'Completed' : 'Mark as completed'}
						</Label>
						<p class="text-xs text-muted-foreground">Finished items fold into Completed below.</p>
					</div>
					<Switch
						id="media-completed"
						checked={Boolean(t.completedAt)}
						disabled={progressBusy}
						onCheckedChange={(v) => patchProgress({ completed: v })}
					/>
				</div>
			{/if}

			{#if onPromote && !t.completedAt && !isPursuit(t)}
				<!-- The quiet bridge into the Goals tab: tracking ≠ obligation; a
				     pursuit is the explicit "I want to finish this". Ongoing shows
				     promote too — open finish line, progress logged all the same. -->
				<button
					type="button"
					class="group flex w-full items-center gap-2.5 rounded-xl border border-dashed p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
					onclick={() => {
						const target = t;
						item = null;
						onPromote(target);
					}}
				>
					<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
						<Flag class="size-4" />
					</span>
					<span class="min-w-0 flex-1">
						<span class="block text-sm font-medium">Make it a pursuit</span>
						<span class="block text-xs text-muted-foreground">
							{#if ongoing(t)}
								It's still going. Log the journey now, set the finish line when it gets one (or pick
								a catch-up target).
							{:else if unsizedGame(t)}
								No playtime estimate yet. Log hours now, set your own finish line.
							{:else}
								Track the journey to the ending: progress, pace, a finish line.
							{/if}
						</span>
					</span>
				</button>
			{/if}

			<div class="flex items-center justify-between">
				<!-- https-only render guard: new writes are choked at the repository,
				     this covers rows persisted before that choke existed. -->
				{#if [rich?.url, t.url].some((u) => u?.startsWith('https://'))}
					{@const providerUrl = [rich?.url, t.url].find((u) => u?.startsWith('https://'))}
					<Button variant="outline" size="sm" class="gap-1.5" href={providerUrl} target="_blank">
						<ExternalLink class="size-3.5" /> Open on {t.provider}
					</Button>
				{:else}
					<span></span>
				{/if}
				<Button
					variant="ghost"
					size="sm"
					class="text-muted-foreground hover:text-destructive"
					onclick={untrack}
				>
					Stop tracking
				</Button>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
