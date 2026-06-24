<script lang="ts">
	// Widget adapter: the "Your day" doorway — a live preview (what's happening
	// now / up next) that morphs into the full timeline (View Transition
	// `day-canvas`, owned by the page). `onOpen` is wired by the board to openDay.
	import type { WidgetProps } from '../types.js';
	import { CalendarClock, ChevronRight } from '@lucide/svelte';
	import { formatClock } from '$lib/time-format.js';

	let { ctx, editing, onOpen }: WidgetProps = $props();

	const clockOf = (iso: string) => formatClock(iso.slice(11, 16));
	const blockMin = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));

	let tickN = $state(0);
	$effect(() => {
		const t = setInterval(() => (tickN += 1), 60_000);
		return () => clearInterval(t);
	});
	const nowMin = $derived.by(() => {
		void tickN;
		const d = new Date();
		return d.getHours() * 60 + d.getMinutes();
	});
	const blocks = $derived(ctx.plan?.blocks ?? []);
	const currentBlock = $derived.by(() => {
		void tickN;
		if (!ctx.isToday || !blocks.length) return null;
		return (
			blocks.find((b) => {
				const s = blockMin(b.start);
				const e = blockMin(b.end);
				return e > s ? s <= nowMin && nowMin < e : nowMin >= s || nowMin < e;
			}) ?? null
		);
	});
	const upNextBlock = $derived.by(() => {
		void tickN;
		if (!ctx.isToday || !blocks.length) return null;
		return (
			blocks
				.filter((b) => blockMin(b.start) > nowMin)
				.sort((a, b) => blockMin(a.start) - blockMin(b.start))[0] ?? null
		);
	});
</script>

<button
	type="button"
	class="flex h-full w-full flex-col gap-2 rounded-xl border p-3 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
	style="view-transition-name: day-canvas"
	disabled={editing}
	onclick={onOpen}
>
	<span class="flex items-center gap-2.5">
		<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
			<CalendarClock class="size-4 text-primary" />
		</span>
		<span class="min-w-0 flex-1">
			<span class="block font-display text-base font-semibold tracking-tight">Your day</span>
			<span class="block truncate text-xs text-muted-foreground">
				{blocks.length} on your timeline
			</span>
		</span>
		<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
	</span>

	{#if currentBlock}
		<span
			class="block rounded-lg border-l-2 bg-muted/40 py-2 pr-3 pl-3"
			style="border-color: var(--kind-{currentBlock.kind})"
		>
			<span
				class="flex items-center gap-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
			>
				<span class="size-1.5 rounded-full" style="background: var(--kind-{currentBlock.kind})"
				></span>
				Happening now
			</span>
			<span class="mt-0.5 block truncate text-sm font-medium text-foreground"
				>{currentBlock.title}</span
			>
			<span class="block text-xs text-muted-foreground"
				>{clockOf(currentBlock.start)}–{clockOf(currentBlock.end)}</span
			>
		</span>
	{:else if upNextBlock}
		<span class="block rounded-lg bg-muted/40 px-3 py-2">
			<span class="text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
				>Up next</span
			>
			<span class="mt-0.5 block truncate text-sm font-medium text-foreground"
				>{upNextBlock.title}</span
			>
			<span class="block text-xs text-muted-foreground">{clockOf(upNextBlock.start)}</span>
		</span>
	{/if}
</button>
