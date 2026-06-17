<script lang="ts">
	// "Continue with Discord" — branded per Discord's guidelines: Blurple
	// (#5865F2) background with the white Discord mark, undistorted. Blurple is
	// the sanctioned provider-brand exception to Pendi's warm palette. Sizing,
	// radius, and focus ring mirror the shadcn Button so it sits naturally
	// alongside the email/password form.
	import DiscordMark from './discord-mark.svelte';

	let {
		label = 'Continue with Discord',
		loading = false,
		disabled = false,
		onclick
	}: {
		label?: string;
		loading?: boolean;
		disabled?: boolean;
		onclick: () => void;
	} = $props();
</script>

<button
	type="button"
	{onclick}
	disabled={disabled || loading}
	class="inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-md bg-[#5865F2] px-4 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#4752C4] focus-visible:ring-2 focus-visible:ring-[#5865F2]/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60"
>
	<!-- Official Discord mark (discord.com/branding). Kept white + unmodified. -->
	<DiscordMark class="size-5 shrink-0" />
	{loading ? 'Connecting…' : label}
</button>
