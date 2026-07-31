<script lang="ts">
	// The Showcase widget's OWN config UI (it lives with the widget, not the app):
	// pick one or many media, order them, choose how they advance, the transition,
	// speed, and fit — then Save writes it all to the widget's config. The picking
	// machinery (strip + grid + upload) is the shared media-library-picker; this
	// surface adds the slideshow options around it.
	//
	// PLATFORM (CLAUDE.md / DESIGN.md). This is an input surface, so it is a
	// `ResponsiveModal` and not a bare `Dialog`: a centered dialog over 640px, a
	// drag-to-dismiss bottom sheet under it (padded clear of the system nav bar),
	// and the iOS liquid-glass sheet where the shell registers the bridge. That
	// was always the rule, but it became urgent when the Showcase made the whole
	// configured tile open this surface: it went from "the edit-mode gear's
	// destination" to the widget's primary interaction, which on a phone means the
	// most-hit modal on the board. The shell is already height-capped and
	// scrollable, so nothing here re-adds a header or a `max-h`.
	//
	// TWO THINGS THE PHONE WIDTH CHANGED, both invisible at `sm:max-w-lg`:
	//
	//  - ORDER. The picker comes FIRST now. In a centered dialog every block is on
	//    screen at once so the order was cosmetic; in a bottom sheet the top is
	//    what you see, and what you came to do is change the picture. It also
	//    stops the picker jumping under your finger: selecting a second item
	//    reveals the slideshow options, and options ABOVE the grid push the grid
	//    down mid-tap.
	//  - WIDTH. The option rows were a fixed two-column grid of flex rows. Inside
	//    a 320px sheet that is a 142px column holding four speed chips, and a chip
	//    is a flex item with `min-width: auto`, so "12s" in OpenDyslexic did not
	//    shrink — it overran a container that hides its overflow. The rows are
	//    grids now, one column of chips wide enough to hold their label on the
	//    narrowest board, widening at `sm` (which is exactly where the shared
	//    modal switches back to the dialog).
	//
	// The description shrank for the same reason. It used to enumerate the
	// accepted formats, which is four lines of a 320px sheet in OpenDyslexic
	// before the picker is even on screen; the `accept` list already enforces the
	// formats, so what is left is the pair of facts a file picker cannot tell you
	// — the size ceiling, and that nothing is transcoded.
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import {
		MEDIA_TRANSITIONS,
		type MediaTransition,
		type MediaOrder,
		type MediaWidgetConfig,
		type WidgetLibrary
	} from '../../types.js';
	import MediaLibraryPicker from '../../media-library-picker.svelte';

	let {
		open = $bindable(false),
		library,
		initial = {},
		onsave
	}: {
		open?: boolean;
		/** App-injected asset operations; absent in local-only modes. */
		library?: WidgetLibrary;
		/** The widget's current config, so re-opening pre-fills the selection. */
		initial?: Record<string, unknown>;
		onsave: (cfg: MediaWidgetConfig) => void;
	} = $props();

	const SPEEDS = [
		{ ms: 3000, label: '3s' },
		{ ms: 5000, label: '5s' },
		{ ms: 8000, label: '8s' },
		{ ms: 12000, label: '12s' }
	];
	const ORDERS: { v: MediaOrder; l: string }[] = [
		{ v: 'sequential', l: 'In order' },
		{ v: 'random', l: 'Shuffle' }
	];
	const FITS: { v: 'cover' | 'contain'; l: string }[] = [
		{ v: 'cover', l: 'Fill' },
		{ v: 'contain', l: 'Fit' }
	];
	const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

	// Every option row is the same segmented control, so it is one class and not
	// four copies of it. `min-h-9` is `TAP_MIN_PX`: these are finger-sized chips
	// on the sheet, and a 26px one was only ever comfortable with a mouse.
	const seg = (on: boolean) =>
		cn(
			'flex min-h-9 items-center justify-center rounded-md border px-2 text-xs transition-colors',
			on ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'
		);

	let selectedIds = $state<string[]>([]);
	let order = $state<MediaOrder>('sequential');
	let transition = $state<MediaTransition>('fade');
	let intervalMs = $state(5000);
	let fit = $state<'cover' | 'contain'>('cover');

	// Seed the controls from the widget's current config each time it opens.
	let wasOpen = false;
	$effect(() => {
		if (open && !wasOpen) seed();
		wasOpen = open;
	});

	function seed() {
		const list = Array.isArray(initial.libraryItemIds)
			? initial.libraryItemIds.filter((x): x is string => typeof x === 'string')
			: typeof initial.libraryItemId === 'string'
				? [initial.libraryItemId]
				: [];
		selectedIds = [...list];
		order = initial.order === 'random' ? 'random' : 'sequential';
		transition =
			typeof initial.transition === 'string' &&
			MEDIA_TRANSITIONS.includes(initial.transition as MediaTransition)
				? (initial.transition as MediaTransition)
				: 'fade';
		intervalMs =
			typeof initial.intervalMs === 'number' && initial.intervalMs > 0 ? initial.intervalMs : 5000;
		fit = initial.fit === 'contain' ? 'contain' : 'cover';
	}

	function save() {
		if (!selectedIds.length) return;
		onsave({
			libraryItemIds: selectedIds,
			libraryItemId: undefined, // clear the legacy single-item key
			order,
			transition,
			intervalMs,
			fit
		});
		open = false;
	}
