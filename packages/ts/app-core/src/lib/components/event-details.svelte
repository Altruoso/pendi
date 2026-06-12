<script lang="ts">
	// Read-first event view: tapping a block opens THIS (full title, times,
	// the whole recommendation — nothing clipped like on the timeline), and
	// editing is an explicit second step.
	import { toast } from 'svelte-sonner';
	import type { PlanBlock, Pursuit } from '@pendi/types';
	import { minPerUnitOf } from '@pendi/engine';
	import { Clock, Flag, Pencil, Trash2, Sparkles, CircleCheck, CircleX } from '@lucide/svelte';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api.js';

	let {
		open = $bindable(false),
		block,
		onEdit,
		onRemove,
		onOutcome
	}: {
		open?: boolean;
		block: PlanBlock | null;
		onEdit?: (block: PlanBlock) => void;
		onRemove?: (block: PlanBlock) => void;
		/** Mark reality by hand — done / didn't happen / null to UNMARK (a
		 *  mistaken tap, or it hasn't happened yet after all). AI can do this
		 *  too, but never ONLY the AI (PRODUCT.md principle 7). */
		onOutcome?: (block: PlanBlock, outcome: 'success' | 'fail' | null) => void;
	} = $props();

	const hm = (iso: string) => iso.slice(11, 16);
	// Detected workouts are device facts — viewable, never editable.
	const isFact = $derived(block?.uid.startsWith('workout-') ?? false);

	// ── Pursuit sessions: an explicit one-tap log (Harkin 2016) ───────────────
	// A `pursuit-<id>` / `pursuit-push-<id>` block can credit its minutes to
	// the pursuit right from here — recording beats acknowledging.
	const pursuitId = $derived.by(() => {
		const uid = block?.uid ?? '';
		if (uid.startsWith('pursuit-push-'))
			return uid.slice('pursuit-push-'.length).replace(/-\d+$/, '');
		if (uid.startsWith('pursuit-')) return uid.slice('pursuit-'.length);
		return null;
	});
	let pursuit = $state<Pursuit | null>(null);
	let logBusy = $state(false);
	let logged = $state(false);
	$effect(() => {
		const id = open ? pursuitId : null;
		pursuit = null;
		logged = false;
		if (!id) return;
		void api
			.getPursuits()
			.then((list) => {
				if (pursuitId === id)
					pursuit = list.find((p) => p.id === id && p.status === 'active') ?? null;
			})
			.catch(() => {});
	});
	const sessionDelta = $derived.by(() => {
		if (!pursuit) return null;
		const per = minPerUnitOf(pursuit);
		if (per == null) return null;
		const units = durationMin / per;
		return Math.round(units * 2) / 2 || null; // half-unit grain, never 0
	});
	async function logSession() {
		if (!pursuit || sessionDelta == null || logBusy) return;
		logBusy = true;
		try {
			const updated = await api.logPursuitProgress(pursuit.id, {
				delta: sessionDelta,
				note: 'from a scheduled session'
			});
			logged = true;
			toast.success(
				updated.status === 'done'
					? `"${updated.title}" — finished. Savor it.`
					: `Logged toward "${updated.title}".`
			);
		} catch {
			toast.error("Couldn't log that.");
		} finally {
			logBusy = false;
		}
	}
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

			{#if pursuit && sessionDelta != null && !logged}
				<button
					type="button"
					class="group flex w-full items-center gap-2.5 rounded-xl border border-dashed p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
					disabled={logBusy}
					onclick={logSession}
				>
					<Flag class="size-4 shrink-0 text-primary" />
					<span class="min-w-0 flex-1 text-sm">
						Log this session toward <span class="font-medium">{pursuit.title}</span>
						<span class="text-muted-foreground"> (+{sessionDelta} {pursuit.progress.unit})</span>
					</span>
				</button>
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
					<div class="flex items-center gap-2">
						{#if onOutcome && !isFact}
							<!-- Reality, one tap away — and one tap back: tapping the
							     active state again unmarks it (mistaken clicks happen). -->
							<Button
								type="button"
								size="sm"
								variant={block.outcome === 'success' ? 'default' : 'outline'}
								title={block.outcome === 'success' ? 'Tap again to unmark' : undefined}
								onclick={() => {
									open = false;
									onOutcome?.(block!, block!.outcome === 'success' ? null : 'success');
								}}
							>
								<CircleCheck class="size-4" /> Done
							</Button>
							<Button
								type="button"
								size="sm"
								variant={block.outcome === 'fail' ? 'default' : 'outline'}
								title={block.outcome === 'fail' ? 'Tap again to unmark' : undefined}
								onclick={() => {
									open = false;
									onOutcome?.(block!, block!.outcome === 'fail' ? null : 'fail');
								}}
							>
								<CircleX class="size-4" /> Didn't happen
							</Button>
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
				</div>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
