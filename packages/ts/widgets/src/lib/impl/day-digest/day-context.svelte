<script lang="ts">
	// The presentational body of the "This day" digest: the reminders & deadlines,
	// episodes, and reader sections, given already-filtered data. Shared by the
	// day-digest widget tile and the app's journal compose page so both render
	// identically. Pure rendering — no fetching (the host passes filtered data).
	import type { DayContextData } from './digest-data.js';
	import { hasDayContext } from './digest-data.js';
	import type { FeedItem } from '@pendi/types';
	import { BellRing, CheckSquare, Tv, Rss } from '@lucide/svelte';
	import { clockOf } from './digest-util.js';

	let {
		data,
		hour12 = true,
		cap = 3,
		feedCap,
		editing = false,
		loading = false,
		emptyText = 'A quiet day. Nothing scheduled to land.',
		onOpenFeedItem
	}: {
		data: DayContextData;
		hour12?: boolean;
		/** Max items per section (the tile caps tight; the journal page shows more). */
		cap?: number;
		/** Override the cap for the reader feed only — the expanded view passes Infinity
		 *  to show the day's whole feed. Defaults to `cap`. */
		feedCap?: number;
		/** Board edit-mode: suppress link taps. */
		editing?: boolean;
		loading?: boolean;
		emptyText?: string;
		/** Open a reader item in the app's article sheet (read-here-first) instead of
		 *  jumping straight to the publisher. When omitted, items are plain links. */
		onOpenFeedItem?: (item: FeedItem) => void;
	} = $props();

	const anything = $derived(hasDayContext(data));
	const remindersCount = $derived(data.reminders.length + data.dueTodos.length);
	const feedLimit = $derived(feedCap ?? cap);
</script>

<div class="space-y-3">
	{#if loading}
		<div class="space-y-2">
			<div class="h-4 w-2/3 animate-pulse rounded bg-muted/60"></div>
			<div class="h-4 w-1/2 animate-pulse rounded bg-muted/60"></div>
		</div>
	{:else}
		<!-- Reminders & deadlines -->
		{#if remindersCount}
			<div class="space-y-1.5">
				<p class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
					<BellRing class="size-3.5" /> Reminders & deadlines
				</p>
				<ul class="space-y-1">
					{#each data.reminders.slice(0, cap) as r (r.id)}
						<li class="flex items-center gap-2 text-sm">
							<span class="min-w-0 flex-1 truncate">{r.message}</span>
							<span class="shrink-0 text-xs tabular-nums text-muted-foreground"
								>{clockOf(r.dueAt, hour12)}</span
							>
						</li>
					{/each}
					{#each data.dueTodos.slice(0, Math.max(0, cap - data.reminders.length)) as t (t.id)}
						<li class="flex items-center gap-2 text-sm">
							<CheckSquare class="size-3.5 shrink-0 text-muted-foreground" />
							<span class="min-w-0 flex-1 truncate">{t.title}</span>
							<span class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary"
								>due</span
							>
						</li>
					{/each}
				</ul>
			</div>
		{/if}

		<!-- Episode releases -->
		{#if data.releases.length}
			<div class="space-y-1.5">
				<p class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
					<Tv class="size-3.5" /> Episodes out
				</p>
				<ul class="space-y-1">
					{#each data.releases.slice(0, cap) as rel (rel.provider + rel.externalId + rel.label)}
						<li class="flex items-center gap-2 text-sm">
							{#if rel.imageUrl}
								<img
									src={rel.imageUrl}
									alt=""
									class="h-8 w-6 shrink-0 rounded object-cover"
									loading="lazy"
								/>
							{/if}
							<span class="min-w-0 flex-1 truncate">
								{rel.title}
								<span class="text-muted-foreground">· {rel.label}</span>
							</span>
							<span class="shrink-0 text-xs tabular-nums text-muted-foreground"
								>{clockOf(rel.releaseAt, hour12)}</span
							>
						</li>
					{/each}
				</ul>
			</div>
		{/if}

		<!-- Reader feed -->
		{#if data.feedItems.length}
			<div class="space-y-1.5">
				<p class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
					<Rss class="size-3.5" /> In your reader
				</p>
				<ul class="space-y-1">
					{#each data.feedItems.slice(0, feedLimit) as f (f.feedId + f.guid)}
						<li class="text-sm">
							{#if onOpenFeedItem}
								<button
									type="button"
									class="block w-full truncate text-left hover:underline disabled:pointer-events-none"
									disabled={editing}
									onclick={() => onOpenFeedItem?.(f)}
								>
									{f.title}
								</button>
							{:else}
								<!-- external feed URL, opened in a new tab; no app route to resolve() -->
								<!-- eslint-disable svelte/no-navigation-without-resolve -->
								<a
									href={f.link ?? '#'}
									target="_blank"
									rel="noreferrer noopener"
									class="block truncate hover:underline"
									class:pointer-events-none={editing || !f.link}
								>
									{f.title}
								</a>
								<!-- eslint-enable svelte/no-navigation-without-resolve -->
							{/if}
							<span class="block truncate text-[11px] text-muted-foreground">{f.feedTitle}</span>
						</li>
					{/each}
				</ul>
			</div>
		{/if}

		{#if !anything}
			<p class="text-sm text-muted-foreground">{emptyText}</p>
		{/if}
	{/if}
</div>
