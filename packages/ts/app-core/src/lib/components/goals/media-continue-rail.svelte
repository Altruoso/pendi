<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import type { TrackedMedia } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Check, Clapperboard } from '@lucide/svelte';
	import { media } from '$lib/media-store.svelte.js';
	import { computeBacklog, unitOf } from './media-backlog.js';

	// The "Continue" rail: the next episode of everything you're mid-way through,
	// one tap from watched. Sits above the collapsed You-tab sections so the
	// highest-value media action never hides inside an accordion. Renders nothing
	// at all when there's no backlog (no empty chrome).

	onMount(() => {
		// The store dedupes, so this is free when the Playlist section loaded first.
		void media.load();
	});

	const rail = $derived(
		computeBacklog(media.tracked, media.releases, media.pastReleases).slice(0, 12)
	);

	// One in-flight patch per series, so a double-tap can't mark the same
	// episode twice before the store catches up.
	const marking = new SvelteSet<string>();

	async function markNext(t: TrackedMedia, n: number) {
		if (marking.has(t.id)) return;
		marking.add(t.id);
		const prev = [...t.watchedEpisodes];
		const unit = unitOf(t.kind);
		try {
			const updated = await media.patch(t.id, { watchedEpisodes: [...prev, n] });
			// Undo restores the exact previous progress; if this mark finished the
			// series, it also un-completes it (same shape as "Reset progress").
			toast.success(`${unit} ${n} of “${t.title}” watched.`, {
				action: {
					label: 'Undo',
					onClick: () => {
						void media
							.patch(t.id, {
								watchedEpisodes: prev,
								...(updated.completedAt ? { completed: false } : {})
							})
							.catch(() => toast.error("Couldn't undo that."));
					}
				}
			});
		} catch {
			toast.error("Couldn't mark that watched.");
		} finally {
			marking.delete(t.id);
		}
	}
</script>

{#if !media.unavailable && rail.length}
	<div class="space-y-2 pb-2">
		<p class="px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground/60">
			Continue
		</p>
		<div
			class="scroll-fade-x -mx-1 flex max-w-full snap-x gap-2 overflow-x-auto px-4 pb-1 scroll-pl-4 [--scroll-fade:1rem]"
		>
			{#each rail as item (item.t.id)}
				{@const unit = unitOf(item.t.kind)}
				{@const next = item.unwatched[0]}
				{@const eps = item.t.meta?.episodes ?? 0}
				<div class="w-28 shrink-0 snap-start rounded-xl border bg-card p-1.5">
					<div class="relative">
						{#if item.t.imageUrl}
							<img
								src={item.t.imageUrl}
								alt=""
								loading="lazy"
								class="h-36 w-full rounded-md border object-cover"
							/>
						{:else}
							<div
								class="flex h-36 w-full items-center justify-center rounded-md border bg-muted text-muted-foreground"
							>
								<Clapperboard class="size-6" />
							</div>
						{/if}
						{#if eps}
							<div class="absolute inset-x-0 bottom-0 h-1 overflow-hidden rounded-b-md bg-black/35">
								<div
									class="h-full bg-primary"
									style="width:{Math.min(100, (item.t.watchedEpisodes.length / eps) * 100)}%"
								></div>
							</div>
						{/if}
					</div>
					<p class="mt-1.5 line-clamp-1 text-xs leading-tight font-medium" title={item.t.title}>
						{item.t.title}
					</p>
					<p class="mt-0.5 truncate text-[10px] text-muted-foreground">
						{unit}
						{next} next{#if eps}&nbsp;· {item.t.watchedEpisodes.length}/{eps}{/if}
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						class="mt-1.5 h-10 w-full gap-1 text-xs"
						disabled={marking.has(item.t.id)}
						aria-label="Mark {unit} {next} of {item.t.title} watched"
						onclick={() => markNext(item.t, next)}
					>
						<Check class="size-3.5" /> Watched
					</Button>
				</div>
			{/each}
		</div>
	</div>
{/if}
