<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { OnboardingProfile, Reminder, Todo } from '@pendi/types';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import { Bell, CalendarClock, Link2, Plus, X } from '@lucide/svelte';
	import { api } from '$lib/api.js';

	// To-dos in two honest piles: commitments & errands vs promises to
	// yourself (linked to a hobby). "Find a slot" hands the todo to chat —
	// a concrete when/where roughly doubles follow-through (Gollwitzer &
	// Sheeran 2006), and the engine knows where the room is.
	let { profile }: { profile: OnboardingProfile } = $props();

	let todos = $state<Todo[] | null>(null);
	let reminders = $state<Reminder[]>([]);
	let newTitle = $state('');
	let adding = $state(false);

	const open = $derived((todos ?? []).filter((t) => t.status === 'open'));
	const promises = $derived(open.filter((t) => t.goalLabel));
	const errands = $derived(open.filter((t) => !t.goalLabel));
	const doneRecent = $derived(
		(todos ?? [])
			.filter((t) => t.status === 'done')
			.sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
			.slice(0, 5)
	);
	const upcoming = $derived(
		reminders
			.filter((r) => r.status === 'pending')
			.filter((r) => Date.parse(r.dueAt) < Date.now() + 7 * 86400000)
			.slice(0, 5)
	);

	onMount(async () => {
		try {
			[todos, reminders] = await Promise.all([
				api.getTodos(),
				api.getReminders().catch(() => [] as Reminder[])
			]);
		} catch {
			todos = [];
		}
	});

	async function add() {
		const title = newTitle.trim();
		if (!title || adding) return;
		adding = true;
		try {
			const todo = await api.createTodo({ title, emailReminder: false });
			todos = [todo, ...(todos ?? [])];
			newTitle = '';
		} catch {
			toast.error("Couldn't add that.");
		} finally {
			adding = false;
		}
	}

	async function setDone(t: Todo, done: boolean) {
		try {
			const updated = await api.updateTodo(t.id, { status: done ? 'done' : 'open' });
			todos = (todos ?? []).map((x) => (x.id === t.id ? updated : x));
		} catch {
			toast.error("Couldn't update that.");
		}
	}

	async function linkToHobby(t: Todo, goalLabel: string | undefined) {
		try {
			const updated = await api.updateTodo(t.id, { goalLabel });
			todos = (todos ?? []).map((x) => (x.id === t.id ? updated : x));
		} catch {
			toast.error("Couldn't link that.");
		}
	}

	/** Explicit deletion — yours to clear, open or done. */
	async function removeTodo(t: Todo) {
		try {
			await api.deleteTodo(t.id);
			todos = (todos ?? []).filter((x) => x.id !== t.id);
		} catch {
			toast.error("Couldn't delete that.");
		}
	}

	let clearing = $state(false);
	/** Sweep everything in "Done lately" away in one go. */
	async function clearDone() {
		if (clearing) return;
		clearing = true;
		const finished = (todos ?? []).filter((t) => t.status === 'done');
		try {
			await Promise.all(finished.map((t) => api.deleteTodo(t.id)));
			todos = (todos ?? []).filter((t) => t.status !== 'done');
		} catch {
			// Partial sweeps happen — refetch the truth rather than guess.
			todos = await api.getTodos().catch(() => todos);
			toast.error("Couldn't clear all of them.");
		} finally {
			clearing = false;
		}
	}

	async function dismissReminder(r: Reminder) {
		try {
			await api.dismissReminder(r.id);
			reminders = reminders.filter((x) => x.id !== r.id);
		} catch {
			toast.error("Couldn't dismiss that.");
		}
	}

	const slotDraft = (t: Todo): string =>
		`/chat?draft=${encodeURIComponent(
			`Find me a slot${t.deadline ? ` before ${t.deadline}` : ''} for "${t.title}"${t.estimatedMin ? ` (~${t.estimatedMin} min)` : ''}.`
		)}`;

	const dueLabel = (iso: string): string => {
		const d = new Date(iso);
		return (
			d.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' }) +
			' ' +
			d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false })
		);
	};
</script>

