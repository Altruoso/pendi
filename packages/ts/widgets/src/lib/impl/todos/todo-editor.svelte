<script lang="ts">
	// The to-do editor — the same deadline + reminder + priority the to-dos/reminders
	// page sets, in a platform-aware ResponsiveModal (Dialog on desktop, Sheet on
	// phone). Used for BOTH a new to-do and editing an existing one; the widget passes
	// `todo` (null = new) and gets the form back through `onSave`, then routes it to
	// ctx.todos.add / ctx.todos.update. Priority is P0–P3 (0 = most important).
	import type { Todo } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';

	let {
		open = $bindable(false),
		todo = null,
		onSave
	}: {
		open?: boolean;
		todo?: Todo | null;
		onSave: (
			data: {
				title: string;
				deadline?: string;
				remindAt?: string;
				priority: number;
				notBefore?: string;
				emailReminder: boolean;
			},
			existing: Todo | null
		) => void;
	} = $props();

	const PRIORITIES = [
		{
			p: 0,
			label: 'P0',
			hint: 'Top',
			cls: 'data-[on=true]:border-destructive data-[on=true]:bg-destructive/15 data-[on=true]:text-destructive'
		},
		{
			p: 1,
			label: 'P1',
			hint: 'High',
			cls: 'data-[on=true]:border-amber-500 data-[on=true]:bg-amber-500/15 data-[on=true]:text-amber-600'
		},
		{
			p: 2,
			label: 'P2',
			hint: 'Normal',
			cls: 'data-[on=true]:border-primary data-[on=true]:bg-primary/10 data-[on=true]:text-primary'
		},
		{
			p: 3,
			label: 'P3',
			hint: 'Low',
			cls: 'data-[on=true]:border-muted-foreground data-[on=true]:bg-muted data-[on=true]:text-muted-foreground'
		}
	];

	let title = $state('');
	let deadline = $state('');
	let remindAt = $state('');
	let priority = $state(2);
	let notBefore = $state('');
	let email = $state(false);

	// Seed the form once per open (keyed by which to-do), so typing never re-seeds.
	let seededFor: string | null = null;
	$effect(() => {
		if (!open) {
			seededFor = null;
			return;
		}
		const key = todo?.id ?? '__new__';
		if (seededFor === key) return;
		seededFor = key;
		title = todo?.title ?? '';
		deadline = todo?.deadline ?? '';
		remindAt = todo?.remindAt ? todo.remindAt.slice(0, 16) : '';
		priority = todo?.priority ?? 2;
		notBefore = todo?.notBefore ? todo.notBefore.slice(0, 16) : '';
		email = false;
	});

	function save() {
		const t = title.trim();
		if (!t) return;
		onSave(
			{
				title: t,
				deadline: deadline || undefined,
				remindAt: remindAt ? new Date(remindAt).toISOString() : undefined,
				priority,
				notBefore: notBefore ? new Date(notBefore).toISOString() : undefined,
				emailReminder: email
			},
			todo
		);
		open = false;
	}
</script>

<ResponsiveModal
	bind:open
	title={todo ? 'Edit to-do' : 'New to-do'}
	description="Set a deadline, a reminder, and a priority. P0 is most important."
>
	<div class="space-y-4">
		<div class="space-y-1.5">
			<label for="todo-title" class="text-xs font-medium text-muted-foreground"
				>What needs doing</label
			>
			<Input
				id="todo-title"
				bind:value={title}
				placeholder="Register for CAT"
				onkeydown={(e: KeyboardEvent) => e.key === 'Enter' && save()}
			/>
		</div>

		<div class="space-y-1.5">
			<span class="text-xs font-medium text-muted-foreground">Priority</span>
			<div class="flex gap-1.5">
				{#each PRIORITIES as op (op.p)}
					<button
						type="button"
						data-on={priority === op.p}
						class={`flex-1 rounded-lg border py-1.5 text-center text-sm font-medium transition-colors hover:bg-muted/60 ${op.cls}`}
						onclick={() => (priority = op.p)}
					>
						{op.label}
						<span class="block text-[10px] font-normal opacity-80">{op.hint}</span>
					</button>
				{/each}
			</div>
		</div>

		<div class="grid grid-cols-2 gap-3">
			<div class="space-y-1.5">
				<label for="todo-deadline" class="text-xs font-medium text-muted-foreground">Deadline</label
				>
				<Input id="todo-deadline" type="date" bind:value={deadline} />
			</div>
			<div class="space-y-1.5">
				<label for="todo-remind" class="text-xs font-medium text-muted-foreground">Remind me</label>
				<Input id="todo-remind" type="datetime-local" bind:value={remindAt} />
			</div>
		</div>

		{#if remindAt}
			<label class="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
				<span>Also email me</span>
				<Switch bind:checked={email} />
			</label>
		{/if}

		<div class="space-y-1.5">
			<label for="todo-notbefore" class="text-xs font-medium text-muted-foreground"
				>Don't show before</label
			>
			<Input id="todo-notbefore" type="datetime-local" bind:value={notBefore} />
			<p class="text-[11px] text-muted-foreground">
				Keep it off your recommendations until then (e.g. registration opens). It can still be P0
				the moment it does.
			</p>
		</div>

		<div class="flex justify-end gap-2 pt-1">
			<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Button onclick={save} disabled={!title.trim()}>{todo ? 'Save' : 'Add to-do'}</Button>
		</div>
	</div>
</ResponsiveModal>
