<script lang="ts">
	// "Continue with Apple", drawn on the design system's own surface tokens with
	// the Apple mark in currentColor, so it stays legible on every theme. Sizing,
	// radius and focus ring mirror the shadcn Button.
	import AppleMark from './apple-mark.svelte';

	let {
		label = 'Continue with Apple',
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
	class="inline-flex items-center justify-center border border-input bg-background text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60 {iconOnMobile
		? 'size-12 rounded-full sm:h-10 sm:w-full sm:gap-2.5 sm:rounded-md sm:px-4'
		: 'h-10 w-full gap-2.5 rounded-md px-4'}"
>
	<AppleMark class="shrink-0 {iconOnMobile ? 'size-6 sm:size-5' : 'size-5'}" />
	<span class={iconOnMobile ? 'hidden sm:inline' : undefined}
		>{loading ? 'Connecting…' : label}</span
	>
</button>
