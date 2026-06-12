<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { Todo } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { ChevronDown, ChevronUp, Plus, Timer, Trash2, ListTodo } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import Pomodoro from './pomodoro.svelte';

	let todos = $state<Todo[]>([]);
	let openList = $state(true);
	let draft = $state('');
	let focusCount = $state(0);
	let pomoOpen = $state(false);
	let pomoTodo = $state<Todo | null>(null);

	const open = $derived(todos.filter((t) => t.status === 'open'));
	const today = new Date().toISOString().slice(0, 10);

	async function load() {
		try {
			todos = await api.getTodos();
			const sessions = await api.getFocusSessions();
			focusCount = sessions.reduce((n, s) => n + s.completedIntervals, 0);
		} catch {
			/* card is non-critical */
		}
	}

	async function add() {
		const title = draft.trim();
		if (!title) return;
		draft = '';
		try {
			const t = await api.createTodo({ title, emailReminder: false });
			todos = [t, ...todos];
		} catch {
			toast.error("Couldn't add that.");
		}
	}

	async function toggle(t: Todo, done: boolean) {
		todos = todos.map((x) => (x.id === t.id ? { ...x, status: done ? 'done' : 'open' } : x));
		try {
			await api.updateTodo(t.id, { status: done ? 'done' : 'open' });
		} catch {
			toast.error("Couldn't update that.");
			await load();
		}
	}

	async function remove(t: Todo) {
		todos = todos.filter((x) => x.id !== t.id);
		try {
			await api.deleteTodo(t.id);
		} catch {
			toast.error("Couldn't delete that.");
			await load();
		}
	}

	function startPomo(t: Todo | null) {
		pomoTodo = t;
		pomoOpen = true;
	}

	const deadlineChip = (d?: string) => {
		if (!d) return null;
		if (d < today) return { label: 'overdue', cls: 'bg-destructive/10 text-destructive' };
		if (d === today) return { label: 'today', cls: 'bg-primary/10 text-primary' };
		return { label: d.slice(5), cls: 'bg-muted text-muted-foreground' };
	};

	onMount(load);
</script>

<section class="mb-5 rounded-xl border">
	<button
		type="button"
		class="flex w-full items-center gap-2 px-4 py-3 text-left"
		onclick={() => (openList = !openList)}
	>
		<ListTodo class="size-4 text-muted-foreground" />
		<span class="text-sm font-medium">On your plate</span>
		{#if open.length}
			<span class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
				>{open.length}</span
			>
		{/if}
		<span class="ml-auto flex items-center gap-3">
			{#if focusCount > 0}
				<span class="text-xs text-muted-foreground">🍅 {focusCount} today</span>
			{/if}
			<Button
				variant="ghost"
				size="sm"
				class="h-7 gap-1 px-2 text-xs"
				onclick={(e: MouseEvent) => {
					e.stopPropagation();
					startPomo(null);
				}}
			>
				<Timer class="size-3.5" /> Focus
			</Button>
			{#if openList}<ChevronUp class="size-4 text-muted-foreground" />{:else}<ChevronDown
					class="size-4 text-muted-foreground"
				/>{/if}
		</span>
	</button>

	{#if openList}
		<div class="space-y-2.5 border-t px-4 py-3">
			<div class="flex gap-2">
				<Input
					bind:value={draft}
					placeholder="Add a to-do — register for CAT, mail the form…"
					class="h-9"
					onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
				/>
				<Button
					variant="outline"
					size="icon"
					class="size-9 shrink-0"
					onclick={add}
					aria-label="Add to-do"
				>
					<Plus class="size-4" />
				</Button>
			</div>

			{#if todos.length}
				<ul class="space-y-1">
					{#each todos.slice(0, 8) as t (t.id)}
						{@const chip = deadlineChip(t.deadline)}
						<li class="group flex min-h-9 items-center gap-2.5 rounded-lg px-1 hover:bg-muted/40">
							<Checkbox
								checked={t.status === 'done'}
								onCheckedChange={(v) => toggle(t, v === true)}
								aria-label="Mark {t.title} {t.status === 'open' ? 'done' : 'open'}"
							/>
							<span
								class={`min-w-0 flex-1 truncate text-sm ${t.status === 'done' ? 'text-muted-foreground line-through' : ''}`}
							>
								{t.title}
							</span>
							{#if chip && t.status === 'open'}
								<span class={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${chip.cls}`}>
									{chip.label}
								</span>
							{/if}
							{#if t.status === 'open'}
								<button
									type="button"
									class="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-primary"
									title="Start a focus session"
									aria-label="Start a focus session on {t.title}"
									onclick={() => startPomo(t)}
								>
									<Timer class="size-3.5" />
								</button>
							{/if}
							<button
								type="button"
								class="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
								title="Delete"
								aria-label="Delete {t.title}"
								onclick={() => remove(t)}
							>
								<Trash2 class="size-3.5" />
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="px-1 text-xs text-muted-foreground">
					Deadlines, errands, the small stuff — get it out of your head.
				</p>
			{/if}
		</div>
	{/if}
</section>

<Pomodoro bind:open={pomoOpen} todoId={pomoTodo?.id} title={pomoTodo?.title} onrecorded={load} />