{#snippet todoRow(t: Todo)}
	<li class="flex items-center gap-2.5 rounded-xl border p-2.5">
		<Checkbox checked={false} onCheckedChange={(v) => setDone(t, Boolean(v))} aria-label="Done" />
		<span class="min-w-0 flex-1">
			<span class="block truncate text-sm">{t.title}</span>
			{#if t.deadline || t.goalLabel}
				<span class="block text-xs text-muted-foreground">
					{[t.deadline ? `due ${t.deadline}` : null, t.goalLabel ? `for ${t.goalLabel}` : null]
						.filter(Boolean)
						.join(' · ')}
				</span>
			{/if}
		</span>
		<Button
			variant="ghost"
			size="sm"
			class="shrink-0 gap-1 text-xs text-muted-foreground"
			href={slotDraft(t)}
		>
			<CalendarClock class="size-3.5" /> Find a slot
		</Button>
		{#if profile.goals.length}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger
					class="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted"
					aria-label="Link to a hobby"
				>
					<Link2 class="size-3.5" />
				</DropdownMenu.Trigger>
				<DropdownMenu.Content align="end">
					{#each profile.goals as g (g.label)}
						<DropdownMenu.Item onclick={() => linkToHobby(t, g.label)}>{g.label}</DropdownMenu.Item>
					{/each}
					{#if t.goalLabel}
						<DropdownMenu.Item onclick={() => linkToHobby(t, undefined)}>Unlink</DropdownMenu.Item>
					{/if}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}
		<button
			type="button"
			class="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			aria-label="Delete to-do"
			onclick={() => removeTodo(t)}
		>
			<X class="size-3.5" />
		</button>
	</li>
{/snippet}

<div class="space-y-4">
	<form
		class="flex gap-2"
		onsubmit={(e) => {
			e.preventDefault();
			void add();
		}}
	>
		<Input
			bind:value={newTitle}
			placeholder="Something on your plate — clean the desk, call mom…"
		/>
		<Button type="submit" disabled={adding || !newTitle.trim()}>
			<Plus class="size-4" />
		</Button>
	</form>

	{#if upcoming.length}
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Coming up</p>
			<ul class="space-y-1.5">
				{#each upcoming as r (r.id)}
					<li class="flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-sm">
						<Bell class="size-3.5 shrink-0 text-muted-foreground" />
						<span class="min-w-0 flex-1 truncate">{r.message}</span>
						<span class="shrink-0 text-xs text-muted-foreground">{dueLabel(r.dueAt)}</span>
						<button
							type="button"
							class="shrink-0 text-muted-foreground hover:text-foreground"
							aria-label="Dismiss reminder"
							onclick={() => dismissReminder(r)}
						>
							<X class="size-3.5" />
						</button>
					</li>
				{/each}
			</ul>
		</div>
	{/if}

	{#if todos == null}
		<div class="space-y-2">
			<div class="h-12 animate-pulse rounded-xl bg-muted"></div>
			<div class="h-12 animate-pulse rounded-xl bg-muted"></div>
		</div>
	{:else}
		{#if errands.length}
			<div class="space-y-1.5">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Commitments &amp; errands
				</p>
				<ul class="space-y-1.5">
					{#each errands as t (t.id)}
						{@render todoRow(t)}
					{/each}
				</ul>
			</div>
		{/if}

		{#if promises.length}
			<div class="space-y-1.5">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Promises to yourself
				</p>
				<ul class="space-y-1.5">
					{#each promises as t (t.id)}
						{@render todoRow(t)}
					{/each}
				</ul>
			</div>
		{/if}

		{#if !open.length}
			<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
				Nothing on your plate. Add the small stuff here — and link a to-do to a hobby to make it a
				promise to yourself.
			</p>
		{/if}

		{#if doneRecent.length}
			<div class="space-y-1.5">
				<div class="flex items-center justify-between">
					<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
						Done lately
					</p>
					<button
						type="button"
						class="text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
						disabled={clearing}
						onclick={() => void clearDone()}
					>
						Clear all
					</button>
				</div>
				<ul class="space-y-1">
					{#each doneRecent as t (t.id)}
						<li class="flex items-center gap-2 px-1 text-sm text-muted-foreground">
							<Checkbox checked onCheckedChange={() => setDone(t, false)} aria-label="Reopen" />
							<span class="min-w-0 flex-1 truncate line-through">{t.title}</span>
							<button
								type="button"
								class="shrink-0 rounded-md p-1 transition-colors hover:bg-muted hover:text-foreground"
								aria-label="Delete to-do"
								onclick={() => removeTodo(t)}
							>
								<X class="size-3" />
							</button>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}
</div>
