<script lang="ts">
	// Pendulum kit — rest. A crescent moon.
	//
	// The crescent is one path (outer arc the long way round, inner arc bowing back
	// through it) so the offset double-outline copy is a straight translate of the
	// same shape, exactly as the mark's bob is two offset ellipses.
	//
	// Deliberately unaccompanied: sparkles are a named anti-reference in
	// docs/brand/Pendi_Logo_Design_Brief.md (the "AI-made" tell), so the moon fills
	// the box on its own rather than borrowing an AI-app trope for company.

	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();

	const CRESCENT = 'M64,22A31,31 0 1 0 64,78A35,35 0 0 1 64,22Z';
</script>

<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	fill="none"
	role="img"
	aria-hidden="true"
>
	<g
		transform="translate(6, 0)"
		style="stroke-linecap:round;stroke-linejoin:round;stroke-miterlimit:1.5;"
	>
		<!-- Crescent: offset double-outline mass -->
		<path
			d={CRESCENT}
			transform="translate(-4, 3.5)"
			style="fill:#f7aa10;stroke:#3c372f;stroke-width:3px;"
		/>
		<path d={CRESCENT} style="fill:#f5cb25;stroke:#3c372f;stroke-width:3px;" />
	</g>
</svg>
