<script lang="ts">
	import { goto } from '$app/navigation';
	import * as Command from '@pendi/ui/command';
	import { Badge } from '@pendi/ui/badge';
	import { Boxes, CreditCard, Rss, UserRound } from '@lucide/svelte';
	import { adminApi } from '$lib/admin-client';
	import { NAV_ITEMS } from '$lib/nav';
	import type { ProviderLink, Row } from '$lib/types';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	let query = $state('');
	let searching = $state(false);
	let users = $state<Row[]>([]);
	let circles = $state<Row[]>([]);
	let feeds = $state<Row[]>([]);

	// Async results — the palette filters nothing itself.
	let timer: ReturnType<typeof setTimeout> | undefined;
	let seq = 0;
	$effect(() => {
		const q = query.trim();
		clearTimeout(timer);
		if (!open) return;
		if (!q) {
			users = [];
			circles = [];
			feeds = [];
			searching = false;
			return;
		}
		searching = true;
		const mySeq = ++seq;
		timer = setTimeout(async () => {
			try {
				const [u, c, f] = await Promise.all([
					adminApi.users({ q, pageSize: 8 }).catch(() => null),
					adminApi.list('circle', { q, pageSize: 5 }).catch(() => null),
					adminApi.list('feed', { q, pageSize: 5 }).catch(() => null)
				]);
				if (mySeq !== seq) return; // a newer query superseded this one
				users = u?.rows ?? [];
				circles = c?.rows ?? [];
				feeds = f?.rows ?? [];
			} finally {
				if (mySeq === seq) searching = false;
			}
		}, 300);
		return () => clearTimeout(timer);
	});

	function go(href: string) {
		open = false;
		query = '';
		void goto(href);
	}

	const navMatches = $derived.by(() => {
		const q = query.trim().toLowerCase();
		if (!q) return NAV_ITEMS;
		return NAV_ITEMS.filter(
			(i) =>
				i.label.toLowerCase().includes(q) || i.keywords?.some((k) => k.toLowerCase().includes(q))
		);
	});

	// A non-empty query always offers the "Search subscribers" escape hatch, so
	// it's never truly empty then — only a blank query with no async results is.
	const empty = $derived(
		!searching &&
			!users.length &&
			!circles.length &&
			!feeds.length &&
			!navMatches.length &&
			!query.trim()
	);

	function providerBadges(row: Row): ProviderLink[] {
		const p = row.providers;
		return Array.isArray(p)
			? (p as ProviderLink[]).filter((x) => x.providerId !== 'credential')
			: [];
	}
</script>

<Command.Dialog
	bind:open
	shouldFilter={false}
	title="Search"
	description="Find a user, circle, or feed, or jump to a page"
>
	<Command.Input
		placeholder="Search email, name, user id, provider account id…"
		bind:value={query}
	/>
	<Command.List>
		{#if searching}
			<Command.Loading>
				<p class="py-6 text-center text-sm text-muted-foreground">Searching…</p>
			</Command.Loading>
		{/if}
		{#if empty}
			<Command.Empty>No results.</Command.Empty>
		{/if}

		{#if users.length}
			<Command.Group heading="Users">
				{#each users as u, i (u.id)}
					<Command.Item
						value={`user-${u.id}`}
						onSelect={() => go(`/users/${encodeURIComponent(String(u.id))}`)}
					>
						<UserRound />
						<div class="flex min-w-0 flex-1 items-center gap-2">
							<span class="truncate">{String(u.email || u.name || u.id)}</span>
							{#if u.name && u.email}
								<span class="truncate text-xs text-muted-foreground">{String(u.name)}</span>
							{/if}
							{#each providerBadges(u) as pr (pr.providerId + pr.accountId)}
								<Badge variant="outline" class="h-5 px-1.5 text-[0.65rem] capitalize">
									{pr.providerId}
								</Badge>
							{/each}
							{#if Array.isArray(u.flags) && u.flags.includes('emailUnverified')}
								<Badge variant="secondary" class="h-5 px-1.5 text-[0.65rem] text-destructive">
									unverified
								</Badge>
							{/if}
						</div>
					</Command.Item>
					{#if i === 0}
						<!-- A flat second option for the top match (never a nested
						     button inside an option): straight to its billing tab. -->
						<Command.Item
							value={`user-billing-${u.id}`}
							onSelect={() => go(`/users/${encodeURIComponent(String(u.id))}?tab=billing`)}
						>
							<CreditCard class="opacity-60" />
							<span class="truncate text-muted-foreground">
								Billing for {String(u.email || u.name || u.id)}
							</span>
						</Command.Item>
					{/if}
				{/each}
			</Command.Group>
		{/if}

		{#if circles.length}
			<Command.Group heading="Circles">
				{#each circles as c (c._key)}
					<Command.Item
						value={`circle-${c._key}`}
						onSelect={() => go(`/circles/${encodeURIComponent(String(c._key))}`)}
					>
						<Boxes />
						<span class="truncate">{String(c.name ?? c._key)}</span>
					</Command.Item>
				{/each}
			</Command.Group>
		{/if}

		{#if feeds.length}
			<Command.Group heading="Feeds">
				{#each feeds as f (f._key)}
					<Command.Item
						value={`feed-${f._key}`}
						onSelect={() => go(`/feeds/${encodeURIComponent(String(f._key))}`)}
					>
						<Rss />
						<span class="truncate">{String(f.title ?? f.url ?? f._key)}</span>
					</Command.Item>
				{/each}
			</Command.Group>
		{/if}

		{#if navMatches.length || query.trim()}
			<!-- Renders on any non-empty query too, so the "Search subscribers"
			     escape hatch below survives an email / id / uuid that matches no nav item. -->
			<Command.Group heading="Go to">
				{#each navMatches as item (item.href)}
					{@const Icon = item.icon}
					<Command.Item value={`nav-${item.href}`} onSelect={() => go(item.href)}>
						<Icon />
						{item.label}
					</Command.Item>
				{/each}
				{#if query.trim()}
					<Command.Item
						value="nav-subscribers"
						onSelect={() => go(`/billing/subscribers?q=${encodeURIComponent(query.trim())}`)}
					>
						<CreditCard />
						Search subscribers for “{query.trim()}”
					</Command.Item>
				{/if}
			</Command.Group>
		{/if}
	</Command.List>
</Command.Dialog>
