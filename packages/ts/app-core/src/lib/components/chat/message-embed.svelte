<script lang="ts">
	// One link-preview card, shared by every chat surface (DM + circle bubbles AND
	// the Pendi AI chat) so an embed renders IDENTICALLY everywhere. Renders a real
	// video/audio player when `embed.embedUrl` is set (an iframe whose src is an
	// allowlist-computed URL — never raw user/model text), else an OG thumbnail +
	// title/description card. Purely presentational.
	import type { MessageEmbed } from '@pendi/types';
	import { X } from '@lucide/svelte';

	let {
		embed,
		isOwn = false,
		onclear
	}: {
		embed: MessageEmbed;
		/** Show the "remove preview" affordance (only the author, DM/circle side). */
		isOwn?: boolean;
		onclear?: () => void;
	} = $props();
</script>

<!-- The embed's href is an absolute external URL (target=_blank), not an app
     route, so resolve() doesn't apply — same false positive as message-bubble. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->

<div
	class="relative w-full overflow-hidden rounded-lg border border-l-2 border-l-primary bg-background/50"
>
	{#if isOwn && onclear}
		<button
			type="button"
			onclick={onclear}
			aria-label="Remove link preview"
			class="absolute top-1.5 right-1.5 z-10 rounded-full bg-background/80 p-1 text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-muted hover:text-destructive"
		>
			<X class="size-3.5" />
		</button>
	{/if}
	<!-- Media on top (card convention): no awkward empty band between the header
	     text and the thumbnail. -->
	{#if embed.embedUrl}
		<div class="aspect-video w-full bg-muted">
			<iframe
				src={embed.embedUrl}
				title={embed.title ?? 'Embedded media'}
				loading="lazy"
				class="size-full"
				frameborder="0"
				referrerpolicy="strict-origin-when-cross-origin"
				allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
				allowfullscreen
			></iframe>
		</div>
	{:else if embed.thumbnailUrl}
		<img
			src={embed.thumbnailUrl}
			alt=""
			loading="lazy"
			referrerpolicy="no-referrer"
			class="aspect-video w-full object-cover"
		/>
	{/if}
	<!-- Only render the text block when there's actual OG/oEmbed data, so a
	     metadata-less embed doesn't leave an empty band. -->
	{#if embed.siteName || embed.title || embed.description}
		<div class="px-2.5 py-2">
			{#if embed.title}
				<!-- eslint-disable svelte/no-navigation-without-resolve -- external embed URL, opens in a new tab -->
				<a
					href={embed.url}
					target="_blank"
					rel="noopener"
					class="line-clamp-2 text-sm font-semibold leading-snug text-foreground hover:text-primary hover:underline"
				>
					{embed.title}
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{/if}
			{#if embed.description && !embed.embedUrl}
				<p class="mt-1 line-clamp-2 text-xs leading-snug text-muted-foreground">
					{embed.description}
				</p>
			{/if}
			{#if embed.siteName}<p class="mt-1 text-[11px] text-muted-foreground">
					{embed.siteName}
				</p>{/if}
		</div>
	{/if}
</div>
