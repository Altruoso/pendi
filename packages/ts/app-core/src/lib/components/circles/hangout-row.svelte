<script lang="ts">
	import type { Hangout, Weekday } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { CalendarHeart, Repeat, Check, Trash2 } from '@lucide/svelte';
	import { localDateStr } from '$lib/local-date.js';
	import Time from '$lib/components/time.svelte';

	let {
		hangout,
		currentUserId,
		isOwner = false,
		archived = false,
		onRespond,
		onDelete
	}: {
		hangout: Hangout;
		currentUserId: string;
		/** Whether the viewer owns the circle (owners can delete any hangout). */
		isOwner?: boolean;
		/** A past one-time hangout — RSVP is moot, so only deletion is offered. */
		archived?: boolean;
		onRespond: (status: 'going' | 'declined') => void;
		onDelete: () => void;
	} = $props();

	const WD_LABEL: Record<Weekday, string> = {
		MO: 'Mon',
		TU: 'Tue',
		WE: 'Wed',
		TH: 'Thu',
		FR: 'Fri',
		SA: 'Sat',
		SU: 'Sun'
	};

	const dayLabel = (date: string) => {
		if (date === localDateStr()) return 'Today';
		return new Date(`${date}T00:00:00`).toLocaleDateString('en', {
			weekday: 'short',
			month: 'short',
			day: 'numeric'
		});
	};

	const when = $derived(
		hangout.recurrence.kind === 'once'
			? dayLabel(hangout.recurrence.date)
			: `Weekly · ${hangout.recurrence.days.map((d) => WD_LABEL[d]).join(', ')}`
	);
	const recurring = $derived(hangout.recurrence.kind === 'weekly');
	const goingCount = $derived(hangout.rsvps.filter((r) => r.status === 'going').length);
	const isOrganizer = $derived(hangout.organizer.id === currentUserId);
	// The organizer or the circle owner may delete a hangout (mirrors the API).
	const canDelete = $derived(isOrganizer || isOwner);
</script>

<div class="flex items-center gap-3 rounded-xl border p-3" class:opacity-70={archived}>
	<div
		class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-kind-connection/15 text-kind-connection-mark"
	>
		{#if recurring}<Repeat class="size-4" />{:else}<CalendarHeart class="size-4" />{/if}
	</div>
	<div class="min-w-0 flex-1">
		<p class="truncate text-sm font-medium">{hangout.title}</p>
		<p class="truncate text-xs text-muted-foreground">
			{when} · <Time value={hangout.startLocal} /> · {hangout.durationMin} min
			{#if goingCount}· {goingCount} going{/if}
		</p>
	</div>

	{#if archived}
		<!-- Past one-time hangout: RSVP no longer applies, just note if I went. -->
		{#if hangout.myRsvp === 'going'}
			<span class="text-xs text-muted-foreground">Went</span>
		{/if}
	{:else if hangout.myRsvp === 'going'}
		<span class="inline-flex items-center gap-1 text-xs font-medium text-kind-connection">
			<Check class="size-3.5" /> Going
		</span>
		<Button size="sm" variant="ghost" class="text-xs" onclick={() => onRespond('declined')}>
			Can't
		</Button>
	{:else}
		<Button size="sm" class="gap-1" onclick={() => onRespond('going')}>
			<Check class="size-3.5" /> I'm in
		</Button>
		{#if hangout.myRsvp !== 'declined'}
			<Button size="sm" variant="ghost" class="text-xs" onclick={() => onRespond('declined')}>
				No
			</Button>
		{/if}
	{/if}

	{#if canDelete}
		<Button
			size="icon"
			variant="ghost"
			class="size-8 text-muted-foreground"
			aria-label="Delete hangout"
			onclick={onDelete}
		>
			<Trash2 class="size-4" />
		</Button>
	{/if}
</div>
