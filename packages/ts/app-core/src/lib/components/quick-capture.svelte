<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import type { CreateTodoRequest } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Tabs from '@pendi/ui/tabs';
	import { api } from '$lib/api.js';
	import { todosData } from '$lib/todos-data.svelte.js';
	import { withSearch } from '$lib/resolve.js';

	// Quick capture — the ambient "+" on the nav pill. One line in, one tap out:
	// a to-do or a reminder saves through the same api the plate uses
	// (a reminder IS a to-do with a remind time, mirroring plate-section), and an
	// event hands off to the Today page's existing ?plan= add flow instead of
	// duplicating the event editor. Manual-first: no AI anywhere in this path.
	let { open = $bindable(false) }: { open?: boolean } = $props();

	let kind = $state<'todo' | 'reminder' | 'event'>('todo');
	let title = $state('');
	let remindAt = $state('');
	let saving = $state(false);

	// A friendly default for the reminder time: the next full hour, in the local
	// datetime-local shape (same conversion the plate applies on save).
	function nextHourLocal(): string {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const d = new Date(Date.now() + 60 * 60 * 1000);
		d.setMinutes(0, 0, 0);
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
	}
	$effect(() => {
		if (open && kind === 'reminder' && !remindAt) remindAt = nextHourLocal();
	});

	const placeholder = $derived(
		kind === 'todo'
			? 'Call mom, water the plants, return the parcel…'
			: kind === 'reminder'
				? 'What should Pendi remind you about?'
				: 'What are you planning?'
	);
	const submitLabel = $derived(
		kind === 'todo' ? 'Add it' : kind === 'reminder' ? 'Set the reminder' : 'Plan it today'
	);
	const canSubmit = $derived(!!title.trim() && (kind !== 'reminder' || !!remindAt) && !saving);

	async function submit() {
		const t = title.trim();
		if (!canSubmit || !t) return;

		if (kind === 'event') {
			// Same param shape the rhythm "Plan it today" deep link uses; Today
			// opens its Add-Event editor prefilled and strips the param after.
			open = false;
			title = '';
			void goto(withSearch(resolve('/'), `?plan=${encodeURIComponent(t)}`));
			return;
		}

		const req: CreateTodoRequest = { title: t, emailReminder: false };
		if (kind === 'reminder') {
			const d = new Date(remindAt);
			if (Number.isNaN(d.getTime())) return;
			req.remindAt = d.toISOString();
			req.deadline = remindAt.slice(0, 10);
		}
		saving = true;
		try {
			await api.createTodo(req);
			// Keep any mounted to-dos widget / plate in step with the new item.
			void todosData.load();
			title = '';
			remindAt = '';
			open = false;
			toast.success(kind === 'reminder' ? 'Pendi will nudge you.' : 'On your plate.');
		} catch {
			toast.error("Couldn't save that.");
		} finally {
			saving = false;
		}
	}
</script>

<ResponsiveModal bind:open title="Quick add" description="Catch it now, place it later.">
	<form
		class="space-y-3 px-2 pt-2"
		onsubmit={(e) => {
			e.preventDefault();
			void submit();
		}}
	>
		<Tabs.Root value={kind} onValueChange={(v) => (kind = v as typeof kind)}>
			<!-- min-h (not h): the list base pins h-8 behind a group modifier that
			     tailwind-merge can't override, and min-height wins over it. 44px floor. -->
			<Tabs.List class="grid min-h-11 w-full grid-cols-3">
				<Tabs.Trigger value="todo">To-do</Tabs.Trigger>
				<Tabs.Trigger value="reminder">Reminder</Tabs.Trigger>
				<Tabs.Trigger value="event">Event</Tabs.Trigger>
			</Tabs.List>
		</Tabs.Root>

		<Input bind:value={title} {placeholder} aria-label="What to capture" />

		{#if kind === 'reminder'}
			<div class="space-y-1">
				<Label for="quick-capture-remind-at" class="text-xs text-muted-foreground">
					Remind me at
				</Label>
				<Input id="quick-capture-remind-at" type="datetime-local" bind:value={remindAt} />
			</div>
		{:else if kind === 'event'}
			<p class="text-xs text-muted-foreground">Opens today's plan with this ready to place.</p>
		{/if}

		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Button type="submit" disabled={!canSubmit}>{saving ? 'Saving…' : submitLabel}</Button>
		</div>
	</form>
</ResponsiveModal>
