<script lang="ts">
	// The blank explained, and a way out of it — this feature's twin of the notice
	// `media-positions.svelte` draws under a failed position read.
	//
	// `series()` returns `undefined` both while a read is in flight and after one
	// failed, so without `comparisons.seriesSettled` to separate them a window whose
	// read failed holds the loading skeleton for the rest of the session. This is
	// what the settled-and-empty case says, on all three surfaces that read a window
	// (the card, the chart, and the Today rows, which read a window of their OWN).
	//
	// Calm, not an alarm, and the retry asks for every window this comparison has
	// open rather than the one request the person cannot see — so two notices on one
	// page are cleared by either button.
	import { Button } from '@pendi/ui/button';
	import { comparisons } from '$lib/comparisons.svelte.js';

	let {
		comparisonId,
		what
	}: {
		comparisonId: string;
		/**
		 * What could not be loaded, as the noun phrase after "Couldn't load" — "the
		 * last 30 days" for a chart, "how everyone is doing today" for the Today rows.
		 * Named per surface rather than derived from the window: the chart can be
		 * showing ninety days while the Today rows read a fixed fortnight, so one
		 * sentence has to lie about one of them.
		 */
		what: string;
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
	<p class="text-xs text-muted-foreground">Couldn't load {what}.</p>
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
