<script lang="ts">
	// The one way to render a wall-clock time in app-core: it reads the 12h/24h
	// preference itself, so flipping the format in settings updates every rendered
	// time at once. `@pendi/ui` components cannot import prefs and still take an
	// `hour12` prop.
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
