<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteDate } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import type { Reminder } from '@pendi/types';
	import * as Popover from '@pendi/ui/popover';
	import ContextSheet from './context-sheet.svelte';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { Bell, Plus, X } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import { api } from '$lib/api.js';
	import { formatClock } from '$lib/time-format.js';
	import type { NativeSheetRow } from '$lib/native-nav.js';

	// `pill` (web / bottom nav) renders the bell + popover inline. `headless`
	// (native account menu) drops the trigger and shows the same content in a
	// bottom sheet the parent opens, surfacing the waiting count via `onCount`.
	// `side` controls which way the pill popover opens.
	let {
		variant = 'pill',
		side = 'top',
		open = $bindable(false),
		onCount
	}: {
		variant?: 'pill' | 'headless';
		side?: 'top' | 'bottom';
		open?: boolean;
		onCount?: (n: number) => void;
	} = $props();

	let reminders = $state<Reminder[]>([]);

	// Manual reminders — not everything worth remembering comes from a flow.
	let createOpen = $state(false);
	let newMessage = $state('');
	let newDueAt = $state(''); // datetime-local value
	let newEmail = $state(false);
	let creating = $state(false);

	/** datetime-local default: the next round half-hour at least 25min out. */
	function defaultDueAt(): string {
		const d = new SvelteDate(Date.now() + 25 * 60_000);
		d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
	}

	function openCreate() {
		newMessage = '';
		newDueAt = defaultDueAt();
		newEmail = false;
		createOpen = true;
		open = false;
	}

	async function createReminder() {
		const message = newMessage.trim();
		if (!message || !newDueAt) return;
		const dueAt = new Date(newDueAt);
		if (Number.isNaN(dueAt.getTime()) || dueAt.getTime() < Date.now()) {
			toast.error('Pick a time in the future.');
			return;
		}
		creating = true;
		try {
			await api.createReminder({ message, dueAt: dueAt.toISOString(), email: newEmail });
			toast.success(`Reminder set for ${when(dueAt.toISOString())}.`);
			createOpen = false;
			await load();
		} catch {
			toast.error("Couldn't set that reminder.");
		} finally {
			creating = false;
		}
	}

	// Delivered-but-unacknowledged = the badge; pending = "coming up".
	const delivered = $derived(reminders.filter((r) => r.status === 'sent'));
	const upcoming = $derived(reminders.filter((r) => r.status === 'pending').slice(0, 5));
	// Surface the waiting count so the native account menu can show it.
	$effect(() => onCount?.(delivered.length));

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
			void goto(resolve('/settings/goals'));
		}
	}

	const when = (iso: string) => {
		const d = new Date(iso);
		const today = new Date().toISOString().slice(0, 10);
		const day = iso.slice(0, 10);
		const time = formatClock(d);
		if (day === today) return time;
		return d.toLocaleDateString('en', { month: 'short', day: 'numeric' });
	};

	// ── Native sheet rows (iOS) — mirror listBody ────────────────────────────
	const sheetRows = $derived.by<NativeSheetRow[]>(() => {
		const rows: NativeSheetRow[] = [{ id: 'new', label: 'New reminder', sfSymbol: 'plus' }];
		if (delivered.length === 0 && upcoming.length === 0)
			rows.push({ id: 'empty', kind: 'text', label: 'Nothing waiting on you. 🌤️' });
		for (const r of delivered)
			rows.push({
				id: `del:${r.id}`,
				label: r.message,
				detail:
					r.entityRef?.kind === 'exam'
						? `${when(r.dueAt)} · Confirm slot`
						: `${when(r.dueAt)} · tap to dismiss`,
				sfSymbol: r.entityRef?.kind === 'exam' ? 'calendar.badge.clock' : 'bell.fill'
			});
		for (const r of upcoming)
			rows.push({
				id: `up:${r.id}`,
				kind: 'text',
				label: r.message,
				detail: `Coming up · ${when(r.dueAt)}`
			});
		return rows;
	});
	function onSheetRow(rowId: string) {
		if (rowId === 'new') {
			// iOS won't present the create sheet while the list sheet is still
			// dismissing (same race as the account→health prompt in nav-pill).
			// Close the list now and defer the create sheet until the dismissal
			// animation finishes.
			open = false;
			setTimeout(openCreate, 500);
			return;
		}
		if (rowId.startsWith('del:')) {
			const r = delivered.find((x) => x.id === rowId.slice(4));
			if (!r) return;
			if (r.entityRef?.kind === 'exam') {
				open = false;
				act(r);
			} else void dismiss(r);
		}
	}

	// ── Native new-reminder FORM (iOS) — fields live natively until submit, so
	// these rows depend only on the openCreate defaults (no per-keystroke churn).
	const createRows = $derived.by<NativeSheetRow[]>(() => [
		{
			id: 'header',
			header: true,
			label: 'New reminder',
			detail: 'Pendi nudges you here — and by email if you like.'
		},
		{
			id: 'message',
			kind: 'textfield',
			label: 'Remind me to…',
			placeholder: 'Call the dentist, water the plants…',
			value: newMessage
		},
		{
			id: 'dueAt',
			kind: 'datetime',
			label: 'When',
			value: newDueAt ? new Date(newDueAt).toISOString() : undefined
		},
		{ id: 'email', kind: 'toggle', label: 'Also email me', on: newEmail },
		{ id: 'submit', kind: 'submit', label: 'Set reminder' }
	]);
	// Submit reads the native values map directly — never touches reactive state.
	async function onFormSubmit(_rowId: string, values: Record<string, string>) {
		const message = (values.message ?? '').trim();
		const dueAt = new Date(values.dueAt ?? '');
		if (!message || Number.isNaN(dueAt.getTime()) || dueAt.getTime() < Date.now()) {
			toast.error('Add a message and a time in the future.');
			return;
		}
		try {
			await api.createReminder({
				message,
				dueAt: dueAt.toISOString(),
				email: values.email === 'true'
			});
			toast.success(`Reminder set for ${when(dueAt.toISOString())}.`);
			createOpen = false;
			await load();
		} catch {
			toast.error("Couldn't set that reminder.");
		}
	}

	onMount(() => {
		void load();
		const interval = setInterval(load, 90_000);
		return () => clearInterval(interval);
	});
	$effect(() => {
		if (open) void load();
	});
