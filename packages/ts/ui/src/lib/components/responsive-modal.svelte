<script lang="ts">
	import type { Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import * as Sheet from '$lib/components/ui/sheet/index.js';

	// One add/create surface, fit to the platform: a centered Dialog on a wide
	// pointer screen, a thumb-reachable bottom Sheet on phone/native. A single
	// bound `open` drives whichever is mounted, so callers never branch on it.
	// Both variants cap their height and scroll, so tall forms never overflow.
	let {
		open = $bindable(false),
		title,
		description,
		contentClass = '',
		children
	}: {
		open?: boolean;
		title: string;
		description?: string;
		contentClass?: string;
		children: Snippet;
	} = $props();

	const desktop = new MediaQuery('(min-width: 640px)');
</script>

{#if desktop.current}
	<Dialog.Root bind:open>
		<Dialog.Content class="max-h-[85vh] overflow-y-auto {contentClass || 'sm:max-w-lg'}">
			<Dialog.Header>
				<Dialog.Title>{title}</Dialog.Title>
				{#if description}
					<Dialog.Description>{description}</Dialog.Description>
				{/if}
			</Dialog.Header>
			{@render children()}
		</Dialog.Content>
	</Dialog.Root>
{:else}
	<Sheet.Root bind:open>
		<!-- Mobile/native bottom sheet: cap the height to the space below the notch
		     (100dvh tracks the keyboard, unlike vh), pad the sides for landscape/curved
		     insets, and reserve the floating native nav bar's height at the bottom (iOS)
		     so content clears it — falling back to the home-indicator inset on web. The
		     content scrolls when it overflows; the header stays put. Mirrors the proven
		     context-sheet pattern. -->
		<Sheet.Content
			side="bottom"
			class="max-h-[calc(100dvh-env(safe-area-inset-top)-1rem)] overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-2xl pt-4 pr-[max(1rem,env(safe-area-inset-right))] pb-[max(5.5rem,calc(var(--sysnav-inset-bottom,env(safe-area-inset-bottom))+1rem))] pl-[max(1rem,env(safe-area-inset-left))] {contentClass}"
		>
			<Sheet.Header class="shrink-0 px-0 text-left">
				<Sheet.Title>{title}</Sheet.Title>
				{#if description}
					<Sheet.Description>{description}</Sheet.Description>
				{/if}
			</Sheet.Header>
			{@render children()}
		</Sheet.Content>
	</Sheet.Root>
{/if}
