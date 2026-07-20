<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import {
		COVER_ART_MAX_BYTES,
		COVER_ART_MIME,
		type MediaDetail,
		type MediaKind,
		type TrackedMedia
	} from '@pendi/types';
	import * as Dialog from '@pendi/ui/dialog';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import Stepper from '@pendi/ui/stepper';
	import {
		ChevronLeft,
		ChevronRight,
		ExternalLink,
		Flag,
		ImageDown,
		ImagePlus,
		LoaderCircle,
		Undo2
	} from '@lucide/svelte';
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

	// ── Cover art: a custom upload sits OVER the provider's art; "Use source
	//    art" brings it back, and "Fetch cover" adopts provider art onto a row
	//    that has none (so shelves show it too, not just this dialog). ────────
	let coverInput = $state<HTMLInputElement | null>(null);
	let coverBusy = $state(false);

	async function onCoverPicked(e: Event) {
		const file = (e.target as HTMLInputElement).files?.[0];
		if (coverInput) coverInput.value = '';
		if (!file || !t || coverBusy) return;
		const mime = file.type.split(';')[0].trim().toLowerCase();
		if (!(COVER_ART_MIME as readonly string[]).includes(mime)) {
			toast.error('A cover needs to be a PNG, JPG, WebP or GIF image.');
			return;
		}
		if (file.size > COVER_ART_MAX_BYTES) {
			toast.error('That image is over 5 MB. A smaller one will do nicely.');
			return;
		}
		coverBusy = true;
		try {
			media.adopt(await api.uploadMediaCover(t.id, file));
			toast.success('Cover updated.');
		} catch {
			toast.error("Couldn't set that cover.");
		} finally {
			coverBusy = false;
		}
	}

	// Reverting deletes the uploaded object for good, so it asks first.
	let confirmRevertOpen = $state(false);

	async function useSourceArt() {
		if (!t || coverBusy) return;
		coverBusy = true;
		try {
			media.adopt(await api.removeMediaCover(t.id));
			toast.success('Back to the source art.');
		} catch {
			toast.error("Couldn't switch back.");
		} finally {
			coverBusy = false;
		}
	}

	async function fetchCover() {
		const from = rich?.imageUrl;
		if (!t || coverBusy || !from?.startsWith('https://')) return;
		coverBusy = true;
		try {
			await media.patch(t.id, { imageUrl: from });
			toast.success('Cover fetched.');
		} catch {
			toast.error("Couldn't fetch the cover.");
		} finally {
			coverBusy = false;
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
		SERIAL_KINDS.has(x.kind) &&
		(x.meta?.releaseStatus === 'ongoing' ||
			x.meta?.releaseStatus === 'upcoming' ||
			x.meta?.episodes == null);
	/** A game HLTB doesn't know (yet) — promotes fine, the finish line is yours. */
	const unsizedGame = (x: TrackedMedia): boolean =>
		x.kind === 'game' && x.meta?.hltbMainHours == null;

	// ── "Caught up to N" + windowed chips (huge series stay light) ─────────────
	// A 1000-chapter manga must never render a thousand toggle buttons, and
	// catching up must be ONE patch, not one per chapter.
	const CHIP_WINDOW = 24;

	/** Contiguous watched prefix — the highest n with 1..n all watched. */
	const prefixOf = (x: TrackedMedia): number => {
		const s = new Set(x.watchedEpisodes);
		let n = 1;
		while (s.has(n)) n++;
		return n - 1;
	};

	const totalEps = $derived(t ? episodeCount(t, rich) : 0);
	const watchedPrefix = $derived(t ? prefixOf(t) : 0);

	// The series' run, normalized (rich detail is freshest; the tracked row's
	// healed meta covers providers that can't answer). While the run is open,
	// full coverage means "caught up", never "completed" — the server applies
	// the same rule, this just keeps the dialog honest about it.
	const runStatus = $derived(rich?.releaseStatus ?? t?.meta?.releaseStatus ?? undefined);
	const stillComing = $derived(runStatus === 'ongoing' || runStatus === 'upcoming');
	const caughtUp = $derived(
		!!t && totalEps > 0 && !t.completedAt && t.watchedEpisodes.length >= totalEps
	);

	let caughtUpTo = $state<number | undefined>(undefined);
	let chipStart = $state(1);

	const clampStart = (n: number, total: number): number =>
		Math.max(1, Math.min(n, Math.max(1, total - CHIP_WINDOW + 1)));

	// Re-center the chip window on the next unwatched episode and reseed the
	// stepper when the item (or its known total, which arrives with `rich`)
	// changes — never per toggle, so chips don't shift under a tapping finger.
	let centeredFor = '';
	$effect(() => {
		const cur = t;
		const total = cur ? episodeCount(cur, rich) : 0;
		const key = cur ? `${cur.id}:${total}` : '';
		if (key === centeredFor) return;
		centeredFor = key;
		if (!cur || !total) {
			chipStart = 1;
			caughtUpTo = undefined;
			return;
		}
		const prefix = prefixOf(cur);
		chipStart = clampStart(prefix + 1 - 6, total);
		caughtUpTo = prefix;
	});

	const chipEnd = $derived(Math.min(totalEps, chipStart + CHIP_WINDOW - 1));
	const chipRange = $derived(
		Array.from({ length: Math.max(0, chipEnd - chipStart + 1) }, (_, i) => chipStart + i)
	);

	async function applyCatchUp() {
		if (!t || caughtUpTo == null || !totalEps) return;
		const n = Math.max(0, Math.min(totalEps, Math.round(caughtUpTo)));
		const wasComplete = Boolean(t.completedAt);
		// Winding BACK (dropping previously watched marks) un-completes, same as
		// Reset progress. Catching further forward on a title completed mid-run
		// must never quietly undo that choice.
		const windsBack = t.watchedEpisodes.some((e) => e > n);
		await patchProgress({
			watchedEpisodes: Array.from({ length: n }, (_, k) => k + 1),
			...(windsBack && wasComplete ? { completed: false } : {})
		});
	}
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

			<!-- The user's own cover wins; provider detail art fills in otherwise. -->
			{@const cover = t.imageKey ? t.imageUrl : (rich?.imageUrl ?? t.imageUrl)}
			<div class="flex gap-4">
				{#if cover}
					<img src={cover} alt="" class="h-36 w-24 shrink-0 rounded-lg object-cover" />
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

			<!-- Cover controls, kept to one quiet row: upload a custom cover any
			     time; revert shows only while one is set; fetch only when the row
			     itself has no art to give the shelves. -->
			<div class="flex flex-wrap items-center gap-2">
				<input
					bind:this={coverInput}
					type="file"
					accept="image/png,image/jpeg,image/webp,image/gif"
					class="hidden"
					onchange={onCoverPicked}
				/>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					class="h-10 gap-1.5 text-muted-foreground"
					disabled={coverBusy}
					onclick={() => coverInput?.click()}
				>
					{#if coverBusy}
						<LoaderCircle class="size-3.5 animate-spin" />
					{:else}
						<ImagePlus class="size-3.5" />
					{/if}
					{cover ? 'Change cover' : 'Add a cover'}
				</Button>
				{#if t.imageKey}
					<Button
						type="button"
						variant="ghost"
						size="sm"
						class="h-10 gap-1.5 text-muted-foreground"
						disabled={coverBusy}
						onclick={() => (confirmRevertOpen = true)}
					>
						<Undo2 class="size-3.5" /> Use source art
					</Button>
				{:else if !t.imageUrl && rich?.imageUrl?.startsWith('https://')}
					<Button
						type="button"
						variant="ghost"
						size="sm"
						class="h-10 gap-1.5 text-muted-foreground"
						disabled={coverBusy}
						onclick={fetchCover}
					>
						<ImageDown class="size-3.5" /> Fetch cover
					</Button>
				{/if}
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
					{#if caughtUp && stillComing}
						<!-- All out episodes watched, run still open: caught up, not done.
						     The timeline promise only holds where a release source exists
						     (anime airing schedules, TV next-episodes); page media has no
						     chapter feed, so it gets a warm line with no promise. -->
						<p
							class="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary"
						>
							{#if t.kind === 'anime' || t.kind === 'tv'}
								You're all caught up. New episodes will land on your timeline when they air.
							{:else}
								You're all caught up. More {unit === 'Ch' ? 'chapters' : 'episodes'} are on the way.
							{/if}
						</p>
					{/if}
					<!-- Catching up is ONE save, however far behind: set where you are and
					     everything up to it is marked together. -->
					<div
						class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border p-2.5"
					>
						<div class="min-w-0 space-y-0.5">
							<p class="text-sm font-medium">Caught up to…</p>
							<p class="text-xs text-muted-foreground">
								Everything up to here is marked in one go.
							</p>
						</div>
						<div class="flex items-center gap-2">
							<Stepper
								bind:value={caughtUpTo}
								min={0}
								max={eps}
								allowEmpty={false}
								disabled={progressBusy}
								aria-label="Caught up to {unit === 'Ch' ? 'chapter' : 'episode'}"
							/>
							<Button
								type="button"
								class="h-11"
								disabled={progressBusy ||
									caughtUpTo == null ||
									Math.round(caughtUpTo) === watchedPrefix}
								onclick={applyCatchUp}
							>
								Set
							</Button>
						</div>
					</div>
					{#if eps > CHIP_WINDOW}
						<!-- Windowed grid: only a slice around the next unwatched renders. -->
						<div class="flex items-center justify-between gap-2 pt-1">
							<Button
								type="button"
								variant="ghost"
								size="sm"
								class="h-10 gap-1 px-2 text-xs"
								disabled={chipStart <= 1}
								onclick={() => (chipStart = clampStart(chipStart - CHIP_WINDOW, eps))}
							>
								<ChevronLeft class="size-3.5" /> Earlier
							</Button>
							<span class="text-xs tabular-nums text-muted-foreground">
								{unit}
								{chipStart}–{chipEnd} of {eps}
							</span>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								class="h-10 gap-1 px-2 text-xs"
								disabled={chipEnd >= eps}
								onclick={() => (chipStart = clampStart(chipStart + CHIP_WINDOW, eps))}
							>
								Later <ChevronRight class="size-3.5" />
							</Button>
						</div>
					{/if}
					<div class="flex flex-wrap gap-1.5 pt-1">
						{#each chipRange as n (n)}
							<button
								type="button"
								disabled={progressBusy}
								aria-pressed={watched.has(n)}
								class={`min-h-10 min-w-10 rounded-md border px-2 text-xs tabular-nums transition-colors ${watched.has(n) ? 'border-primary/40 bg-primary/15 font-medium text-primary' : 'text-muted-foreground hover:bg-muted'}`}
								onclick={() => toggleEpisode(n)}
							>
								{n}
							</button>
						{/each}
					</div>
					<div class="flex flex-wrap justify-end gap-2 pt-1">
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
						{#if !t.completedAt}
							<!-- The explicit door, for EVERY episodic row: watching everything
							     only catches you up on an open run, and dropping a show mid-run
							     counts as done too, whatever its status. Always available by
							     hand; never chat-only. -->
							<Button
								variant="outline"
								size="sm"
								disabled={progressBusy}
								onclick={() => patchProgress({ completed: true })}
							>
								Mark as completed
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

<ConfirmDialog
	bind:open={confirmRevertOpen}
	title="Use the source art again?"
	description="This deletes the cover you uploaded. The original art comes back."
	confirmLabel="Use source art"
	cancelLabel="Keep my cover"
	destructive
	onConfirm={useSourceArt}
/>
