<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import type { Reminder } from '@pendi/types';
	import * as Popover from '@pendi/ui/popover';
	import { Button } from '@pendi/ui/button';
	import { Bell, X } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import { api } from '$lib/api';

	let open = $state(false);
	let reminders = $state<Reminder[]>([]);

	// Delivered-but-unacknowledged = the badge; pending = "coming up".
	const delivered = $derived(reminders.filter((r) => r.status === 'sent'));
	const upcoming = $derived(reminders.filter((r) => r.status === 'pending').slice(0, 5));

	async function load() {
		try {
			reminders = await api.getReminders();
		} catch {
			/* bell is non-critical */
		}
	}

	async function dismiss(r: Reminder) {
		reminders = reminders.filter((x) => x.id !== r.id);
		try {
			await api.dismissReminder(r.id);
		} catch {
			await load();
		}
	}

	function act(r: Reminder) {
		if (r.entityRef?.kind === 'exam') {
			open = false;
			void goto('/settings/goals');
		}
	}

	const when = (iso: string) => {
		const d = new Date(iso);
		const today = new Date().toISOString().slice(0, 10);
		const day = iso.slice(0, 10);
		const time = d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' });
		if (day === today) return time;
		return d.toLocaleDateString('en', { month: 'short', day: 'numeric' });
	};

	onMount(() => {
		void load();
		const interval = setInterval(load, 90_000);
		return () => clearInterval(interval);
	});
	$effect(() => {
		if (open) void load();
	});
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		aria-label={delivered.length
			? `Reminders (${delivered.length} waiting)`
			: 'Reminders'}
		class={cn(
			'relative flex min-h-11 items-center justify-center rounded-full px-2.5 transition-colors',
			open ? 'bg-primary/10' : 'hover:bg-muted'
		)}
	>
		<Bell class="size-4 text-muted-foreground" />
		{#if delivered.length}
			<span
				class="absolute top-1.5 right-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
			>
				{delivered.length > 9 ? '9+' : delivered.length}
			</span>
		{/if}
	</Popover.Trigger>
	<Popover.Content side="top" align="end" class="w-80 p-2">
		<p class="px-2 py-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
			Reminders
		</p>
		{#if delivered.length === 0 && upcoming.length === 0}
			<p class="px-2 py-3 text-sm text-muted-foreground">Nothing waiting on you. 🌤️</p>
		{/if}
		{#each delivered as r (r.id)}
			<div class="flex items-start gap-2 rounded-lg px-2 py-2 hover:bg-muted/50">
				<span class="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary"></span>
				<div class="min-w-0 flex-1">
					<p class="text-sm leading-snug">{r.message}</p>
					<div class="mt-1 flex items-center gap-2">
						<span class="text-xs text-muted-foreground">{when(r.dueAt)}</span>
						{#if r.entityRef?.kind === 'exam'}
							<Button size="sm" variant="outline" class="h-6 px-2 text-xs" onclick={() => act(r)}>
								Confirm slot
							</Button>
						{/if}
					</div>
				</div>
				<button
					type="button"
					class="text-muted-foreground hover:text-foreground"
					aria-label="Dismiss reminder"
					onclick={() => dismiss(r)}
				>
					<X class="size-3.5" />
				</button>
			</div>
		{/each}
		{#if upcoming.length}
			<p class="px-2 pt-2 pb-1 text-xs text-muted-foreground">Coming up</p>
			{#each upcoming as r (r.id)}
				<div class="flex items-start gap-2 rounded-lg px-2 py-1.5">
					<div class="min-w-0 flex-1">
						<p class="truncate text-xs text-muted-foreground">{r.message}</p>
					</div>
					<span class="shrink-0 text-xs text-muted-foreground/70">{when(r.dueAt)}</span>
				</div>
			{/each}
		{/if}
	</Popover.Content>
</Popover.Root>