</script>

<ResponsiveModal
	bind:open
	title="Showcase"
	description="Pick one photo or video, or several for a slideshow. Up to 25 MB each, at full quality: animation and transparency included."
>
	<div class="space-y-4">
		<!-- The picker leads: it is what you opened this for. -->
		<div class="space-y-3">
			<MediaLibraryPicker {library} bind:selectedIds reorderable={order === 'sequential'} />
		</div>

		<!-- Fit (matters for any selection) -->
		{#if selectedIds.length}
			<div>
				<p class="mb-1 text-xs font-medium text-muted-foreground">Fit</p>
				<div class="grid grid-cols-2 gap-1" role="group" aria-label="Fit">
					{#each FITS as f (f.v)}
						<button
							type="button"
							onclick={() => (fit = f.v)}
							aria-pressed={fit === f.v}
							class={seg(fit === f.v)}>{f.l}</button
						>
					{/each}
				</div>
			</div>
		{/if}

		<!-- Slideshow options (matter once there's more than one) -->
		{#if selectedIds.length > 1}
			<div class="grid gap-3 sm:grid-cols-2">
				<div>
					<p class="mb-1 text-xs font-medium text-muted-foreground">Order</p>
					<div class="grid grid-cols-2 gap-1" role="group" aria-label="Order">
						{#each ORDERS as o (o.v)}
							<button
								type="button"
								onclick={() => (order = o.v)}
								aria-pressed={order === o.v}
								class={seg(order === o.v)}>{o.l}</button
							>
						{/each}
					</div>
				</div>
				<div>
					<p class="mb-1 text-xs font-medium text-muted-foreground">Speed</p>
					<div class="grid grid-cols-4 gap-1" role="group" aria-label="Speed">
						{#each SPEEDS as s (s.ms)}
							<button
								type="button"
								onclick={() => (intervalMs = s.ms)}
								aria-pressed={intervalMs === s.ms}
								class={seg(intervalMs === s.ms)}>{s.label}</button
							>
						{/each}
					</div>
				</div>
				<div class="sm:col-span-2">
					<p class="mb-1 text-xs font-medium text-muted-foreground">Transition</p>
					<!-- Five labels, and "Slide" in OpenDyslexic is wider than a fifth of a
					     320px sheet: three across on a phone, all five once there is room. -->
					<div class="grid grid-cols-3 gap-1 sm:grid-cols-5" role="group" aria-label="Transition">
						{#each MEDIA_TRANSITIONS as t (t)}
							<button
								type="button"
								onclick={() => (transition = t)}
								aria-pressed={transition === t}
								class={seg(transition === t)}>{cap(t)}</button
							>
						{/each}
					</div>
				</div>
			</div>
		{/if}

		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Button onclick={save} disabled={!selectedIds.length || !library}>
				Save{selectedIds.length > 1 ? ` (${selectedIds.length})` : ''}
			</Button>
		</div>
	</div>
</ResponsiveModal>
