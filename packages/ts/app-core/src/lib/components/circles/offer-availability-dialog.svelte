<script lang="ts">
	import { toast } from 'svelte-sonner';
	import type { Circle, FreeGap } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Select from '@pendi/ui/select';
	import { Button } from '@pendi/ui/button';
	import { Clock, Check } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { localDateStr } from '$lib/local-date.js';
	import Time from '$lib/components/time.svelte';

	let { open = $bindable(false), date }: { open?: boolean; date: string } = $props();

	type Row = FreeGap & { selected: boolean };
	let rows = $state<Row[]>([]);
	let circles = $state<Circle[]>([]);
	let circleId = $state('');
	let loading = $state(false);
	let saving = $state(false);

	const dateLabel = $derived(
		date === localDateStr()
			? 'today'
			: new Date(`${date}T00:00:00`).toLocaleDateString('en', {
					weekday: 'long',
					month: 'short',
					day: 'numeric'
				})
	);
	const selectedCount = $derived(rows.filter((r) => r.selected).length);

	// Load this day's free gaps + my circles whenever the dialog opens.
	$effect(() => {
		if (!open) return;
		loading = true;
		rows = [];
		Promise.all([api.getFreeGaps(date), api.getCircles().catch(() => [])])
			.then(([gaps, cs]) => {
				rows = gaps.map((g) => ({ ...g, selected: false }));
				circles = cs;
			})
			.catch(() => toast.error("Couldn't read your free time."))
			.finally(() => (loading = false));
	});

	async function offer() {
		const chosen = rows.filter((r) => r.selected);
		if (!chosen.length) return;
		saving = true;
		try {
			for (const g of chosen) {
				await api.addAvailabilityWindow({
					kind: 'once',
					days: [],
					date,
					start: g.start,
					end: g.end,
					...(circleId ? { circleId } : {})
				});
			}
			toast.success(
				`Offered ${chosen.length} slot${chosen.length === 1 ? '' : 's'}${circleId ? ' to that circle' : ''}.`
			);
			open = false;
		} catch {
			toast.error("Couldn't offer that free time.");
		} finally {
			saving = false;
		}
	}
</script>

<!-- A create surface, not a confirm: the gaps are the server's, but choosing
     which of them to open — and to whom — composes a new availability window
     per slot. So it gets the platform-aware shell (AI.md), which also caps and
     scrolls a wide-open day's gap list instead of letting it run off screen. -->
<ResponsiveModal
	bind:open
	title="Offer free time {dateLabel}"
	description="Turn open gaps in your day into availability others can plan around."
	class="sm:max-w-md"
>
	<div class="space-y-4">
		{#if loading}
			<p class="py-6 text-center text-sm text-muted-foreground">Reading your day…</p>
		{:else if rows.length === 0}
			<p class="py-6 text-center text-sm text-muted-foreground">
				No open gaps in this day — it's fully booked.
			</p>
		{:else}
			<div class="space-y-1.5">
				{#each rows as r (r.start)}
					<button
						type="button"
						class="flex w-full items-center gap-3 rounded-lg border p-2.5 text-left transition hover:bg-accent/40"
						aria-pressed={r.selected}
						onclick={() => (r.selected = !r.selected)}
					>
						<div
							class="flex size-5 items-center justify-center rounded border {r.selected
								? 'border-primary bg-primary text-primary-foreground'
								: 'border-input'}"
						>
							{#if r.selected}<Check class="size-3.5" />{/if}
						</div>
						<Clock class="size-4 text-muted-foreground" />
						<span class="flex-1 tabular-nums text-sm"
							><Time value={r.start} />–<Time value={r.end} /></span
						>
					</button>
				{/each}
			</div>

			{#if circles.length}
				<div class="flex items-center gap-2 text-xs text-muted-foreground">
					<span>Open to</span>
					<Select.Root type="single" bind:value={circleId}>
						<Select.Trigger class="flex-1">
							{@const sel = circles.find((c) => c.id === circleId)}
							{circleId
								? `Only ${sel?.emoji ? sel.emoji + ' ' : ''}${sel?.name ?? ''}`
								: 'All circles'}
						</Select.Trigger>
						<Select.Content>
							<Select.Item value="" label="All circles" />
							{#each circles as c (c.id)}
								<Select.Item value={c.id} label={`Only ${c.emoji ? `${c.emoji} ` : ''}${c.name}`} />
							{/each}
						</Select.Content>
					</Select.Root>
				</div>
			{/if}

			<div class="flex justify-end gap-2">
				<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
				<Button disabled={saving || selectedCount === 0} onclick={offer}>
					{saving
						? 'Offering…'
						: `Offer ${selectedCount || ''} slot${selectedCount === 1 ? '' : 's'}`}
				</Button>
			</div>
		{/if}
	</div>
</ResponsiveModal>
