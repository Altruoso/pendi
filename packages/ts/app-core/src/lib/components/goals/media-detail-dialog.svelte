<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import type { MediaDetail, MediaKind, TrackedMedia } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import Loader from '@pendi/ui/loader';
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
		Undo2
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { media } from '$lib/media-store.svelte.js';
	import CoverPicker, { type CoverSelection } from './cover-picker.svelte';
	import OpenToCompany from '$lib/components/media-comparisons/open-to-company.svelte';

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
	const live = $derived(item ? (media.tracked.find((x) => x.id === item!.id) ?? item) : null);

	// `item` drops to null the moment the modal reports closed, but the surface
	// stays mounted for its whole exit animation. An emptied body would collapse
	// the bottom-anchored, h-auto sheet to a grabber-high stub and only THEN slide
	// it away, so hold the last row until a new one arrives: the sheet keeps its
	// shape all the way off screen, and a reopen overwrites this before the
	// browser paints, so no stale title ever shows.
	let shown = $state<TrackedMedia | null>(null);
	$effect(() => {
		if (live) shown = live;
	});
	const t = $derived(live ?? shown);

	// Keyed off the row rather than `item`, for the same reason: closing must not
	// pull the rich detail (and with it a third of the height) out from under the
	// exit. Only a genuinely different row reloads.
	let loadedFor = '';
	$effect(() => {
		const cur = t;
		if (!cur || cur.id === loadedFor) return;
		loadedFor = cur.id;
		rich = null;
		loading = true;
		void api
			.getMediaDetail(cur.provider, cur.externalId, cur.kind)
			.then((r) => {
				if (loadedFor === cur.id) rich = r;
			})
			.catch(() => {})
			.finally(() => {
				if (loadedFor === cur.id) loading = false;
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

	// ── Cover art: "Change cover" opens the shared picker (source
	//    alternatives + the user's library + upload); "Use source art"
	//    UNLINKS the custom cover - the image stays in the user's library -
	//    and "Fetch cover" adopts source art onto a row that has none. ──────
	let pickerOpen = $state(false);
	let coverBusy = $state(false);

	// A picker belongs to the row that opened it. The modal itself now holds its
	// last row through the exit, so the picker stays mounted too (unmounting with
	// the flag still set is what would pop it open over the next title); close it
	// whenever the modal closes or swaps rows instead.
	let pickerFor = '';
	$effect(() => {
		const id = item?.id ?? '';
		if (id === pickerFor) return;
		pickerFor = id;
		pickerOpen = false;
	});

	const coverOptionsLoader = $derived.by(() => {
		const cur = t;
		return cur ? () => api.getMediaCoverOptions(cur.id).then((r) => r.options) : null;
	});

	async function applyPick(choice: CoverSelection) {
		if (!t) return;
		media.adopt(
			await api.setMediaCover(
				t.id,
				choice.source === 'provider'
					? { source: 'provider', url: choice.url }
					: { source: 'library', itemId: choice.item.id }
			)
		);
	}

	async function useSourceArt() {
		if (!t || coverBusy) return;
		coverBusy = true;
		try {
			media.adopt(await api.clearMediaCover(t.id));
			toast.success('Back to the source art. Your image stays in your library.');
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

	// The modal's header, hoisted out of the body: ResponsiveModal owns the
	// title/description (and keeps them sr-only on the native sheet), so they
	// have to resolve even while the modal is closed and `t` is null.
	const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
	const headerTitle = $derived(rich?.title ?? t?.title ?? '');
	const headerMeta = $derived.by(() => {
		if (!t) return undefined;
		const unit = unitOf(t.kind);
		return (
			[
				cap(t.kind),
				rich?.year,
				rich?.status ? cap(rich.status) : null,
				totalEps ? `${totalEps} ${unit === 'Ch' ? 'chapters' : 'episodes'}` : null,
				rich?.runtimeMin ? `${rich.runtimeMin} min` : null
			]
				.filter(Boolean)
				.join(' · ') || undefined
		);
	});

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

<ResponsiveModal
	open={item !== null}
	onOpenChange={(v) => !v && (item = null)}
	title={headerTitle}
	description={headerMeta}
	contentClass="sm:max-w-xl"
>
	<div class="space-y-4">
		{#if t}
			{@const eps = episodeCount(t, rich)}
			{@const unit = unitOf(t.kind)}
			{@const watched = new Set(t.watchedEpisodes)}
			<!-- The row's art wins - it carries the user's pick (a linked cover or
			     a chosen alternative); the detail probe's default only fills a
			     genuinely art-less row. -->
			{@const cover = t.imageUrl ?? rich?.imageUrl}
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

			<!-- Cover controls, kept to one quiet row: the picker holds the real
			     choices; revert shows only while a custom cover is linked; fetch
			     only when the row itself has no art to give the shelves. -->
			<div class="flex flex-wrap items-center gap-2">
				<Button
					type="button"
					variant="ghost"
					size="sm"
					class="h-10 gap-1.5 text-muted-foreground"
					disabled={coverBusy}
					onclick={() => (pickerOpen = true)}
				>
					{#if coverBusy}
						<Loader size="sm" />
					{:else}
						<ImagePlus class="size-3.5" />
					{/if}
					{cover ? 'Change cover' : 'Add a cover'}
				</Button>
				{#if t.coverItemId}
					<Button
						type="button"
						variant="ghost"
						size="sm"
						class="h-10 gap-1.5 text-muted-foreground"
						disabled={coverBusy}
						onclick={useSourceArt}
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

			<!-- Being findable on this ONE title, and whoever that finds. It sits on
			     the title's own surface because that is the grain the consent has:
			     per title, not per account, so somebody can be open about the show
			     and private about the book. -->
			<OpenToCompany item={t} />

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
	</div>
</ResponsiveModal>

<CoverPicker
	bind:open={pickerOpen}
	currentUrl={t?.imageUrl ?? rich?.imageUrl ?? null}
	currentItemId={t?.coverItemId ?? null}
	loadOptions={coverOptionsLoader}
	onPick={applyPick}
/>
