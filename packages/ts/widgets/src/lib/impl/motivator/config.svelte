<script lang="ts">
	// The Motivator widget's OWN config UI (lives with the widget, opened from the
	// board's edit-mode gear). One choice: whether the tile leans purely on Pendi's
	// own voice + your day's personal guidance, or also pulls generic quotes from a
	// free public API as a tap-through extra. Either way the day's personal intro is
	// always the line you see first.
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import type { MotivatorWidgetConfig } from '../../types.js';

	let {
		open = $bindable(false),
		initial = {},
		onsave
	}: {
		open?: boolean;
		/** The widget's current config, so re-opening pre-fills the choice. */
		initial?: Record<string, unknown>;
		onsave: (cfg: MotivatorWidgetConfig) => void;
	} = $props();

	let webQuotes = $state(false);

	// Seed from the current config each time the modal opens.
	let wasOpen = false;
	$effect(() => {
		if (open && !wasOpen) webQuotes = initial.webQuotes === true;
		wasOpen = open;
	});

	const OPTIONS = [
		{
			v: false,
			title: "Pendi's voice only",
			body: "Your day's personal guidance and Pendi's own warm lines. No generic web quotes."
		},
		{
			v: true,
			title: 'Add quotes from the web',
			body: 'Also mix in quotes from a free public collection. Your personal guidance still shows first; tap for the rest.'
		}
	];

	function save() {
		onsave({ webQuotes });
		open = false;
	}
</script>

<ResponsiveModal bind:open title="Motivator" description="Choose what this tile draws from.">
	<div class="space-y-2">
		{#each OPTIONS as o (String(o.v))}
			<button
				type="button"
				onclick={() => (webQuotes = o.v)}
				class={cn(
					'w-full rounded-xl border p-3 text-left transition-colors',
					webQuotes === o.v ? 'border-primary bg-primary/10' : 'hover:bg-muted/50'
				)}
				aria-pressed={webQuotes === o.v}
			>
				<span
					class={cn(
						'block text-sm font-medium',
						webQuotes === o.v ? 'text-primary' : 'text-foreground'
					)}>{o.title}</span
				>
				<span class="mt-0.5 block text-xs text-muted-foreground">{o.body}</span>
			</button>
		{/each}
	</div>

	<div class="mt-4 flex justify-end gap-2">
		<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
		<Button onclick={save}>Save</Button>
	</div>
</ResponsiveModal>
