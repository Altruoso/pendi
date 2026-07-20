<script lang="ts">
	// The to-do editor — the same deadline + reminder + priority the to-dos/reminders
	// page sets, in a platform-aware ResponsiveModal (Dialog on desktop, Sheet on
	// phone). Used for BOTH a new to-do and editing an existing one; the widget passes
	// `todo` (null = new) and gets the form back through `onSave`, then routes it to
	// ctx.todos.add / ctx.todos.update. Priority is P0–P3 (0 = most important).
	// "Break it down" is the manual activation scaffold (docs/ATTENTION_STYLE.md):
	// subtask checklist + a tiny first step + an if-then plan. AI may only prefill
	// these same fields; the user's edit always wins.
	import type { TaskAppeal, Todo } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { ChevronDown, ListTree, X } from '@lucide/svelte';

	type SubtaskDraft = { id?: string; title: string; done: boolean };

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
				/** `null` = the user CLEARED the time. Distinct from absent, which
				 *  means unchanged: sending undefined for a cleared field left the
				 *  reminder standing and it fired anyway. */
				remindAt?: string | null;
				priority: number;
				notBefore?: string;
				emailReminder: boolean;
				firstStep?: string;
				ifThen?: string;
				subtasks?: SubtaskDraft[];
				appeal?: TaskAppeal;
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
	let firstStep = $state('');
	let ifThen = $state('');
	let subtasks = $state<SubtaskDraft[]>([]);
	let appeal = $state<TaskAppeal | undefined>(undefined);
	let newStep = $state('');
	let breakdownOpen = $state(false);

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
		firstStep = todo?.firstStep ?? '';
		ifThen = todo?.ifThen ?? '';
		subtasks = (todo?.subtasks ?? []).map((s) => ({ ...s }));
		appeal = todo?.appeal;
		newStep = '';
		// The scaffold starts folded (plain block first, upgrade second) but opens
		// itself when this to-do already carries one.
		breakdownOpen = Boolean(todo?.firstStep || todo?.ifThen || todo?.subtasks?.length);
	});

	function addStep() {
		const t = newStep.trim();
		if (!t || subtasks.length >= 20) return;
		subtasks = [...subtasks, { title: t, done: false }];
		newStep = '';
	}
	function removeStep(i: number) {
		subtasks = subtasks.filter((_, idx) => idx !== i);
	}

	function save() {
		const t = title.trim();
		if (!t) return;
		const steps = subtasks.map((s) => ({ ...s, title: s.title.trim() })).filter((s) => s.title);
		onSave(
			{
				title: t,
				deadline: deadline || undefined,
				// Editing an existing to-do with the field emptied is an explicit
				// clear; on a NEW to-do there is nothing to clear, so leave it absent.
				remindAt: remindAt ? new Date(remindAt).toISOString() : todo ? null : undefined,
				priority,
				notBefore: notBefore ? new Date(notBefore).toISOString() : undefined,
				emailReminder: email,
				firstStep: firstStep.trim() || undefined,
				ifThen: ifThen.trim() || undefined,
				subtasks: steps.length ? steps : undefined,
				appeal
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

		<div class="space-y-1.5">
			<span class="text-xs font-medium text-muted-foreground">How is it for you? (optional)</span>
			<div class="flex gap-1.5">
				{#each [{ v: 'dread', l: 'Not my thing' }, { v: 'love', l: 'Love it' }] as a (a.v)}
					{@const on = appeal === a.v}
					<button
						type="button"
						aria-pressed={on}
						class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
							? 'border-primary/50 bg-primary/10 font-medium'
							: 'text-muted-foreground hover:bg-muted'}"
						onclick={() => (appeal = on ? undefined : (a.v as TaskAppeal))}
					>
						{a.l}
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

		<!-- Break it down: the manual activation scaffold. Folded by default so a
		     quick to-do stays quick; opens itself when one already exists. -->
		<Collapsible.Root bind:open={breakdownOpen}>
			<Collapsible.Trigger
				class="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted/60"
			>
				<ListTree class="size-4 text-muted-foreground" />
				<span class="flex-1 text-left">
					Break it down
					{#if !breakdownOpen && (subtasks.length || firstStep || ifThen)}
						<span class="text-muted-foreground">
							· {subtasks.length
								? `${subtasks.filter((s) => s.done).length}/${subtasks.length}`
								: 'set'}
						</span>
					{:else if !breakdownOpen}
						<span class="font-normal text-muted-foreground">(optional)</span>
					{/if}
				</span>
				<ChevronDown
					class="size-4 text-muted-foreground transition-transform {breakdownOpen
						? 'rotate-180'
						: ''}"
				/>
			</Collapsible.Trigger>
			<Collapsible.Content>
				<div class="space-y-4 pt-3">
					{#if subtasks.length}
						<ul class="space-y-1.5">
							{#each subtasks as s, i (s.id ?? `draft-${i}`)}
								<li class="flex items-center gap-2">
									<Checkbox
										checked={s.done}
										onCheckedChange={(v) => (subtasks[i] = { ...s, done: Boolean(v) })}
										aria-label={`Done: ${s.title}`}
									/>
									<Input
										bind:value={subtasks[i].title}
										class="h-8 flex-1"
										aria-label={`Step ${i + 1}`}
									/>
									<Button
										variant="ghost"
										size="icon"
										class="size-8 shrink-0"
										aria-label={`Remove ${s.title}`}
										onclick={() => removeStep(i)}
									>
										<X class="size-3.5" />
									</Button>
								</li>
							{/each}
						</ul>
					{/if}
					{#if subtasks.length < 20}
						<div class="flex gap-2">
							<Input
								bind:value={newStep}
								placeholder="A small, doable step"
								class="h-8 flex-1"
								onkeydown={(e: KeyboardEvent) => {
									if (e.key === 'Enter') {
										e.preventDefault();
										addStep();
									}
								}}
							/>
							<Button
								variant="outline"
								size="sm"
								class="h-8"
								aria-label="Add step"
								disabled={!newStep.trim()}
								onclick={addStep}
							>
								Add
							</Button>
						</div>
					{/if}

					<div class="space-y-1.5">
						<label for="todo-first-step" class="text-xs font-medium text-muted-foreground"
							>The first two minutes</label
						>
						<Input
							id="todo-first-step"
							bind:value={firstStep}
							maxlength={200}
							placeholder="Open the doc and write one sentence"
						/>
					</div>

					<div class="space-y-1.5">
						<label for="todo-if-then" class="text-xs font-medium text-muted-foreground"
							>When ___, I will ___</label
						>
						<Input
							id="todo-if-then"
							bind:value={ifThen}
							maxlength={240}
							placeholder="When I finish lunch, I will open the file"
						/>
						<p class="text-[11px] text-muted-foreground">
							Tie the start to a moment you'll actually notice: a time, a place, or the thing you do
							right before.
						</p>
					</div>
				</div>
			</Collapsible.Content>
		</Collapsible.Root>

		<div class="flex justify-end gap-2 pt-1">
			<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Button onclick={save} disabled={!title.trim()}>{todo ? 'Save' : 'Add to-do'}</Button>
		</div>
	</div>
</ResponsiveModal>
