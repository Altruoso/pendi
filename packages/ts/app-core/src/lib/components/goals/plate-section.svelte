<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		ClearDoneAfter,
		staleDoneTodos,
		type OnboardingProfile,
		type Reminder,
		type Todo
	} from '@pendi/types';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import * as Select from '@pendi/ui/select';
	import EmptyState from '@pendi/ui/empty-state';
	import { Bell, CalendarClock, Link2, Plus, X } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { saveProfile } from '$lib/profile.js';
	import { errorMessage } from '$lib/error-message.js';
	import { formatClock } from '$lib/time-format.js';
	import { todoRequest, type TodoDraftField } from './todo-draft.js';

	// The plate: to-dos in two piles (commitments & errands vs promises to
	// yourself, linked to a hobby) plus reminders, which are a to-do with a "remind
	// me" time. "Find a slot" hands the to-do to chat — a concrete when/where
	// roughly doubles follow-through (Gollwitzer & Sheeran 2006).
	let { profile }: { profile: OnboardingProfile } = $props();

	let todos = $state<Todo[] | null>(null);
	let reminders = $state<Reminder[]>([]);
	let newTitle = $state('');
	let adding = $state(false);

	// The only door to a reminder: there is no separate reminder concept.
	let remindOpen = $state(false);
	let remindAt = $state('');
	let remindEmail = $state(false);
	/** What is stopping this line from being added, and which control it is about.
	 *  An open bell means a reminder was ASKED FOR, so it is refused here rather
	 *  than resolved by adding the to-do without one. */
	let addError = $state<{ field: TodoDraftField; message: string } | null>(null);

	const todayIso = (): string => new Date().toISOString().slice(0, 10);
	/** Past its deadline and still open. The plate and the board widget answer this
	 *  the same way, and both put the red BAR on the row rather than trusting the
	 *  words: `--destructive` as TEXT measures 3.76 on a dusk card, under WCAG 2.2
	 *  SC 1.4.3's 4.5 for the size it is set in, while the same colour as a
	 *  GRAPHICAL OBJECT needs 3:1 and clears it on every theme. */
	const isOverdue = (t: Todo): boolean =>
		t.status === 'open' && !!t.deadline && t.deadline < todayIso();

	// Late first inside each pile — the one thing on a plate that can no longer be
	// done later, so it does not wait its turn.
	const open = $derived(
		(todos ?? [])
			.filter((t) => t.status === 'open')
			.sort((a, b) => Number(isOverdue(b)) - Number(isOverdue(a)))
	);
	const promises = $derived(open.filter((t) => t.goalLabel));
	const errands = $derived(open.filter((t) => !t.goalLabel));
	const doneRecent = $derived(
		(todos ?? [])
			.filter((t) => t.status === 'done')
			.sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
			.slice(0, 5)
	);

	// To-do-derived reminders are excluded — the to-do row already shows its remind
	// time — leaving the flow nudges: exams, meetups, releases.
	const nudges = $derived(reminders.filter((r) => r.entityRef?.kind !== 'todo'));
	const deliveredNudges = $derived(nudges.filter((r) => r.status === 'sent'));
	const upcomingNudges = $derived(
		nudges
			.filter((r) => r.status === 'pending')
			.filter((r) => Date.parse(r.dueAt) < Date.now() + 7 * 86400000)
			.slice(0, 5)
	);

	async function load() {
		try {
			[todos, reminders] = await Promise.all([
				api.getTodos(),
				api.getReminders().catch(() => [] as Reminder[])
			]);
		} catch {
			todos = [];
			return;
		}
		await sweepDone();
	}

	/** What the plate was asked to keep, applied to what just arrived. Silent: the
	 *  user asked for this once, in a setting, and does not need telling each time. */
	async function sweepDone() {
		const stale = staleDoneTodos(todos ?? [], clearAfter);
		if (!stale.length) return;
		const gone = new Set(stale.map((t) => t.id));
		try {
			await Promise.all(stale.map((t) => api.deleteTodo(t.id)));
			todos = (todos ?? []).filter((t) => !gone.has(t.id));
		} catch {
			/* it will be swept on the next load */
		}
	}

	// The plate's own housekeeping rule. The profile is the answer of record; this
	// holds only what the user has just picked, because `saveProfile` writes to the
	// server and not to the prop this component was handed.
	let picked = $state<ClearDoneAfter | null>(null);
	const clearAfter = $derived(picked ?? profile.plate?.clearDoneAfter ?? 'never');
	let savingClearAfter = $state(false);
	const CLEAR_LABEL: Record<ClearDoneAfter, string> = {
		never: 'Keep them',
		day: 'After a day',
		week: 'After a week',
		month: 'After a month'
	};
	/** What the choice MEANS for the person, not when the sweep runs. */
	const CLEAR_BLURB: Record<ClearDoneAfter, string> = {
		never: 'They stay on your plate until you clear them.',
		day: 'They come off your plate a day after you tick them.',
		week: 'They come off your plate a week after you tick them.',
		month: 'They come off your plate a month after you tick them.'
	};
	async function setClearAfter(next: ClearDoneAfter) {
		const previous = picked;
		picked = next;
		savingClearAfter = true;
		try {
			await saveProfile({ ...profile, plate: { ...profile.plate, clearDoneAfter: next } });
			await sweepDone();
		} catch {
			picked = previous;
			toast.error("Couldn't save just now.");
		} finally {
			savingClearAfter = false;
		}
	}
	async function refreshReminders() {
		reminders = await api.getReminders().catch(() => reminders);
	}

	onMount(() => {
		void load();
		// Flow nudges (exam/meetup/release) fire on the server — poll so they land
		// without a reload. To-dos change locally, so they don't need polling.
		const interval = setInterval(() => void refreshReminders(), 90_000);
		return () => clearInterval(interval);
	});

	async function add() {
		if (adding) return;
		// All of what was asked for, or none of it: creating the to-do without the
		// reminder and clearing the row leaves somebody trusting a nudge that was
		// never scheduled. `todoRequest` returns the reason instead.
		const draft = todoRequest({ title: newTitle, remindOpen, remindAt, remindEmail });
		if (!draft.ok) {
			addError = { field: draft.field, message: draft.message };
			return;
		}
		addError = null;
		adding = true;
		try {
			const todo = await api.createTodo(draft.request);
			todos = [todo, ...(todos ?? [])];
			newTitle = '';
			remindAt = '';
			remindOpen = false;
			remindEmail = false;
			// A remindAt spawns a server reminder — refresh so it's reflected.
			if (draft.scheduled) await refreshReminders();
		} catch (e) {
			toast.error(errorMessage(e, "Couldn't add that."));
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

	/**
	 * Point a to-do at a practice, or take it off one — `null` is the unlink, and
	 * `undefined` removes nothing: the patch is a MERGE and `JSON.stringify` drops
	 * `undefined` before it leaves the browser, so the server is asked to change
	 * nothing at all.
	 *
	 * The row is REPLACED with the server's answer rather than merged into, so an
	 * unlinked to-do comes back with no `goalLabel` key and needs no local repair.
	 */
	async function linkToHobby(t: Todo, goalLabel: string | null) {
		try {
			const updated = await api.updateTodo(t.id, { goalLabel });
			todos = (todos ?? []).map((x) => (x.id === t.id ? updated : x));
		} catch {
			toast.error(goalLabel === null ? "Couldn't unlink that." : "Couldn't link that.");
		}
	}

	async function removeTodo(t: Todo) {
		try {
			await api.deleteTodo(t.id);
			todos = (todos ?? []).filter((x) => x.id !== t.id);
		} catch {
			toast.error("Couldn't delete that.");
		}
	}

	let clearing = $state(false);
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

	/** Flow nudges can carry an action — an exam nudge jumps to exam prep. */
	function act(r: Reminder) {
		if (r.entityRef?.kind === 'exam') {
			// Exam prep lives under Life > You (Cultivate group). Query-only deep link.
			// eslint-disable-next-line svelte/no-navigation-without-resolve
			void goto(`${resolve('/life')}?tab=you`);
		}
	}

	const slotDraft = (t: Todo): string =>
		`/life?draft=${encodeURIComponent(
			`Find me a slot${t.deadline ? ` before ${t.deadline}` : ''} for "${t.title}"${t.estimatedMin ? ` (~${t.estimatedMin} min)` : ''}.`
		)}`;

	const dueLabel = (iso: string): string => {
		const d = new Date(iso);
		return (
			d.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' }) +
			' ' +
			formatClock(d)
		);
	};
</script>

{#snippet todoRow(t: Todo)}
	{@const late = isOverdue(t)}
	{@const meta = [
		t.goalLabel ? `for ${t.goalLabel}` : null,
		t.subtasks?.length
			? `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length} steps`
			: null
	].filter(Boolean)}
	{@const when = t.remindAt
		? `remind ${dueLabel(t.remindAt)}`
		: t.deadline
			? `due ${t.deadline}`
			: null}
	{@const rest = [when, ...meta].filter(Boolean).join(' · ')}
	<li class="flex items-center gap-2.5 rounded-xl border p-2.5">
		{#if late}
			<span class="h-8 w-1.5 shrink-0 rounded-full bg-destructive" role="img" aria-label="Overdue"
			></span>
		{/if}
		<Checkbox checked={false} onCheckedChange={(v) => setDone(t, Boolean(v))} aria-label="Done" />
		<span class="min-w-0 flex-1">
			<span class="block truncate text-sm">{t.title}</span>
			{#if late || rest}
				<span class="block text-xs text-muted-foreground">
					{#if late}<span class="font-medium text-destructive">overdue</span>{/if}
					{late && rest ? `· ${rest}` : rest}
				</span>
			{/if}
			{#if t.firstStep}
				<span class="block truncate text-xs text-muted-foreground italic">
					Start small: {t.firstStep}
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
					aria-label="Link to a practice"
				>
					<Link2 class="size-3.5" />
				</DropdownMenu.Trigger>
				<DropdownMenu.Content align="end">
					{#each profile.goals as g (g.label)}
						<DropdownMenu.Item onclick={() => linkToHobby(t, g.label)}>{g.label}</DropdownMenu.Item>
					{/each}
					{#if t.goalLabel}
						<DropdownMenu.Item onclick={() => linkToHobby(t, null)}>Unlink</DropdownMenu.Item>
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
		class="space-y-2"
		onsubmit={(e) => {
			e.preventDefault();
			void add();
		}}
	>
		<div class="flex gap-2">
			<Input
				bind:value={newTitle}
				oninput={() => (addError = null)}
				aria-describedby={addError ? 'plate-add-error' : undefined}
				aria-invalid={addError?.field === 'title' ? 'true' : undefined}
				placeholder="Something on your plate: clean the desk, call mom…"
			/>
			<Button
				type="button"
				variant="outline"
				size="icon"
				aria-label={remindOpen ? 'Remove reminder' : 'Remind me'}
				class={remindOpen ? 'border-primary text-primary' : ''}
				onclick={() => {
					remindOpen = !remindOpen;
					// Closing the bell IS the other way out of the refusal, so the
					// message goes with it rather than lingering over a resolved state.
					addError = null;
				}}
			>
				<Bell class="size-4" />
			</Button>
			<!-- Live except while adding: an empty line is answered with a sentence
			     below, not with a button that will not say what it wants. -->
			<Button type="submit" disabled={adding}>
				<Plus class="size-4" />
			</Button>
		</div>
		{#if remindOpen}
			<div class="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/30 p-2.5">
				<div class="space-y-1">
					<Label for="todo-remind-at" class="text-xs text-muted-foreground">Remind me</Label>
					<Input
						id="todo-remind-at"
						type="datetime-local"
						bind:value={remindAt}
						oninput={() => (addError = null)}
						aria-describedby={addError ? 'plate-add-error' : undefined}
						aria-invalid={addError?.field === 'remindAt' ? 'true' : undefined}
						class="w-auto"
					/>
				</div>
				<label class="flex items-center gap-2 pt-4 text-xs text-muted-foreground">
					<Switch bind:checked={remindEmail} /> Email me too
				</label>
			</div>
		{/if}
		{#if addError}
			<p id="plate-add-error" role="alert" class="text-sm font-medium text-destructive">
				{addError.message}
			</p>
		{/if}
	</form>

	{#if deliveredNudges.length || upcomingNudges.length}
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Reminders</p>
			<ul class="space-y-1.5">
				{#each deliveredNudges as r (r.id)}
					<li class="flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-sm">
						<span class="size-1.5 shrink-0 rounded-full bg-primary"></span>
						<span class="min-w-0 flex-1 truncate">{r.message}</span>
						<span class="shrink-0 text-xs text-muted-foreground">{dueLabel(r.dueAt)}</span>
						{#if r.entityRef?.kind === 'exam'}
							<Button size="sm" variant="outline" class="h-6 px-2 text-xs" onclick={() => act(r)}>
								Confirm slot
							</Button>
						{/if}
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
				{#each upcomingNudges as r (r.id)}
					<li class="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm">
						<Bell class="size-3.5 shrink-0 text-muted-foreground" />
						<span class="min-w-0 flex-1 truncate text-muted-foreground">{r.message}</span>
						<span class="shrink-0 text-xs text-muted-foreground/70">{dueLabel(r.dueAt)}</span>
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

		{#if !open.length && !deliveredNudges.length && !upcomingNudges.length}
			<EmptyState
				title="Nothing on your plate"
				description="Add the small stuff here: give it a time to be reminded, or link a to-do to a practice to make it a promise to yourself."
			/>
		{/if}

		<div
			class="flex min-h-9 flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
		>
			<div class="space-y-0.5">
				<Label class="text-sm font-medium">Finished to-dos</Label>
				<p class="text-xs text-muted-foreground">{CLEAR_BLURB[clearAfter]}</p>
			</div>
			<Select.Root
				type="single"
				value={clearAfter}
				disabled={savingClearAfter}
				onValueChange={(v) => v && void setClearAfter(v as ClearDoneAfter)}
			>
				<Select.Trigger class="w-full shrink-0 sm:w-44">{CLEAR_LABEL[clearAfter]}</Select.Trigger>
				<Select.Content>
					{#each ClearDoneAfter.options as o (o)}
						<Select.Item value={o} label={CLEAR_LABEL[o]} />
					{/each}
				</Select.Content>
			</Select.Root>
		</div>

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
