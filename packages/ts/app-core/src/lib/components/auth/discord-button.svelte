<script lang="ts">
	// Blurple and the mark are fixed by Discord's brand guidelines, and are the
	// sanctioned provider exception to Pendi's warm palette. Everything else —
	// sizing, radius, focus ring — mirrors the shadcn Button beside it.
	import DiscordMark from './discord-mark.svelte';

	let {
		label = 'Continue with Discord',
		loading = false,
		disabled = false,
		iconOnMobile = false,
		onclick
	}: {
		label?: string;
		loading?: boolean;
		disabled?: boolean;
		/** Below `sm`, render as a round logo-only button (login pages); full label from `sm` up. */
		iconOnMobile?: boolean;
		onclick: () => void;
	} = $props();
</script>

<button
	type="button"
	{onclick}
	disabled={disabled || loading}
	aria-label={label}
	class="inline-flex items-center justify-center bg-[#5865F2] text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#4752C4] focus-visible:ring-2 focus-visible:ring-[#5865F2]/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60 {iconOnMobile
		? 'size-12 rounded-full sm:h-10 sm:w-full sm:gap-2.5 sm:rounded-md sm:px-4'
		: 'h-10 w-full gap-2.5 rounded-md px-4'}"
>
	<!-- discord.com/branding: kept white and unmodified. -->
	<DiscordMark class="shrink-0 {iconOnMobile ? 'size-6 sm:size-5' : 'size-5'}" />
	<span class={iconOnMobile ? 'hidden sm:inline' : undefined}
		>{loading ? 'Connecting…' : label}</span
	>
</button>
