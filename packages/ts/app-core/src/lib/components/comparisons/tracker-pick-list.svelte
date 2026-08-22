<script lang="ts">
	// "Which of your trackers counts here" — the consent control of the whole
	// comparison feature, and its ONE door: creating a comparison, accepting an
	// offer with a tracker, putting one in after watching, and swapping later all
	// come through here. That is why the sentence saying WHAT a pick shares lives
	// in this component rather than in four callers' `description` strings, where
	// it would one day be true in three of them.
	//
	// Binding shares the daily numbers, the tracker's UNIT and its TARGET —
	// resolved into this member's completion criterion, and delivered to everyone
	// who can see the comparison — automatically, with no second step to agree to,
	// which is why the form has to say it BEFORE the tap. The tracker's NAME never
	// leaves the account: what crosses is what the numbers MEAN, never which
	// private record made them.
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
	     and a single tab stop, and shadcn's Radio Group is not in @pendi/ui yet:
	     the roles without the behaviour announce "radio, 1 of 5" for an
	     interaction that does not exist. Pressed-state buttons claim only what
	     they deliver. -->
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
		     /life lands on the AI chat — and a button promising the manual form must
		     not deliver somebody to the assistant instead. -->
		<Button class="mt-3" size="sm" variant="outline" href={resolve('/life?tab=you')}>
			Go to Trackers
		</Button>
	</div>
{/if}
