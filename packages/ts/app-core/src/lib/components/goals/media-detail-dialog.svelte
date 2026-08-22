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

	// The watchlist's metadata and per-episode progress dialog. Reads and writes
	// through the media store, so every list reflects a change at once.
	let {
		item = $bindable(null),
		isPursuit = () => false,
		onPromote
	}: {
		/** The tracked row to show; set to null to close. */
		item?: TrackedMedia | null;
		isPursuit?: (t: TrackedMedia) => boolean;
		onPromote?: (t: TrackedMedia) => void;
	} = $props();

	let rich = $state<MediaDetail | null>(null);
	let loading = $state(false);
	let progressBusy = $state(false);

	// The live row from the store, so a patch made elsewhere reaches this view.
	const live = $derived(item ? (media.tracked.find((x) => x.id === item!.id) ?? item) : null);

	// `item` drops to null the moment the modal reports closed, while the surface
	// stays mounted for its whole exit animation — an emptied body collapses the
	// bottom-anchored sheet to a grabber-high stub and only THEN slides it away.
	// A reopen overwrites this before the browser paints, so no stale title shows.
	let shown = $state<TrackedMedia | null>(null);
	$effect(() => {
		if (live) shown = live;
	});
	const t = $derived(live ?? shown);

	// Keyed off the row rather than `item`, for the same reason: closing must not
	// pull the rich detail, and with it a third of the height, out from under the
	// exit.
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

	// "Use source art" UNLINKS the custom cover rather than deleting it — the
	// image stays in the user's library.
	let pickerOpen = $state(false);
	let coverBusy = $state(false);

	// A picker belongs to the row that opened it, and the modal holds its last row
	// through the exit, so the picker stays mounted: leaving the flag set is what
	// would pop it open over the next title.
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
	/** Ongoing is strictly a serialized-media state: only a kind that PUBLISHES
	 *  OVER TIME can be in it. A game or book without a total merely lacks an
	 *  estimate. */
	const SERIAL_KINDS = new Set<MediaKind>(['anime', 'tv', 'manga', 'webtoon', 'fiction']);
	const ongoing = (x: TrackedMedia): boolean =>
		SERIAL_KINDS.has(x.kind) &&
		(x.meta?.releaseStatus === 'ongoing' ||
			x.meta?.releaseStatus === 'upcoming' ||
			x.meta?.episodes == null);
	/** A game HLTB doesn't know (yet) — promotes fine, the finish line is yours. */
	const unsizedGame = (x: TrackedMedia): boolean =>
		x.kind === 'game' && x.meta?.hltbMainHours == null;

	// A 1000-chapter manga must never render a thousand toggle buttons, and
	// catching up is ONE patch rather than one per chapter.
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

	// Hoisted out of the body because `ResponsiveModal` owns the title and
	// description, so both have to resolve while the modal is closed and `t` is
	// null.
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

	// While the run is open, full coverage means "caught up" and never
	// "completed" — the server applies the same rule.
	const runStatus = $derived(rich?.releaseStatus ?? t?.meta?.releaseStatus ?? undefined);
	const stillComing = $derived(runStatus === 'ongoing' || runStatus === 'upcoming');
	const caughtUp = $derived(
		!!t && totalEps > 0 && !t.completedAt && t.watchedEpisodes.length >= totalEps
	);

	let caughtUpTo = $state<number | undefined>(undefined);
	let chipStart = $state(1);

	const clampStart = (n: number, total: number): number =>
		Math.max(1, Math.min(n, Math.max(1, total - CHIP_WINDOW + 1)));

	// Re-centred when the row or its known total changes, never per toggle, so
	// the chips don't shift under a tapping finger.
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
		// Winding BACK un-completes, as Reset progress does. Catching further
		// FORWARD on a title completed mid-run must not undo that choice.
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
			<!-- The row's art wins: it carries the user's pick, and the detail
			     probe's default only fills a genuinely art-less row. -->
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
					<div class="flex h-1.5 overflow-hidden rounded-full bg-muted">
						<div class="bg-primary" style="width:{(t.watchedEpisodes.length / eps) * 100}%"></div>
					</div>
					{#if caughtUp && stillComing}
						<!-- The timeline promise only holds where a release source exists
						     (airing schedules, next-episode feeds); page media has none, so
						     it gets a warm line that promises nothing. -->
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
							<!-- On EVERY episodic row: watching everything only catches you up
							     on an open run, and dropping a show mid-run counts as done
							     whatever its status. -->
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

			<!-- On the title's own surface because that is the grain the consent
			     has: per title and not per account, so somebody can be open about
			     the show and private about the book. -->
			<OpenToCompany item={t} />

			{#if onPromote && !t.completedAt && !isPursuit(t)}
				<!-- Tracking is not obligation: a pursuit is the explicit "I want to
				     finish this", and an ongoing show promotes with an open finish
				     line rather than not at all. -->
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
