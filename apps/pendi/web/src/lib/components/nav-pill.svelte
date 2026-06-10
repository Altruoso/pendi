<script lang="ts">
	import { page } from '$app/state';
	import { House, Settings } from '@lucide/svelte';
	import { cn } from '@pendi/ui';

	const items = [
		{ href: '/', label: 'Today', icon: House },
		{ href: '/settings', label: 'Settings', icon: Settings }
	];
</script>

<nav
	aria-label="Primary"
	class="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-card/90 p-1 shadow-lg backdrop-blur"
>
	{#each items as item (item.href)}
		{@const Icon = item.icon}
		{@const active =
			item.href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(item.href)}
		<a
			href={item.href}
			aria-label={item.label}
			aria-current={active ? 'page' : undefined}
			class={cn(
				'flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors',
				active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'
			)}
		>
			<Icon class="size-4" />
			<span>{item.label}</span>
		</a>
	{/each}
</nav>
