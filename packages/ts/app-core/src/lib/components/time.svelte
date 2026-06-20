<script lang="ts">
	// The one way to render a wall-clock time in the app. Reads the user's 12h/24h
	// preference reactively (via formatClock → prefs.current.clock), so flipping
	// the clock format in settings updates EVERY rendered time at once — no need
	// for each call site to thread the preference through. @pendi/ui components
	// can't import prefs, so they still take an `hour12` prop; everything in
	// app-core should render times through this component instead.
	import { formatClock, isHour12 } from '$lib/time-format.js';

	let {
		value,
		hour12,
		class: className
	}: {
		/** minutes-since-midnight (number) | "HH:MM[:ss]" clock string | a Date. */
		value: number | string | Date;
		/** Force a format, ignoring the user preference (rare). */
		hour12?: boolean;
		class?: string;
	} = $props();

	const text = $derived(formatClock(value, hour12 ?? isHour12()));
</script>

<time class={className}>{text}</time>
