<script lang="ts">
	// Read-first event view: tapping a block opens THIS (full title, times,
	// the whole recommendation — nothing clipped like on the timeline), and
	// editing is an explicit second step.
	import type { PlanBlock } from '@pendi/types';
	import { Clock, Pencil, Trash2, Sparkles, CircleCheck, CircleX } from '@lucide/svelte';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';

	let {
		open = $bindable(false),
		block,
		onEdit,
		onRemove
	}: {
		open?: boolean;
		block: PlanBlock | null;
		onEdit?: (block: PlanBlock) => void;
		onRemove?: (block: PlanBlock) => void;
	} = $props();

	const hm = (iso: string) => iso.slice(11, 16);
	// Detected workouts are device facts — viewable, never editable.
	const isFact = $derived(block?.uid.startsWith('workout-') ?? false);
	const durationMin = $derived.by(() => {
		if (!block) return 0;
		const toMin = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
		const d = toMin(block.end) - toMin(block.start);
		return d > 0 ? d : d + 1440;
	});
	const durationLabel = $derived(
		durationMin >= 60
			? `${Math.floor(durationMin / 60)}h${durationMin % 60 ? ` ${durationMin % 60}m` : ''}`
			: `${durationMin}m`
	);
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		{#if block}
			<Dialog.Header>
				<div class="flex items-center gap-2">
					<span
						class="size-2.5 shrink-0 rounded-full"
						style="background: var(--kind-{block.kind})"
						aria-hidden="true"
					></span>
					<Dialog.Title class="min-w-0 text-left">{block.title}</Dialog.Title>
				</div>
				<Dialog.Description class="flex flex-wrap items-center gap-x-3 gap-y-1 text-left">
					<span class="flex items-center gap-1">
						<Clock class="size-3.5" />
						{hm(block.start)}–{hm(block.end)} · {durationLabel}
					</span>
					<span class="capitalize">{block.kind}</span>
					<span class="capitalize">{block.energy} energy</span>
					{#if block.outcome === 'success'}
						<span class="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
							<CircleCheck class="size-3.5" /> done
						</span>
					{:else if block.outcome === 'fail'}
						<span class="text-muted-foreground flex items-center gap-1">
							<CircleX class="size-3.5" /> skipped
						</span>
					{/if}
				</Dialog.Description>
			</Dialog.Header>

			{#if block.recommendation}
				<p class="text-sm leading-relaxed">{block.recommendation}</p>
			{/if}
			{#if block.interest}
				<p class="text-muted-foreground flex items-center gap-1.5 text-xs">
					<Sparkles class="size-3.5" /> Featuring {block.interest}
				</p>
			{/if}
			{#if block.notes}
				<p class="text-muted-foreground text-sm leading-relaxed">{block.notes}</p>
			{/if}

			{#if isFact}
				<p class="text-muted-foreground text-xs">
					Detected from your health data — this one's a fact, not a plan.
				</p>
			{:else}
				<div class="flex items-center justify-between gap-2 pt-1">
					{#if onRemove}
						<Button
							type="button"
							variant="ghost"
							size="sm"
							class="text-destructive"
							onclick={() => {
								open = false;
								onRemove?.(block!);
							}}
						>
							<Trash2 class="size-4" /> Remove
						</Button>
					{:else}
						<span></span>
					{/if}
					{#if onEdit}
						<Button
							type="button"
							size="sm"
							onclick={() => {
								open = false;
								onEdit?.(block!);
							}}
						>
							<Pencil class="size-4" /> Edit
						</Button>
					{/if}
				</div>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
