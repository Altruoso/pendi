<script lang="ts">
	// The Showcase widget's OWN config UI (it lives with the widget, not the app):
	// pick one or many media, order them, choose how they advance, the transition,
	// speed, and fit — then Save writes it all to the widget's config. The picking
	// machinery (strip + grid + upload) is the shared media-library-picker; this
	// dialog adds the slideshow options around it.
	import * as Dialog from '@pendi/ui/dialog';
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
	const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

	let selectedIds = $state<string[]>([]);
	let order = $state<MediaOrder>('sequential');
	let transition = $state<MediaTransition>('fade');
	let intervalMs = $state(5000);
	let fit = $state<'cover' | 'contain'>('cover');

	// Seed the controls from the widget's current config each time the dialog opens.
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

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[88vh] overflow-y-auto sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title>Showcase</Dialog.Title>
			<Dialog.Description>
				Pick one photo or video, or several for a slideshow. Up to 25&nbsp;MB each; GIFs, animated
				WebP, transparent PNGs and video all keep their full quality.
			</Dialog.Description>
		</Dialog.Header>

		<!-- Slideshow options (matter once there's more than one) -->
		{#if selectedIds.length > 1}
			<div class="grid grid-cols-2 gap-3">
				<div>
					<p class="mb-1 text-xs font-medium text-muted-foreground">Order</p>
					<div class="flex gap-1">
						{#each [{ v: 'sequential', l: 'In order' }, { v: 'random', l: 'Shuffle' }] as o (o.v)}
							<button
								type="button"
								onclick={() => (order = o.v as MediaOrder)}
								class={cn(
									'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
									order === o.v
										? 'border-primary bg-primary/10 text-primary'
										: 'text-muted-foreground hover:bg-muted'
								)}>{o.l}</button
							>
						{/each}
					</div>
				</div>
				<div>
					<p class="mb-1 text-xs font-medium text-muted-foreground">Speed</p>
					<div class="flex gap-1">
						{#each SPEEDS as s (s.ms)}
							<button
								type="button"
								onclick={() => (intervalMs = s.ms)}
								class={cn(
									'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
									intervalMs === s.ms
										? 'border-primary bg-primary/10 text-primary'
										: 'text-muted-foreground hover:bg-muted'
								)}>{s.label}</button
							>
						{/each}
					</div>
				</div>
				<div class="col-span-2">
					<p class="mb-1 text-xs font-medium text-muted-foreground">Transition</p>
					<div class="flex gap-1">
						{#each MEDIA_TRANSITIONS as t (t)}
							<button
								type="button"
								onclick={() => (transition = t)}
								class={cn(
									'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
									transition === t
										? 'border-primary bg-primary/10 text-primary'
										: 'text-muted-foreground hover:bg-muted'
								)}>{cap(t)}</button
							>
						{/each}
					</div>
				</div>
			</div>
		{/if}

		<!-- Fit (matters for any selection) -->
		{#if selectedIds.length}
			<div>
				<p class="mb-1 text-xs font-medium text-muted-foreground">Fit</p>
				<div class="flex gap-1">
					{#each [{ v: 'cover', l: 'Fill' }, { v: 'contain', l: 'Fit' }] as f (f.v)}
						<button
							type="button"
							onclick={() => (fit = f.v as 'cover' | 'contain')}
							class={cn(
								'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
								fit === f.v
									? 'border-primary bg-primary/10 text-primary'
									: 'text-muted-foreground hover:bg-muted'
							)}>{f.l}</button
						>
					{/each}
				</div>
			</div>
		{/if}

		<MediaLibraryPicker {library} bind:selectedIds reorderable={order === 'sequential'} />

		<Dialog.Footer class="gap-2">
			<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Button onclick={save} disabled={!selectedIds.length || !library}>
				Save{selectedIds.length > 1 ? ` (${selectedIds.length})` : ''}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
