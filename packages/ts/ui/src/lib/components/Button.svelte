<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { clsx } from 'clsx';
	import { twMerge } from 'tailwind-merge';

	interface Props extends HTMLButtonAttributes {
		variant?: 'primary' | 'ghost';
		children?: Snippet;
	}

	let { variant = 'primary', class: className, children, ...rest }: Props = $props();

	const base =
		'inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium transition';
	const variants = {
		primary: 'bg-black text-white hover:bg-black/90',
		ghost: 'bg-transparent text-black hover:bg-black/5'
	};
</script>

<button class={twMerge(clsx(base, variants[variant], className))} {...rest}>
	{@render children?.()}
</button>
