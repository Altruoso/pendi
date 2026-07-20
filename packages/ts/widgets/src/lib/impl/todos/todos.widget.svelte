<script lang="ts">
	// The to-do plate — a pure list driven entirely by ctx.todos.* (the app owns the
	// api/optimistic writes + the focus dialog). No client, no toast, no Pomodoro here;
	// in edit mode interaction is suppressed so drag/resize owns the cell.
	//
	// Space-filling, driven by the MEASURED box (not a size token): a tiny square shows
	// just the open count; a genuinely short-wide strip shows one summary row; anything
	// with real height shows the FULL interface — header, the add input, and the list
	// growing to fill — so a roomy cell always lets you ADD (even when empty), never a
	// dead summary.
	import type { WidgetProps } from '../../types.js';
	import type { Todo } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Checkbox } from '@pendi/ui/checkbox';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import {
		CircleCheck,
		EllipsisVertical,
		ListTodo,
		Pencil,
		Plus,
		SlidersHorizontal,
		Timer,
		Trash2
	} from '@lucide/svelte';
	import TodoEditor from './todo-editor.svelte';

	let { ctx, editing }: WidgetProps = $props();

	let cw = $state(0);
	let ch = $state(0);
	const tiny = $derived(cw > 0 && cw < 150 && ch < 150);
	// Only collapse to a one-row summary when the cell is genuinely a single grid row
	// tall AND wide; otherwise show the full add-and-list interface.
	const shortStrip = $derived(cw > 0 && ch > 0 && ch < 132 && cw / ch > 1.6);

	let draft = $state('');
	const todos = $derived(ctx.todos.items);
	const open = $derived(todos.filter((t) => t.status === 'open'));
	const today = new Date().toISOString().slice(0, 10);

	// Priority-aware order: open before done, then by priority (P0 first), then by
	// nearest deadline — so what matters most sits at the top of the list.
	const ordered = $derived(
		[...todos].sort((a, b) => {
			const da = a.status === 'done',
				db = b.status === 'done';
			if (da !== db) return da ? 1 : -1;
			const pa = a.priority ?? 2,
				pb = b.priority ?? 2;
			if (pa !== pb) return pa - pb;
			return (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999');
		})
	);
	const nextOpen = $derived<Todo | null>(ordered.find((t) => t.status === 'open') ?? null);

	function add() {
		const title = draft.trim();
		if (!title) return;
		draft = '';
		ctx.todos.add(title);
	}

	// The deadline / reminder / priority editor (a new to-do, or editing one).
	let editorOpen = $state(false);
	let editorTodo = $state<Todo | null>(null);
	function openEditor(t: Todo | null) {
		editorTodo = t;
		editorOpen = true;
	}
	function saveEditor(
		data: {
			title: string;
			deadline?: string;
			/** `null` = cleared by the user; absent = unchanged. */
			remindAt?: string | null;
			priority: number;
			notBefore?: string;
			emailReminder: boolean;
			firstStep?: string;
			ifThen?: string;
			subtasks?: { id?: string; title: string; done: boolean }[];
			appeal?: import('@pendi/types').TaskAppeal;
		},
		existing: Todo | null
	) {
		if (existing) {
			ctx.todos.update(existing, {
				title: data.title,
				deadline: data.deadline,
				remindAt: data.remindAt,
				priority: data.priority,
				notBefore: data.notBefore,
				firstStep: data.firstStep,
				ifThen: data.ifThen,
				subtasks: data.subtasks,
				appeal: data.appeal
			});
		} else {
			ctx.todos.add(data.title, {
				deadline: data.deadline,
				remindAt: data.remindAt ?? undefined,
				priority: data.priority,
				notBefore: data.notBefore,
				emailReminder: data.emailReminder,
				firstStep: data.firstStep,
				ifThen: data.ifThen,
				subtasks: data.subtasks,
				appeal: data.appeal
			});
		}
	}

	/** A small badge for the non-default priorities (P0/P1/P3); P2 stays plain. */
	const PRIO_BADGE: Record<number, { label: string; cls: string }> = {
		0: { label: 'P0', cls: 'bg-destructive/15 text-destructive' },
		1: { label: 'P1', cls: 'bg-amber-500/15 text-amber-600' },
		3: { label: 'P3', cls: 'bg-muted text-muted-foreground' }
	};

	const deadlineChip = (d?: string) => {
		if (!d) return null;
		if (d < today) return { label: 'overdue', cls: 'bg-destructive/10 text-destructive' };
		if (d === today) return { label: 'today', cls: 'bg-primary/10 text-primary' };
		return { label: d.slice(5), cls: 'bg-muted text-muted-foreground' };
	};
</script>

{#snippet addInput()}
	<div class="flex gap-2">
		<Input
			bind:value={draft}
			placeholder="Add a to-do: register for CAT, mail the form…"
			class="h-9"
			disabled={editing}
			onkeydown={(e: KeyboardEvent) => e.key === 'Enter' && (e.preventDefault(), add())}
		/>
		<Button
			variant="outline"
			size="icon"
			class="size-9 shrink-0"
			disabled={editing}
			onclick={add}
			aria-label="Add to-do"
		>
			<Plus class="size-4" />
		</Button>
		<Button
			variant="ghost"
			size="icon"
			class="size-9 shrink-0"
			disabled={editing}
			onclick={() => openEditor(null)}
			aria-label="Add with deadline, reminder, and priority"
			title="Add with details"
		>
			<SlidersHorizontal class="size-4" />
		</Button>
	</div>
{/snippet}

{#snippet todoRow(t: Todo)}
	{@const chip = deadlineChip(t.deadline)}
	<li class="group flex min-h-9 items-center gap-2.5 rounded-lg px-1 hover:bg-muted/40">
		<Checkbox
			checked={t.status === 'done'}
			onCheckedChange={(v) => ctx.todos.toggle(t, v === true)}
			aria-label="Mark {t.title} {t.status === 'open' ? 'done' : 'open'}"
		/>
		<span
			class={`min-w-0 flex-1 truncate text-sm ${t.status === 'done' ? 'text-muted-foreground line-through' : ''}`}
		>
			{t.title}
		</span>
		{#if t.status === 'open' && t.subtasks?.length}
			<span class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
				{t.subtasks.filter((s) => s.done).length}/{t.subtasks.length}
			</span>
		{/if}
		{#if t.status === 'open' && t.priority !== undefined && t.priority !== 2 && PRIO_BADGE[t.priority]}
			<span
				class={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${PRIO_BADGE[t.priority].cls}`}
			>
				{PRIO_BADGE[t.priority].label}
			</span>
		{/if}
		{#if chip && t.status === 'open'}
			<span class={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${chip.cls}`}>{chip.label}</span>
		{/if}
		<!-- Fine pointers keep the hover-revealed inline icons; a coarse pointer has no
		     hover, so those collapse into one always-visible menu at a comfortable tap
		     size instead of three cramped glyphs. -->
		{#if t.status === 'open'}
			<button
				type="button"
				class="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:hidden hover:text-primary focus-visible:opacity-100"
				title="Edit deadline, reminder, priority"
				aria-label="Edit {t.title}"
				onclick={() => openEditor(t)}
			>
				<Pencil class="size-3.5" />
			</button>
			<button
				type="button"
				class="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:hidden hover:text-primary focus-visible:opacity-100"
				title="Start a focus session"
				aria-label="Start a focus session on {t.title}"
				onclick={() => ctx.todos.startFocus(t)}
			>
				<Timer class="size-3.5" />
			</button>
		{/if}
		<button
			type="button"
			class="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:hidden hover:text-destructive focus-visible:opacity-100"
			title="Delete"
			aria-label="Delete {t.title}"
			onclick={() => ctx.todos.remove(t)}
		>
			<Trash2 class="size-3.5" />
		</button>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger
				class="hidden size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors pointer-coarse:flex hover:bg-muted"
				aria-label="Options for {t.title}"
			>
				<EllipsisVertical class="size-4" />
			</DropdownMenu.Trigger>
			<DropdownMenu.Content align="end">
				{#if t.status === 'open'}
					<DropdownMenu.Item onclick={() => openEditor(t)}>
						<Pencil class="size-4" /> Edit details
					</DropdownMenu.Item>
					<DropdownMenu.Item onclick={() => ctx.todos.startFocus(t)}>
						<Timer class="size-4" /> Start a focus session
					</DropdownMenu.Item>
				{/if}
				<DropdownMenu.Item class="text-destructive" onclick={() => ctx.todos.remove(t)}>
					<Trash2 class="size-4" /> Delete
				</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</li>
{/snippet}

<section
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="flex h-full w-full flex-col overflow-hidden rounded-xl border"
	class:pointer-events-none={editing}
>
	{#if tiny}
		<!-- tile: a glanceable open count (or "All clear"), centered. -->
		<div class="flex h-full flex-col items-center justify-center gap-0.5 text-center">
			{#if open.length}
				<ListTodo class="size-6 text-muted-foreground" />
				<span class="font-display text-3xl leading-none font-semibold tabular-nums"
					>{open.length}</span
				>
				<span class="text-[11px] text-muted-foreground">on your plate</span>
			{:else}
				<CircleCheck class="size-7 text-primary" />
				<span class="text-[11px] text-muted-foreground">All clear</span>
			{/if}
		</div>
	{:else if shortStrip}
		<!-- one grid row tall + wide: a single summary row. -->
		<div class="flex h-full items-center gap-3 px-4">
			{#if open.length}
				<ListTodo class="size-6 shrink-0 text-muted-foreground" />
			{:else}
				<CircleCheck class="size-6 shrink-0 text-primary" />
			{/if}
			<div class="min-w-0 flex-1">
				{#if open.length}
					<div class="truncate text-sm font-medium">{open.length} on your plate</div>
					{#if cw >= 240 && nextOpen}
						<div class="truncate text-xs text-muted-foreground">Next: {nextOpen.title}</div>
					{/if}
				{:else}
					<div class="text-sm font-medium">All clear</div>
					<div class="text-xs text-muted-foreground">Nothing on your plate.</div>
				{/if}
			</div>
		</div>
	{:else}
		<!-- full: header, the add input, then the list filling the rest. -->
		<div class="flex shrink-0 items-center gap-2 px-4 py-3">
			<ListTodo class="size-4 text-muted-foreground" />
			<span class="text-sm font-medium">On your plate</span>
			{#if open.length}
				<span class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
					>{open.length}</span
				>
			{/if}
			<span class="ml-auto flex items-center gap-3">
				{#if ctx.todos.focusCount > 0}
					<span class="text-xs text-muted-foreground">🍅 {ctx.todos.focusCount} today</span>
				{/if}
				<Button
					variant="ghost"
					size="sm"
					class="h-7 gap-1 px-2 text-xs"
					disabled={editing}
					onclick={() => ctx.todos.startFocus(null)}
				>
					<Timer class="size-3.5" /> Focus
				</Button>
			</span>
		</div>

		<div class="flex min-h-0 flex-1 flex-col overflow-hidden border-t">
			<div class="shrink-0 px-4 pt-3">
				{@render addInput()}
			</div>
			{#if todos.length}
				<ul class="min-h-0 flex-1 space-y-1 overflow-auto px-3 py-2">
					{#each ordered.slice(0, 50) as t (t.id)}
						{@render todoRow(t)}
					{/each}
				</ul>
			{:else}
				<p class="px-4 py-3 text-xs text-muted-foreground">
					Deadlines, errands, the small stuff. Get it out of your head.
				</p>
			{/if}
		</div>
	{/if}
</section>

<TodoEditor bind:open={editorOpen} todo={editorTodo} onSave={saveEditor} />
