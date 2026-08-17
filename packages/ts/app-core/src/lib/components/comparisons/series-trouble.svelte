<script lang="ts">
	// The blank explained, and a way out of it — this feature's twin of the
	// notice `media-positions.svelte` draws under a position read that failed.
	// Not the same sentence, because the two surfaces are missing different
	// things; the same voice, the same shape, and the same single control.
	//
	// It exists because a surface with nothing to draw has three different
	// reasons and only ever showed one face. `series()` returns `undefined` while
	// a read is in flight AND after one failed, and every consumer reads that one
	// value, so a window whose read had failed held the loading skeleton for the
	// rest of the session — the one outcome that tells a person nothing at all.
	// `comparisons.seriesSettled` is what separates the two, and this is what the
	// second one says.
	//
	// A component rather than three inline copies, because all three surfaces
	// that read a window need it: the compact card, the full view's chart, and
	// the Today rows, which read a window of their OWN and so fail on their own.
	// Those surfaces already share `ComparisonToday` and the bind modal for
	// exactly this reason.
	//
	// Calm, not an alarm. Nothing here is broken for anybody else in the
	// comparison, nothing is said about the other members or about the metric,
	// and the retry asks for every window this comparison has open rather than
	// for the one request the person cannot see — so two notices on one page,
	// which is what two independent failed reads honestly are, are cleared by
	// either button.
	import { Button } from '@pendi/ui/button';
	import { comparisons } from '$lib/comparisons.svelte.js';

	let {
		comparisonId,
		what
	}: {
		comparisonId: string;
		/**
		 * What could not be loaded, as the noun phrase after "Couldn't load" —
		 * "the last 30 days" for a chart, "how everyone is doing today" for the
		 * Today rows.
		 *
		 * Named per surface rather than derived from the window, because the two
		 * windows are genuinely different reads and a single sentence had to lie
		 * about one of them: the page's chart can be showing ninety days while the
		 * Today rows read a fixed fortnight, and "Couldn't load the last 90 days"
		 * under a blank Today column is a claim about the wrong request.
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
