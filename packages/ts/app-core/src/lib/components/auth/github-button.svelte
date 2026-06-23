<script lang="ts">
	// "Continue with GitHub" — rendered on the design system's own surface tokens
	// (so it stays legible in dawn/dusk/light/dark) with the official Invertocat
	// mark in currentColor. Sizing, radius, and focus ring mirror the shadcn
	// Button so it sits naturally beside Discord/Google and the email form.
	import GithubMark from './github-mark.svelte';

	let {
		label = 'Continue with GitHub',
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
	class="inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-md border border-input bg-background px-4 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60"
>
	<GithubMark class="size-5 shrink-0" />
	{loading ? 'Connecting…' : label}
</button>