</script>

{#snippet listBody()}
	<div class="flex items-center justify-between px-2 py-1">
		<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Reminders</p>
		<Button variant="ghost" size="sm" class="h-6 gap-1 px-1.5 text-xs" onclick={openCreate}>
			<Plus class="size-3" /> New
		</Button>
	</div>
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
{/snippet}

{#if variant === 'pill'}
	<Popover.Root bind:open>
		<Popover.Trigger
			aria-label={delivered.length ? `Reminders (${delivered.length} waiting)` : 'Reminders'}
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
		<Popover.Content
			{side}
			align="end"
			collisionPadding={12}
			class="w-80 max-w-[calc(100vw-1.5rem)] p-2"
		>
			{@render listBody()}
		</Popover.Content>
	</Popover.Root>
{:else}
	<ContextSheet
		bind:open
		id="reminders"
		rows={sheetRows}
		onRow={onSheetRow}
		title="Reminders"
		class="gap-0 sm:max-w-sm"
	>
		{@render listBody()}
	</ContextSheet>
{/if}

<!-- New-reminder sheet (bottom sheet on phones, dialog on desktop) -->
<ContextSheet
	bind:open={createOpen}
	id="new-reminder"
	rows={createRows}
	onSubmit={onFormSubmit}
	headed
	title="New reminder"
	description="Pendi will nudge you here — and by email if you like."
	class="sm:max-w-sm"
>
	<form
		class="space-y-3 px-2 pt-3"
		onsubmit={(e) => {
			e.preventDefault();
			void createReminder();
		}}
	>
		<div class="space-y-1.5">
			<Label for="reminder-message">What should we remind you about?</Label>
			<Input
				id="reminder-message"
				bind:value={newMessage}
				placeholder="Call the dentist, water the plants…"
				required
			/>
		</div>
		<div class="space-y-1.5">
			<Label for="reminder-due">When</Label>
			<Input id="reminder-due" type="datetime-local" bind:value={newDueAt} required />
		</div>
		<div class="flex items-center gap-2">
			<Switch id="reminder-email" bind:checked={newEmail} />
			<Label for="reminder-email" class="text-xs text-muted-foreground">Also email me</Label>
		</div>
		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" onclick={() => (createOpen = false)}>Cancel</Button>
			<Button type="submit" disabled={creating}>{creating ? 'Setting…' : 'Set reminder'}</Button>
		</div>
	</form>
</ContextSheet>
