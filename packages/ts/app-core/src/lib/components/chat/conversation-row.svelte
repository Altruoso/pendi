<script lang="ts">
	import { resolve } from '$app/paths';
	import type { ConversationSummary } from '@pendi/types';
	import { Sparkles } from '@lucide/svelte';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import CircleAvatar from '$lib/components/circles/circle-avatar.svelte';
	import { localDateStr } from '$lib/local-date.js';
	import { formatClock } from '$lib/time-format.js';

	let { summary }: { summary: ConversationSummary } = $props();

	// The 'ai' kind is defensive rendering for older self-hosted servers that
	// still emit the pinned AI summary — the AI lives in the Life tab now, so it
	// deep-links there. Static routes go via resolve(); the dm/circle routes are
	// dynamic and this route-less package can't type-resolve params, so they're
	// built by hand and the anchor opts out of
	// svelte/no-navigation-without-resolve below.
	const href = $derived(
		summary.kind === 'ai'
			? resolve('/life')
			: summary.kind === 'dm'
				? `/social/f/${summary.peer?.id ?? ''}`
				: `/social/c/${summary.circleId ?? ''}`
	);

	function ago(iso?: string): string {
		if (!iso) return '';
		const d = new Date(iso);
		return localDateStr(d) === localDateStr()
			? formatClock(d)
			: d.toLocaleDateString('en', { month: 'short', day: 'numeric' });
	}

	// Unread rows lean forward a little: bolder title, full-ink preview.
	const hasUnread = $derived(summary.unread > 0);
</script>

<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
<a {href} class="flex items-center gap-3 rounded-xl p-2.5 transition-colors hover:bg-accent/40">
	{#if summary.kind === 'dm' && summary.peer}
		<AvatarChip user={summary.peer} class="size-11" />
	{:else if summary.kind === 'circle'}
		<CircleAvatar
			iconUrl={summary.iconUrl}
			emoji={summary.emoji}
			color={summary.color}
			name={summary.title}
			class="size-11 shrink-0"
			fallbackClass="text-xl"
		/>
	{:else}
		<div
			class="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
		>
			<Sparkles class="size-5" />
		</div>
	{/if}
	<div class="min-w-0 flex-1">
		<div class="flex items-center gap-2">
			<p class={['min-w-0 flex-1 truncate text-sm', hasUnread ? 'font-semibold' : 'font-medium']}>
				{summary.title}
			</p>
			{#if summary.lastActivityAt}
				<span class="shrink-0 text-[10px] tabular-nums text-muted-foreground">
					{ago(summary.lastActivityAt)}
				</span>
			{/if}
		</div>
		<div class="flex items-center gap-2">
			<p
				class={[
					'min-w-0 flex-1 truncate text-xs',
					hasUnread ? 'text-foreground' : 'text-muted-foreground'
				]}
			>
				{summary.lastPreview || (summary.kind === 'ai' ? '' : 'No messages yet. Say hi')}
			</p>
			{#if summary.unread > 0}
				<span
					class="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground"
				>
					{summary.unread > 99 ? '99+' : summary.unread}
				</span>
			{/if}
		</div>
	</div>
</a>
