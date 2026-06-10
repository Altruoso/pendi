<script lang="ts">
	import { onMount } from 'svelte';
	import DOMPurify from 'dompurify';
	import { toast } from 'svelte-sonner';
	import type {
		FeedItem,
		FeedRecommendation,
		FeedSubscription,
		MediaKind,
		MediaRelease,
		MediaSearchResult,
		TrackedMedia
	} from '@pendi/types';
	import * as Tabs from '@pendi/ui/tabs';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Select from '@pendi/ui/select';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import {
		Plus,
		Rss,
		X,
		ExternalLink,
		CheckCheck,
		Search,
		CalendarClock,
		Sparkles
	} from '@lucide/svelte';
	import { api } from '$lib/api';
	import { auth } from '$lib/auth.svelte';

	let view = $state<'auth' | 'guest' | 'ready'>('auth');

	// ── Articles state ─────────────────────────────────────────────────────────
	let subs = $state<FeedSubscription[]>([]);
	let items = $state<FeedItem[]>([]);
	let recommendations = $state<FeedRecommendation[]>([]);
	let unreadOnly = $state(false);
	let activeFeed = $state<string | null>(null);
	let loadingItems = $state(false);
	let addOpen = $state(false);
	let addUrl = $state('');
	let adding = $state(false);
	let reading = $state<FeedItem | null>(null);

	// ── Watchlist state ────────────────────────────────────────────────────────
	let tracked = $state<TrackedMedia[]>([]);
	let releases = $state<MediaRelease[]>([]);
	let mediaQuery = $state('');
	let mediaKind = $state<MediaKind>('anime');
	let mediaResults = $state<MediaSearchResult[]>([]);
	let mediaSearching = $state(false);
	let searchSeq = 0;
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;

	const KINDS: { v: MediaKind; l: string }[] = [
		{ v: 'anime', l: 'Anime' },
		{ v: 'manga', l: 'Manga' },
		{ v: 'tv', l: 'TV show' },
		{ v: 'movie', l: 'Movie' },
		{ v: 'game', l: 'Game' },
		{ v: 'book', l: 'Book' }
	];

	const unreadCount = $derived(items.filter((i) => !i.read).length);

	async function loadArticles() {
		loadingItems = true;
		try {
			[subs, items] = await Promise.all([
				api.getFeedSubscriptions(),
				api.getFeedItems({
					unreadOnly,
					feedId: activeFeed ?? undefined,
					limit: 100
				})
			]);
			if (!subs.length || !recommendations.length) {
				recommendations = await api.getFeedRecommendations().catch(() => []);
			}
		} catch {
			toast.error("Couldn't load your reader just now.");
		} finally {
			loadingItems = false;
		}
	}

	async function loadWatchlist() {
		try {
			[tracked, releases] = await Promise.all([api.getTrackedMedia(), api.getReleases()]);
		} catch {
			/* watchlist is non-critical */
		}
	}

	async function subscribe(url: string) {
		adding = true;
		try {
			await api.subscribeFeed(url);
			toast.success('Subscribed.');
			addUrl = '';
			addOpen = false;
			await loadArticles();
		} catch (err) {
			toast.error((err as Error).message.replace(/^Pendi API \d+ [^:]*/, 'Subscription failed'));
		} finally {
			adding = false;
		}
	}

	async function unsubscribe(feedId: string) {
		try {
			await api.unsubscribeFeed(feedId);
			if (activeFeed === feedId) activeFeed = null;
			await loadArticles();
		} catch {
			toast.error("Couldn't unsubscribe.");
		}
	}

	function openItem(item: FeedItem) {
		reading = item;
		if (!item.read) {
			items = items.map((i) => (i.guid === item.guid ? { ...i, read: true } : i));
			void api.markFeedItemsRead([item.guid]).catch(() => {});
		}
	}

	async function markAllRead() {
		items = items.map((i) => ({ ...i, read: true }));
		try {
			await api.markFeedItemsRead('all');
		} catch {
			toast.error("Couldn't mark everything read.");
		}
	}

	function onMediaQuery() {
		clearTimeout(debounceTimer);
		const q = mediaQuery.trim();
		if (q.length < 2) {
			mediaResults = [];
			return;
		}
		debounceTimer = setTimeout(async () => {
			const mine = ++searchSeq;
			mediaSearching = true;
			try {
				const { results } = await api.searchMedia(q, mediaKind);
				if (mine === searchSeq) mediaResults = results;
			} catch {
				if (mine === searchSeq) mediaResults = [];
			} finally {
				if (mine === searchSeq) mediaSearching = false;
			}
		}, 350);
	}

	async function track(r: MediaSearchResult) {
		try {
			await api.trackMedia({
				kind: r.kind,
				provider: r.provider,
				externalId: r.externalId,
				title: r.title,
				imageUrl: r.imageUrl,
				url: r.url
			});
			mediaQuery = '';
			mediaResults = [];
			toast.success(`Tracking "${r.title}" — releases will land on your timeline.`);
			await loadWatchlist();
		} catch {
			toast.error("Couldn't track that.");
		}
	}

	async function untrack(t: TrackedMedia) {
		try {
			await api.untrackMedia(t.id);
			await loadWatchlist();
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	const stripHtml = (html: string): string => {
		const div = document.createElement('div');
		div.innerHTML = html;
		return (div.textContent ?? '').trim();
	};
	const clean = (html: string): string => DOMPurify.sanitize(html);
	const timeAgo = (iso?: string): string => {
		if (!iso) return '';
		const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
		if (mins < 60) return `${mins}m ago`;
		const h = Math.round(mins / 60);
		if (h < 24) return `${h}h ago`;
		const d = Math.round(h / 24);
		return d === 1 ? 'yesterday' : `${d}d ago`;
	};
	const releaseDay = (iso: string): string => {
		const today = new Date().toISOString().slice(0, 10);
		const d = iso.slice(0, 10);
		if (d === today) return 'today';
		const dt = new Date(d + 'T00:00:00');
		return dt.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
	};

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		view = 'ready';
		await Promise.all([loadArticles(), loadWatchlist()]);
	});
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	{#if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<Rss class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your reader</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				News and releases from the things you care about, inside Pendi.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'ready'}
		<header class="mb-6 space-y-1">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Reader</h1>
			<p class="text-sm text-muted-foreground">
				The things you follow, without opening five other apps.
			</p>
		</header>

		<Tabs.Root value="articles" class="w-full">
			<Tabs.List class="grid w-full grid-cols-2">
				<Tabs.Trigger value="articles">
					Articles{#if unreadCount}&nbsp;<span class="text-xs text-muted-foreground"
							>({unreadCount})</span
						>{/if}
				</Tabs.Trigger>
				<Tabs.Trigger value="watchlist">Watchlist</Tabs.Trigger>
			</Tabs.List>

			<!-- ── Articles ─────────────────────────────────────────────────────── -->
			<Tabs.Content value="articles" class="space-y-4 pt-4">
				{#if subs.length}
					<div class="flex items-center gap-2 overflow-x-auto pb-1">
						<button
							type="button"
							class={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${activeFeed === null ? 'border-primary/40 bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
							onclick={() => {
								activeFeed = null;
								void loadArticles();
							}}
						>
							All
						</button>
						{#each subs as s (s.feed.id)}
							<span
								class={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${activeFeed === s.feed.id ? 'border-primary/40 bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
							>
								<button
									type="button"
									onclick={() => {
										activeFeed = s.feed.id;
										void loadArticles();
									}}
								>
									{s.feed.title}
								</button>
								{#if activeFeed === s.feed.id}
									<button
										type="button"
										aria-label="Unsubscribe from {s.feed.title}"
										title="Unsubscribe"
										onclick={() => unsubscribe(s.feed.id)}
									>
										<X class="size-3" />
									</button>
								{/if}
							</span>
						{/each}
					</div>

					<div class="flex items-center justify-between gap-3">
						<div class="flex items-center gap-2">
							<Switch
								id="unread-only"
								checked={unreadOnly}
								onCheckedChange={(v) => {
									unreadOnly = v;
									void loadArticles();
								}}
							/>
							<Label for="unread-only" class="text-xs text-muted-foreground">Unread only</Label>
						</div>
						<div class="flex gap-2">
							<Button variant="ghost" size="sm" class="gap-1.5" onclick={markAllRead}>
								<CheckCheck class="size-3.5" /> Mark all read
							</Button>
							<Button variant="outline" size="sm" class="gap-1.5" onclick={() => (addOpen = true)}>
								<Plus class="size-3.5" /> Add feed
							</Button>
						</div>
					</div>

					{#if loadingItems}
						<div class="space-y-2.5">
							{#each Array(4) as _, i (i)}
								<div class="h-20 animate-pulse rounded-xl bg-muted"></div>
							{/each}
						</div>
					{:else if items.length}
						<ul class="space-y-2.5">
							{#each items as item (item.feedId + item.guid)}
								<li>
									<button
										type="button"
										class="w-full rounded-xl border p-3.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
										onclick={() => openItem(item)}
									>
										<div class="flex items-center gap-2 text-xs text-muted-foreground">
											{#if !item.read}
												<span class="size-1.5 shrink-0 rounded-full bg-primary"></span>
											{/if}
											<span class="truncate">{item.feedTitle}</span>
											{#if item.publishedAt}
												<span class="ml-auto shrink-0">{timeAgo(item.publishedAt)}</span>
											{/if}
										</div>
										<h3 class="mt-1 line-clamp-2 text-sm font-medium">{item.title}</h3>
										{#if item.summary}
											<p class="mt-1 line-clamp-2 text-xs leading-snug text-muted-foreground">
												{stripHtml(item.summary)}
											</p>
										{/if}
									</button>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
							{unreadOnly ? "You're all caught up." : 'Nothing here yet — feeds update every half hour.'}
						</p>
					{/if}
				{:else}
					<!-- Empty state: recommended feeds from your interests. -->
					<div class="space-y-4 rounded-xl border border-dashed p-6">
						<div class="text-center">
							<Sparkles class="mx-auto size-6 text-muted-foreground" />
							<p class="mt-2 font-medium">Build your reader</p>
							<p class="mt-1 text-sm text-muted-foreground">
								Based on your goals and hobbies, you might like these:
							</p>
						</div>
						<div class="grid gap-2 sm:grid-cols-2">
							{#each recommendations as r (r.id)}
								<button
									type="button"
									class="group flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
									onclick={() => subscribe(r.url)}
								>
									<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
										<Rss class="size-4" />
									</span>
									<span class="min-w-0 flex-1">
										<span class="block truncate text-sm font-medium">{r.title}</span>
										{#if r.blurb}<span class="block truncate text-xs text-muted-foreground"
												>{r.blurb}</span
											>{/if}
									</span>
									<Plus class="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
								</button>
							{/each}
						</div>
						<Button variant="outline" size="sm" class="gap-1.5" onclick={() => (addOpen = true)}>
							<Plus class="size-3.5" /> Add a feed by URL
						</Button>
					</div>
				{/if}
			</Tabs.Content>

			<!-- ── Watchlist ────────────────────────────────────────────────────── -->
			<Tabs.Content value="watchlist" class="space-y-4 pt-4">
				<div class="flex gap-2">
					<Select.Root type="single" bind:value={mediaKind}>
						<Select.Trigger class="w-32 shrink-0">
							{KINDS.find((k) => k.v === mediaKind)?.l}
						</Select.Trigger>
						<Select.Content>
							{#each KINDS as k (k.v)}
								<Select.Item value={k.v} label={k.l} />
							{/each}
						</Select.Content>
					</Select.Root>
					<div class="relative flex-1">
						<Search
							class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
						/>
						<Input
							class="pl-9"
							bind:value={mediaQuery}
							oninput={onMediaQuery}
							placeholder="Track something — Frieren, Dune, Baldur's Gate…"
						/>
					</div>
				</div>

				{#if mediaSearching}
					<p class="text-xs text-muted-foreground">Searching…</p>
				{:else if mediaResults.length}
					<div class="grid gap-2 sm:grid-cols-2">
						{#each mediaResults as r (r.provider + r.externalId)}
							<button
								type="button"
								class="group flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
								onclick={() => track(r)}
							>
								{#if r.imageUrl}
									<img
										src={r.imageUrl}
										alt=""
										class="h-14 w-10 shrink-0 rounded-md object-cover"
										loading="lazy"
									/>
								{:else}
									<span class="flex h-14 w-10 shrink-0 items-center justify-center rounded-md bg-muted">
										<Search class="size-4" />
									</span>
								{/if}
								<span class="min-w-0 flex-1">
									<span class="block truncate text-sm font-medium">{r.title}</span>
									<span class="block truncate text-xs text-muted-foreground">
										{[r.year, r.subtitle, r.meta?.hltbMainHours ? `~${r.meta.hltbMainHours}h` : null]
											.filter(Boolean)
											.join(' · ')}
									</span>
								</span>
								<Plus class="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
							</button>
						{/each}
					</div>
				{/if}

				{#if releases.length}
					<div class="space-y-2">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Coming up
						</p>
						<ul class="space-y-2">
							{#each releases.slice(0, 8) as rel (rel.provider + rel.externalId + rel.label)}
								<li class="flex items-center gap-2.5 rounded-xl border p-2.5">
									{#if rel.imageUrl}
										<img
											src={rel.imageUrl}
											alt=""
											class="h-12 w-9 shrink-0 rounded-md object-cover"
											loading="lazy"
										/>
									{:else}
										<span class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
											<CalendarClock class="size-4" />
										</span>
									{/if}
									<span class="min-w-0 flex-1">
										<span class="block truncate text-sm font-medium">{rel.title}</span>
										<span class="block text-xs text-muted-foreground">{rel.label}</span>
									</span>
									<span class="shrink-0 text-xs font-medium text-primary"
										>{releaseDay(rel.releaseAt)}</span
									>
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				{#if tracked.length}
					<div class="space-y-2">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Tracking
						</p>
						<ul class="grid gap-2 sm:grid-cols-2">
							{#each tracked as t (t.id)}
								<li class="flex items-center gap-2.5 rounded-xl border p-2.5">
									{#if t.imageUrl}
										<img
											src={t.imageUrl}
											alt=""
											class="h-12 w-9 shrink-0 rounded-md object-cover"
											loading="lazy"
										/>
									{:else}
										<span class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
											<CalendarClock class="size-4" />
										</span>
									{/if}
									<span class="min-w-0 flex-1">
										<span class="block truncate text-sm font-medium">{t.title}</span>
										<span class="block text-xs text-muted-foreground capitalize">{t.kind}</span>
									</span>
									<button
										type="button"
										class="text-muted-foreground transition-colors hover:text-destructive"
										aria-label="Stop tracking {t.title}"
										onclick={() => untrack(t)}
									>
										<X class="size-4" />
									</button>
								</li>
							{/each}
						</ul>
					</div>
				{:else if !mediaResults.length}
					<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
						Track shows, manga, games or books — new episodes and chapters get a slot on your
						timeline the day they drop. Webtoons & web serials work via their RSS feeds in
						Articles.
					</p>
				{/if}
			</Tabs.Content>
		</Tabs.Root>
	{/if}
</main>

<!-- Add-feed dialog -->
<Dialog.Root bind:open={addOpen}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Add a feed</Dialog.Title>
			<Dialog.Description>
				Paste any RSS/Atom URL — news sites, blogs, a RoyalRoad fiction, a Webtoon title, a Steam
				game's news feed.
			</Dialog.Description>
		</Dialog.Header>
		<form
			class="space-y-3"
			onsubmit={(e) => {
				e.preventDefault();
				if (addUrl.trim()) void subscribe(addUrl.trim());
			}}
		>
			<Input bind:value={addUrl} placeholder="https://example.com/feed.xml" type="url" required />
			{#if recommendations.length && subs.length}
				<div class="max-h-44 space-y-1.5 overflow-y-auto">
					{#each recommendations.slice(0, 6) as r (r.id)}
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted"
							onclick={() => subscribe(r.url)}
						>
							<Rss class="size-3.5 shrink-0 text-muted-foreground" />
							<span class="truncate">{r.title}</span>
						</button>
					{/each}
				</div>
			{/if}
			<div class="flex justify-end gap-2">
				<Button type="button" variant="ghost" onclick={() => (addOpen = false)}>Cancel</Button>
				<Button type="submit" disabled={adding}>{adding ? 'Checking…' : 'Subscribe'}</Button>
			</div>
		</form>
	</Dialog.Content>
</Dialog.Root>

<!-- Article view -->
<Dialog.Root open={reading !== null} onOpenChange={(v) => !v && (reading = null)}>
	<Dialog.Content class="max-h-[85vh] overflow-y-auto sm:max-w-xl">
		{#if reading}
			<Dialog.Header>
				<Dialog.Title class="pr-6 leading-snug">{reading.title}</Dialog.Title>
				<Dialog.Description>
					{reading.feedTitle}{reading.publishedAt ? ` · ${timeAgo(reading.publishedAt)}` : ''}
				</Dialog.Description>
			</Dialog.Header>
			<article class="prose-sm space-y-3 text-sm leading-relaxed [&_a]:underline [&_img]:rounded-lg">
				<!-- eslint-disable-next-line svelte/no-at-html-tags — sanitized server-side AND client-side -->
				{@html clean(reading.content || reading.summary)}
			</article>
			{#if reading.link}
				<div class="flex justify-end">
					<Button variant="outline" size="sm" class="gap-1.5" href={reading.link} target="_blank">
						<ExternalLink class="size-3.5" /> Open original
					</Button>
				</div>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
