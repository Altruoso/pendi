<script lang="ts">
	/**
	 * Shared nav.
	 *
	 * The in-page anchors are written absolute (`/#features`, not `#features`) so
	 * the same header works on /compare/motion, where a bare fragment would
	 * scroll to nothing and look broken.
	 */
	import { page } from '$app/state';
	import { APP_URL } from '$lib/site';

	const links = [
		{ href: '/#features', label: 'What it does' },
		{ href: '/compare', label: 'Compare' },
		{ href: '/faq', label: 'FAQ' }
	];

	const path = $derived(page.url.pathname);
</script>

<header class="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
	<a href="/" class="font-display text-2xl font-semibold tracking-tight">Pendi</a>
	<nav class="flex items-center gap-2 sm:gap-5" aria-label="Primary">
		{#each links as l (l.href)}
			<a
				href={l.href}
				aria-current={path === l.href ? 'page' : undefined}
				class="hidden text-sm text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:text-foreground sm:block"
			>
				{l.label}
			</a>
		{/each}
		<a
			href={APP_URL}
			class="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03] active:scale-[0.98]"
		>
			Open the app
		</a>
	</nav>
</header>
