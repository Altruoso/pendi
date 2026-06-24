<script lang="ts">
	// Widget adapter: the daily-balance donut. WellbeingDonut is the doorway that
	// morphs into the detail (View Transition `wellbeing-donut`); `onOpen` is wired
	// by the board to the page's openDonut. Taps are suppressed in edit mode.
	import type { WidgetProps } from '../types.js';
	import WellbeingDonut from '../../components/wellbeing-donut.svelte';

	let { ctx, editing, onOpen }: WidgetProps = $props();
</script>

{#if ctx.plan && ctx.profile}
	<div class="h-full" class:pointer-events-none={editing}>
		<WellbeingDonut
			plan={ctx.plan}
			profile={ctx.profile}
			date={ctx.date}
			centerTitle="Today"
			onOpen={onOpen ?? (() => {})}
		/>
	</div>
{/if}
