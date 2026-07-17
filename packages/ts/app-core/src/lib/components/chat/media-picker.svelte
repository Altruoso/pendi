<script lang="ts">
	import * as Popover from '@pendi/ui/popover';
	import * as Tooltip from '@pendi/ui/tooltip';
	import { Input } from '@pendi/ui/input';
	import { buttonVariants } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import { tick } from 'svelte';
	import { Sticker, Smile, Bookmark, Search, LoaderCircle, ImageOff } from '@lucide/svelte';
	import type { ClipFeedEntry, ClipItem, ClipKind, LibraryItem } from '@pendi/types';
	import { clips } from '$lib/clips-store.svelte.js';
	import { emojiCatalog } from '$lib/emoji-catalog.svelte.js';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { KLIPY_POWERED_BY } from '$lib/klipy-brand.js';
	import type { EmojiInsert } from './editor/emoji-node.js';

	// A composer-anchored picker for GIFs / stickers / clips / memes (Klipy). Tap
	// a result → it bubbles up via `onpick` to be staged on the composer (the user
	// can add a caption, then send). The Klipy key never reaches the browser — all
	// search/feed/track calls go through the /clips proxy; only resolved CDN media
	// is loaded directly here. Ads Klipy injects inline (≈2 per page) render as
	// sandboxed iframes in their original slots — that's the monetization path.
	// Built as a tabbed shell so an Emoji / Upload tab slots in later unchanged.

	let {
		onpick,
		oninsertemoji,
		onpicklibrary,
		disabled = false
	}: {
		onpick: (item: ClipItem) => void;
		/** Insert a custom emoji/sticker into the composer (Emoji tab). */
		oninsertemoji?: (entry: EmojiInsert) => void;
		/** Stage a saved library gif as an attachment (Saved tab). */
		onpicklibrary?: (item: LibraryItem) => void;
		disabled?: boolean;
	} = $props();

	const KINDS: { kind: ClipKind; label: string }[] = [
		{ kind: 'gif', label: 'GIFs' },
		{ kind: 'sticker', label: 'Stickers' },
		{ kind: 'clip', label: 'Clips' },
		{ kind: 'meme', label: 'Memes' }
	];

	let open = $state(false);
	let kind = $state<ClipKind>('gif');
	let query = $state('');
	let entries = $state<ClipFeedEntry[]>([]);
	let page = $state(1);
	let hasNext = $state(false);
	let loading = $state(false);
	let error = $state(false);
	let loadedOnce = $state(false);
	let categories = $state<{ label: string; query: string; previewUrl?: string }[]>([]);
	let gridW = $state(0);
	let scroller = $state<HTMLElement | null>(null);
	let reqSeq = 0;

	// Library-backed tabs (custom emoji + saved gifs) sit alongside the Klipy
	// kinds. `activeTab` selects which section renders; `kind` still drives the
	// Klipy feed for the clip tabs.
	let activeTab = $state<ClipKind | 'emoji' | 'saved'>('gif');
	let emojiQuery = $state('');
	let savedGifs = $state<LibraryItem[]>([]);
	let savedLoading = $state(false);
	let savedError = $state(false);
	let savedUnavailable = $state(false);
	let savedLoadedOnce = $state(false);

	const q = $derived(query.trim());
	const mode = $derived<'search' | 'trending'>(q ? 'search' : 'trending');
	const visibleKinds = $derived(
		clips.aliveKinds ? KINDS.filter((k) => clips.aliveKinds!.includes(k.kind)) : KINDS
	);
	const kindLabel = $derived(KINDS.find((k) => k.kind === kind)?.label.toLowerCase() ?? 'gifs');

	const isClipTab = $derived(activeTab !== 'emoji' && activeTab !== 'saved');
	const myEmoji = $derived(emojiCatalog.self());
	const filteredEmoji = $derived(
		emojiQuery.trim() ? emojiCatalog.search(emojiQuery, 64) : myEmoji.entries
	);

	// Masonry: a CSS-columns grid; we measure its width to scale ad iframes (which
	// have fixed creative dimensions) down into a column without distortion.
	const COLS = 3;
	const GAP = 8;
	// Fallback ≈ a 3-column split of the popover (min(92vw,420) − padding) so ads
	// mount close to their final size instead of jumping when gridW measures.
	const colW = $derived(gridW ? Math.floor((gridW - GAP * (COLS - 1)) / COLS) : 130);

	// (Re)load page 1 whenever the kind or the (debounced) query changes while open.
	$effect(() => {
		if (!open) return;
		const k = kind;
		const term = q;
		const mine = ++reqSeq;
		loading = true;
		error = false;
		const t = setTimeout(() => void firstPage(mine, k, term), term ? 300 : 0);
		return () => clearTimeout(t);
	});

	// Category chips for the active kind (shown when not searching).
	$effect(() => {
		if (!open) return;
		const k = kind;
		void clips.loadCategories(k).then((c) => {
			if (kind === k) categories = c;
		});
	});

	// If Klipy reports the active kind unhealthy, snap to the first available tab
	// so the picker never sits on a hidden kind with no highlighted tab.
	$effect(() => {
		const alive = clips.aliveKinds;
		if (alive && !alive.includes(kind) && visibleKinds[0]) kind = visibleKinds[0].kind;
	});

	// Reset to a fresh trending view when the picker closes, so reopening never
	// flashes the previous query/results before the new load resolves.
	$effect(() => {
		if (!open) {
			query = '';
			entries = [];
			loadedOnce = false;
			error = false;
		}
	});

	async function firstPage(mine: number, k: ClipKind, term: string) {
		const res = await clips.loadFeed({
			kind: k,
			mode: term ? 'search' : 'trending',
			...(term ? { q: term } : {}),
			page: 1
		});
		if (mine !== reqSeq) return;
		loadedOnce = true;
		loading = false;
		if (!res) {
			error = true;
			entries = [];
			return;
		}
		entries = res.entries;
		page = res.page;
		hasNext = res.hasNext;
		void ensureFilled(mine);
	}

	// Bootstrap the infinite scroll: `onScroll` → `more()` can only ever fire once
	// the results container overflows, but a first page of wide/short trending
	// tiles frequently doesn't fill the tall 46vh box on desktop — leaving the
	// feed frozen at page 1 with no way to load more (the reported "scroll doesn't
	// work until you search" bug). Keep paging until the container is actually
	// scrollable, there's nothing more, or the request was superseded. Capped so a
	// feed that never overflows can't loop forever. On phones the first page
	// already overflows, so this is a no-op (no wasted fetches).
	async function ensureFilled(mine: number) {
		for (let i = 0; i < 8; i++) {
			await tick();
			const el = scroller;
			if (!el || mine !== reqSeq || !hasNext) return;
			if (el.scrollHeight > el.clientHeight + 1) return;
			await more();
			if (mine !== reqSeq) return;
		}
	}

	async function more() {
		if (loading || !hasNext) return;
		const mine = reqSeq;
		loading = true;
		const res = await clips.loadFeed({
			kind,
			mode,
			...(q ? { q } : {}),
			page: page + 1
		});
		if (mine !== reqSeq) return;
		loading = false;
		if (res) {
			entries = [...entries, ...res.entries];
			page = res.page;
			hasNext = res.hasNext;
		}
	}

	function onScroll(e: Event) {
		const el = e.currentTarget as HTMLElement;
		if (el.scrollHeight - el.scrollTop - el.clientHeight < 280) void more();
	}

	function choose(item: ClipItem) {
		// Klipy 'view' engagement signal on pick; 'share' fires server-side on send.
		if (item.slug) clips.track({ kind: item.kind, slug: item.slug, action: 'view' });
		onpick(item);
		open = false;
	}

	function searchCategory(c: { query: string }) {
		query = c.query;
	}

	// ── Library tabs (emoji + saved gifs) ──────────────────────────────────────
	$effect(() => {
		if (open && activeTab === 'emoji') emojiCatalog.self();
	});
	$effect(() => {
		if (open && activeTab === 'saved' && !savedLoadedOnce) void loadSaved();
	});

	async function loadSaved() {
		savedLoading = true;
		savedError = false;
		try {
			savedGifs = await api.listLibraryItems(['gif']);
			savedUnavailable = false;
		} catch (e) {
			if (e instanceof ServerRequiredError) savedUnavailable = true;
			else savedError = true;
		} finally {
			savedLoading = false;
			savedLoadedOnce = true;
		}
	}

	function selectClipTab(k: ClipKind) {
		activeTab = k;
		kind = k;
	}

	function chooseEmoji(e: { shortcode: string; url: string; isSticker: boolean }) {
		// Keep the picker open so several emoji can be inserted in a row; click
		// outside to dismiss (gifs/attachments still close — one per message).
		oninsertemoji?.({ shortcode: e.shortcode, url: e.url, isSticker: e.isSticker });
	}

	function chooseSaved(item: LibraryItem) {
		onpicklibrary?.(item);
		open = false;
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		{disabled}
		class={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'shrink-0 text-muted-foreground')}
		aria-label="GIFs, stickers & memes"
		title="GIFs, stickers & memes"
	>
		<Sticker class="size-5" />
	</Popover.Trigger>
	<!-- Cap to the space floating-ui has above the trigger so the on-screen
	     keyboard can't shove the popover (and its search field) off the top of the
	     screen on mobile. The results area is the only part that flex-shrinks (all
	     the chrome below is `shrink-0`), so the search bar stays pinned + visible
	     and the gifs simply scroll in whatever height remains. -->
	<Popover.Content
		class="flex max-h-[var(--bits-popover-content-available-height)] w-[min(92vw,420px)] flex-col overflow-hidden p-0"
		align="start"
		side="top"
		sideOffset={8}
	>
		<!-- Tabs: Klipy kinds + the library-backed Emoji & Saved tabs -->
		<div
			class="scrollbar-subtle scroll-fade-x flex shrink-0 gap-1 overflow-x-auto border-b p-2 [--scroll-fade:8px]"
		>
			{#each visibleKinds as t (t.kind)}
				<button
					type="button"
					onclick={() => selectClipTab(t.kind)}
					class={cn(
						'shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
						activeTab === t.kind
							? 'bg-primary/10 text-primary'
							: 'text-muted-foreground hover:bg-muted'
					)}
				>
					{t.label}
				</button>
			{/each}
			<button
				type="button"
				onclick={() => (activeTab = 'emoji')}
				class={cn(
					'flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
					activeTab === 'emoji'
						? 'bg-primary/10 text-primary'
						: 'text-muted-foreground hover:bg-muted'
				)}
			>
				<Smile class="size-3.5" /> Emoji
			</button>
			<button
				type="button"
				onclick={() => (activeTab = 'saved')}
				class={cn(
					'flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
					activeTab === 'saved'
						? 'bg-primary/10 text-primary'
						: 'text-muted-foreground hover:bg-muted'
				)}
			>
				<Bookmark class="size-3.5" /> Saved
			</button>
		</div>

		{#if isClipTab}
			<!-- Search -->
			<div class="relative shrink-0 p-2">
				<Search
					class="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<!-- KLIPY brand guideline (required): identify the content source in the
				     search placeholder, with KLIPY fully capitalized. -->
				<Input bind:value={query} placeholder="Search KLIPY" class="h-9 pl-9" />
			</div>

			<!-- Category chips (browse) -->
			{#if !q && categories.length}
				<div
					class="scroll-fade-x flex shrink-0 gap-1.5 overflow-x-auto px-2 pb-2 [--scroll-fade:8px]"
				>
					{#each categories.slice(0, 14) as c (c.query)}
						<button
							type="button"
							onclick={() => searchCategory(c)}
							class="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
						>
							{c.label}
						</button>
					{/each}
				</div>
			{/if}

			<!-- Results -->
			<div
				bind:this={scroller}
				class="scrollbar-subtle scroll-fade-y max-h-[46vh] min-h-40 overflow-y-auto [scrollbar-gutter:stable] px-2 py-2 [--scroll-fade:8px]"
				onscroll={onScroll}
			>
				{#if clips.unavailable}
					{@render teach(
						'Messaging media needs a Pendi server.',
						'Open chat on a hosted Pendi to send GIFs and stickers.'
					)}
				{:else if loadedOnce && !clips.available}
					{@render teach(
						`This server can’t load ${kindLabel} yet.`,
						'It needs a Klipy key (KLIPY_WEB) configured server-side. Text messaging works without it.'
					)}
				{:else if loading && entries.length === 0}
					<div class="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
						<LoaderCircle class="size-4 animate-spin" /> Loading…
					</div>
				{:else if error && entries.length === 0}
					<div
						class="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground"
					>
						<ImageOff class="size-5" />
						<p>Couldn’t load right now.</p>
						<button
							type="button"
							class="text-xs font-medium text-primary hover:underline"
							onclick={() => {
								error = false;
								loading = true;
								void firstPage(++reqSeq, kind, q);
							}}>Try again</button
						>
					</div>
				{:else if entries.length === 0}
					<p class="py-10 text-center text-sm text-muted-foreground">
						{q ? `No ${kindLabel} for “${q}”.` : `No ${kindLabel} right now.`}
					</p>
				{:else}
					<div bind:clientWidth={gridW} style="column-count:{COLS};column-gap:{GAP}px">
						{#each entries as entry, i (i)}
							<div class="mb-2 break-inside-avoid" style="break-inside:avoid">
								{#if entry.type === 'ad'}
									{@const s = Math.min(1, colW / entry.ad.width)}
									<div
										class="relative overflow-hidden rounded-md bg-muted"
										style="width:{colW}px;height:{Math.max(40, Math.round(entry.ad.height * s))}px"
									>
										<!-- Cross-origin Klipy ad creative: allow-same-origin gives it Klipy's
									     origin (not ours), so it can't reach our DOM; allow-popups(-to-escape)
									     is kept so click-through to the advertiser works. no-referrer avoids
									     leaking the Pendi route to the creative. -->
										<iframe
											src={entry.ad.url}
											title="Sponsored"
											loading="lazy"
											scrolling="no"
											referrerpolicy="no-referrer"
											sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
											style="width:{entry.ad.width}px;height:{entry.ad
												.height}px;border:0;transform:scale({s});transform-origin:top left"
										></iframe>
										<span
											class="pointer-events-none absolute top-1 right-1 rounded bg-foreground/60 px-1 text-[9px] font-medium text-background"
											>Ad</span
										>
									</div>
								{:else}
									{@const item = entry.item}
									<button
										type="button"
										onclick={() => choose(item)}
										class="block w-full overflow-hidden rounded-md bg-muted transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-primary"
										title={item.title ?? 'Send'}
										aria-label={item.title ?? `Send ${item.kind}`}
										style="aspect-ratio:{item.width}/{item.height}"
									>
										{#if item.kind === 'clip'}
											<video
												src={item.mp4Url ?? item.url}
												muted
												loop
												autoplay
												playsinline
												class="h-full w-full object-cover"
											></video>
										{:else}
											<img
												src={item.previewUrl}
												alt={item.title ?? ''}
												loading="lazy"
												class="h-full w-full object-cover"
											/>
										{/if}
									</button>
								{/if}
							</div>
						{/each}
						{#if loading && entries.length > 0}
							<div class="flex justify-center py-3 text-muted-foreground">
								<LoaderCircle class="size-4 animate-spin" />
							</div>
						{/if}
					</div>
				{/if}
			</div>

			<!-- KLIPY brand guideline: the official "Powered by KLIPY" lockup, kept
			     visible while the picker is open. The wordmark rides currentColor so it
			     reads on any theme; the chicken keeps KLIPY's brand colors. -->
			<div
				class="flex shrink-0 items-center justify-center border-t px-3 py-2 text-muted-foreground"
			>
				<!-- eslint-disable-next-line svelte/no-at-html-tags — static bundled SVG constant, no user input -->
				<span class="inline-flex [&_svg]:h-4 [&_svg]:w-auto">{@html KLIPY_POWERED_BY}</span>
			</div>
		{:else if activeTab === 'emoji'}
			<!-- Custom emoji / sticker library -->
			<div class="shrink-0 p-2">
				<div class="relative">
					<Search
						class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
					/>
					<Input bind:value={emojiQuery} placeholder="Search your emoji…" class="h-9 pl-9" />
				</div>
			</div>
			<div
				class="scrollbar-subtle scroll-fade-y max-h-[46vh] min-h-40 overflow-y-auto [scrollbar-gutter:stable] px-2 py-2 [--scroll-fade:8px]"
			>
				{#if myEmoji.unavailable}
					{@render teach(
						'Custom emoji need a Pendi server.',
						'Open chat on a hosted Pendi to use your emoji library.'
					)}
				{:else if myEmoji.loading && myEmoji.entries.length === 0}
					<div class="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
						<LoaderCircle class="size-4 animate-spin" /> Loading…
					</div>
				{:else if filteredEmoji.length === 0}
					<p class="py-10 text-center text-sm text-muted-foreground">
						{myEmoji.entries.length === 0
							? 'No custom emoji yet. Add some in Settings › Library.'
							: 'No matches.'}
					</p>
				{:else}
					<Tooltip.Provider delayDuration={200} disableHoverableContent>
						<div class="grid grid-cols-8 gap-1">
							{#each filteredEmoji as e (e.shortcode + e.url)}
								<Tooltip.Root>
									<Tooltip.Trigger
										onclick={() => chooseEmoji(e)}
										class="flex aspect-square items-center justify-center rounded hover:bg-accent"
									>
										<img
											src={e.url}
											alt={e.shortcode}
											loading="lazy"
											class="h-6 w-6 object-contain"
										/>
									</Tooltip.Trigger>
									<Tooltip.Content side="top">
										<span class="font-mono text-xs"
											>{e.isSticker ? `::${e.shortcode}::` : `:${e.shortcode}:`}</span
										>
									</Tooltip.Content>
								</Tooltip.Root>
							{/each}
						</div>
					</Tooltip.Provider>
				{/if}
			</div>
		{:else}
			<!-- Saved gifs (Klipy-saved urls + self-uploaded, server-side WebP) -->
			<div
				class="scrollbar-subtle scroll-fade-y max-h-[46vh] min-h-40 overflow-y-auto [scrollbar-gutter:stable] p-2 [--scroll-fade:8px]"
			>
				{#if savedUnavailable}
					{@render teach(
						'Saved gifs need a Pendi server.',
						'Open chat on a hosted Pendi to use your saved gifs.'
					)}
				{:else if savedLoading && savedGifs.length === 0}
					<div class="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
						<LoaderCircle class="size-4 animate-spin" /> Loading…
					</div>
				{:else if savedError && savedGifs.length === 0}
					<div
						class="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground"
					>
						<ImageOff class="size-5" />
						<p>Couldn’t load your library.</p>
					</div>
				{:else if savedGifs.length === 0}
					<p class="py-10 text-center text-sm text-muted-foreground">
						No saved gifs yet. Upload gifs in Settings › Library.
					</p>
				{:else}
					<div style="column-count:{COLS};column-gap:{GAP}px">
						{#each savedGifs as g (g.id)}
							<button
								type="button"
								onclick={() => chooseSaved(g)}
								class="mb-2 block w-full overflow-hidden rounded-md bg-muted transition-opacity hover:opacity-80"
								style="break-inside:avoid"
								title="Send"
							>
								<img
									src={g.previewUrl ?? g.url}
									alt=""
									loading="lazy"
									class="w-full object-cover"
								/>
							</button>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</Popover.Content>
</Popover.Root>

{#snippet teach(title: string, body: string)}
	<div class="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
		<Sticker class="size-6 text-muted-foreground" />
		<p class="text-sm font-medium">{title}</p>
		<p class="max-w-[16rem] text-xs text-muted-foreground">{body}</p>
	</div>
{/snippet}
