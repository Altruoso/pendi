<script lang="ts">
	// "Which of your trackers counts here." The consent control of the whole
	// comparison feature: nothing of yours is ever shared until you point at one
	// series and say this one. A radiogroup rather than a Select because the
	// choice carries weight and deserves to be seen whole — and because each row
	// shows what the tracker actually is, which a collapsed trigger cannot.
	//
	// It carries the sentence that says WHAT picking one shares, and it carries it
	// here rather than in each caller's copy because this list is the one door:
	// creating a comparison, accepting an offer with a tracker, putting one in
	// after watching, and swapping later all go through it. A consent line that
	// lives in four `description` strings is a consent line that will one day be
	// true in three of them.
	//
	// What it has to say grew. Binding once sent daily numbers alone; it now also
	// sends the tracker's UNIT and its TARGET, resolved into this member's
	// completion criterion and delivered to everyone who can see the comparison —
	// so a row there reads "8 of 12 cups" rather than a bare 8. That widening is
	// deliberate (a number already being shared is worse without its unit than
	// with it), and it happens automatically on binding, with no second step to
	// agree to — which is exactly why the form has to say it before the tap
	// instead of leaving it to be discovered in somebody else's chart. The
	// tracker's NAME never leaves the account, and that clause is load-bearing:
	// what crosses is what the numbers MEAN, never which private record made them.
	import { resolve } from '$app/paths';
	import { Button } from '@pendi/ui/button';
	import { Check } from '@lucide/svelte';
	import type { Tracker } from '@pendi/types';
	import { trackerState } from '$lib/tracker-state.svelte.js';

	let {
		value = $bindable(undefined),
		labelledBy
	}: {
		/** The chosen tracker id. */
		value?: string;
		/** Id of the element naming this group. */
		labelledBy?: string;
	} = $props();

	const trackers = $derived(trackerState.list());

	function sourceLabel(t: Tracker): string {
		const unit = t.unit ? ` · ${t.unit}` : '';
		if (t.source === 'manual') return `You log it${unit}`;
		if (t.source === 'external') return `Fed externally${unit}`;
		return `From your activity${unit}`;
	}
</script>

{#if trackers === undefined}
	<div class="space-y-1.5">
		<div class="h-12 animate-pulse rounded-lg bg-muted"></div>
		<div class="h-12 animate-pulse rounded-lg bg-muted"></div>
	</div>
{:else if trackers.length}
	<div class="space-y-1.5">
		<!-- `role="group"`, not `radiogroup`. A radiogroup PROMISES arrow-key movement
	     and a single tab stop, and shadcn's Radio Group (which implements both)
	     isn't in @pendi/ui yet — hand-rolling the roles without the behaviour
	     announces "radio, 1 of 5" to a screen reader for an interaction that does
	     not exist, on the one control in this feature that has to be trustworthy.
	     A group of pressed-state buttons claims only what it delivers. -->
		<div
			class="max-h-56 space-y-1.5 overflow-y-auto scroll-fade-y [--scroll-fade:8px]"
			role="group"
			aria-labelledby={labelledBy}
		>
			{#each trackers as t (t.id)}
				{@const picked = value === t.id}
				<button
					type="button"
					aria-pressed={picked}
					onclick={() => (value = t.id)}
					class="flex w-full items-center gap-2.5 rounded-lg border p-2.5 text-left transition-colors {picked
						? 'border-primary bg-primary/5'
						: 'hover:bg-muted/60'}"
				>
					<span class="text-lg leading-none">{t.emoji ?? '📊'}</span>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-medium">{t.name}</span>
						<span class="block truncate text-xs text-muted-foreground">{sourceLabel(t)}</span>
					</span>
					{#if picked}
						<Check class="size-4 shrink-0 text-primary" />
					{/if}
				</button>
			{/each}
		</div>
		<p class="text-xs text-muted-foreground">
			People in this comparison see this tracker's daily numbers, its unit and its goal — never its
			name.
		</p>
	</div>
{:else}
	<div class="rounded-xl border border-dashed p-4 text-center">
		<p class="text-sm">You'll want a tracker of your own first.</p>
		<p class="mt-1 text-xs text-muted-foreground">
			Make one in Life › You › Trackers — then it can be the series you put in.
		</p>
		<!-- `?tab=you` is load-bearing: Life's sub-tabs default to `pendi`, so a bare
		     /life lands on the AI chat. The person reading this is mid-consent with
		     no trackers yet, and the button promising them the manual form must not
		     deliver them to the assistant instead. -->
		<Button class="mt-3" size="sm" variant="outline" href={resolve('/life?tab=you')}>
			Go to Trackers
		</Button>
	</div>
{/if}
