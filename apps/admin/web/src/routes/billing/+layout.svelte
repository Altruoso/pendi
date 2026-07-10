<script lang="ts">
	import { page } from '$app/state';
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();

	const tabs = [
		{ href: '/billing', label: 'Plans' },
		{ href: '/billing/subscribers', label: 'Subscribers' },
		{ href: '/billing/alerts', label: 'Alerts' },
		{ href: '/billing/codes', label: 'Codes' },
		{ href: '/billing/internals', label: 'Internals' }
	];
	const isActive = (href: string) =>
		href === '/billing' ? page.url.pathname === '/billing' : page.url.pathname.startsWith(href);
</script>

<div class="space-y-5">
	<div>
		<h1 class="text-xl font-semibold">Billing</h1>
		<p class="text-sm text-muted-foreground">
			Pricing, subscribers, access codes, and paywall internals. The paywall gates only Pendi-hosted
			AI; BYOK and on-device stay free.
		</p>
	</div>

	<nav class="flex gap-1 border-b" aria-label="Billing sections">
		{#each tabs as t (t.href)}
			<a
				href={t.href}
				class="-mb-px border-b-2 px-3 py-2 text-sm transition-colors {isActive(t.href)
					? 'border-primary font-medium text-foreground'
					: 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'}"
				aria-current={isActive(t.href) ? 'page' : undefined}
			>
				{t.label}
			</a>
		{/each}
	</nav>

	{@render children()}
</div>
