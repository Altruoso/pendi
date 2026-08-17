<script lang="ts">
	// The blank explained, and a way out of it — the chart's twin of the notice
	// `media-positions.svelte` draws under a position read that failed, in the
	// same words, with the same one control, and in the same voice.
	//
	// It exists because a chart with nothing to draw has three different reasons
	// and only ever showed one face. `series()` returns `undefined` while a read
	// is in flight AND after one failed, and the surfaces read that single value,
	// so a window whose read had failed held the loading skeleton for the rest of
	// the session — the one outcome that tells a person nothing at all.
	// `comparisons.seriesSettled` is what separates the two, and this is what the
	// second one says.
	//
	// A component rather than two inline copies, because BOTH surfaces that draw
	// this chart need it: the compact card, where most people meet a comparison,
	// and the full view. Those two already share `ComparisonToday` and the bind
	// modal for exactly this reason.
	//
	// Calm, not an alarm. Nothing here is broken for anybody else in the
	// comparison, nothing is said about the other members or about the metric,
	// and the retry asks for every window this comparison has open rather than
	// for the one request the person cannot see.
	import { Button } from '@pendi/ui/button';
	import { comparisons } from '$lib/comparisons.svelte.js';

	let {
		comparisonId,
		windowDays
	}: {
		comparisonId: string;
		/** The window the surface asked for, named so the sentence says which days
		 *  are missing — the same phrasing the member lines use for a window with
		 *  nothing in it ("Nothing logged these 30 days."). */
		windowDays: number;
	} = $props();

	let retrying = $state(false);

	async function retry() {
		if (retrying) return;
		retrying = true;
		try {
			await comparisons.retrySeries(comparisonId);
		} finally {
			retrying = false;
		}
	}
</script>

<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
	<p class="text-xs text-muted-foreground">Couldn't load the last {windowDays} days.</p>
	<Button
		variant="ghost"
		size="sm"
		class="h-8 px-2 text-xs font-normal"
		disabled={retrying}
		onclick={retry}
	>
		{retrying ? 'Checking…' : 'Try again'}
	</Button>
</div>
