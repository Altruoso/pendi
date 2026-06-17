<script lang="ts">
	// "Continue with Google" for the admin sign-in. Self-contained (the admin app
	// doesn't depend on @pendi/app-core where the main app's version lives): the
	// undistorted multi-colour Google "G" mark on the design system's neutral
	// surface tokens, so it stays legible in light/dark and sits beside the form.
	let {
		label = 'Continue with Google',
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
	<!-- Official Google "G" (about.google/brand-resource-center). Kept undistorted. -->
	<svg class="size-5 shrink-0" viewBox="0 0 48 48" role="img" aria-hidden="true">
		<path
			fill="#4285F4"
			d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17z"
		/>
		<path
			fill="#34A853"
			d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z"
		/>
		<path
			fill="#FBBC05"
			d="M11.69 28.18C11.25 26.86 11 25.45 11 24s.25-2.86.69-4.18v-5.7H4.34C2.85 17.09 2 20.45 2 24s.85 6.91 2.34 9.88l7.35-5.7z"
		/>
		<path
			fill="#EA4335"
			d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.35 5.7c1.73-5.2 6.58-9.07 12.31-9.07z"
		/>
	</svg>
	{loading ? 'Connecting…' : label}
</button>
