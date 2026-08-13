<script lang="ts">
	// The to-do editor — the same deadline + reminder + priority the to-dos/reminders
	// page sets, in a platform-aware ResponsiveModal (Dialog on desktop, Sheet on
	// phone). Used for BOTH a new to-do and editing an existing one; the widget passes
	// `todo` (null = new) and gets the form back through `onSave`, then routes it to
	// ctx.todos.add / ctx.todos.update. Priority is P0–P3 (0 = most important).
	// "Break it down" is the manual activation scaffold (docs/ATTENTION_STYLE.md):
	// subtask checklist + a tiny first step + an if-then plan. AI may only prefill
	// these same fields; the user's edit always wins.
	//
	// WHERE THE FORM LIVES, AND WHY IT IS HERE. The widget owns the WRITE
	// (`ctx.todos.add` / `ctx.todos.update`) but this component owns every input,
	// and both to-do ports return `void` — so a parent-side form could learn
	// nothing a child-side one can't, while costing the fields their form. So the
	// superForm sits with the fields: it validates against `TodoForm` (composed
	// from the same request DTOs the API enforces) and hands the widget a checked
	// draft. A step longer than the 200 the server allows is now said here, on
	// the step, instead of vanishing into a fire-and-forget save.
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import type { TaskAppeal, Todo } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Collapsible from '@pendi/ui/collapsible';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Textarea } from '@pendi/ui/textarea';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { ChevronDown, ListTree, NotepadText, X } from '@lucide/svelte';
	import {
		TodoForm,
		emptied,
		isoFromLocalDateTime,
		localDateTimeOf,
		offersEmailReminder,
		todoDraft,
		todoFormError,
		todoFormSeed,
		type TodoDraft
	} from './todo-form.js';

	let {
		open = $bindable(false),
		todo = null,
		onSave
	}: {
		open?: boolean;
		todo?: Todo | null;
		/** A draft that has already passed the same schema the API enforces. */
		onSave: (data: TodoDraft, existing: Todo | null) => void;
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

	const form = superForm(defaults(todoFormSeed(null), zod4(TodoForm)), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(TodoForm, { error: todoFormError }),
		onUpdate({ form: f }) {
			if (!f.valid) return;
			onSave(todoDraft(f.data, !!todo), todo);
			open = false;
		}
	});
	const { form: formData, errors, enhance, submitting, reset } = form;

	const steps = $derived($formData.subtasks);
	let newStep = $state('');
	let breakdownOpen = $state(false);
	let notesOpen = $state(false);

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
		reset({ data: todoFormSeed(todo) });
		newStep = '';
		// The scaffold starts folded (plain block first, upgrade second) but opens
		// itself when this to-do already carries one. Notes follow the same rule:
		// folded is not hidden if the fold opens on the to-dos that have something
		// behind it, and a note nobody can see is a note nobody will edit.
		breakdownOpen = Boolean(todo?.firstStep || todo?.ifThen || todo?.subtasks?.length);
		notesOpen = Boolean(todo?.notes);
	});

	function addStep() {
		const t = newStep.trim();
		if (!t || steps.length >= 20) return;
		$formData.subtasks = [...steps, { title: t, done: false }];
		newStep = '';
	}
	function removeStep(i: number) {
		$formData.subtasks = steps.filter((_, idx) => idx !== i);
	}
</script>

<ResponsiveModal
	bind:open
	title={todo ? 'Edit to-do' : 'New to-do'}
	description="Set a deadline, a reminder, and a priority. P0 is most important."
>
	<form method="POST" use:enhance class="space-y-4">
		<Form.Field {form} name="title" class="space-y-1.5">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="text-xs font-medium text-muted-foreground">
						What needs doing
					</Form.Label>
					<Input {...props} bind:value={$formData.title} placeholder="Register for CAT" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors class="text-xs" />
		</Form.Field>

		<Form.Field {form} name="priority" class="space-y-1.5">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="text-xs font-medium text-muted-foreground">Priority</Form.Label>
					<div class="flex gap-1.5" {...props}>
						{#each PRIORITIES as op (op.p)}
							<button
								type="button"
								data-on={$formData.priority === op.p}
								aria-pressed={$formData.priority === op.p}
								class={`flex-1 rounded-lg border py-1.5 text-center text-sm font-medium transition-colors hover:bg-muted/60 ${op.cls}`}
								onclick={() => ($formData.priority = op.p)}
							>
								{op.label}
								<span class="block text-[10px] font-normal opacity-80">{op.hint}</span>
							</button>
						{/each}
					</div>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors class="text-xs" />
		</Form.Field>

		<Form.Field {form} name="appeal" class="space-y-1.5">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="text-xs font-medium text-muted-foreground">
						How is it for you? (optional)
					</Form.Label>
					<div class="flex gap-1.5" {...props}>
						{#each [{ v: 'dread', l: 'Not my thing' }, { v: 'love', l: 'Love it' }] as a (a.v)}
							{@const on = $formData.appeal === a.v}
							<button
								type="button"
								aria-pressed={on}
								class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
									? 'border-primary/50 bg-primary/10 font-medium'
									: 'text-muted-foreground hover:bg-muted'}"
								onclick={() => ($formData.appeal = on ? undefined : (a.v as TaskAppeal))}
							>
								{a.l}
							</button>
						{/each}
					</div>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors class="text-xs" />
		</Form.Field>

		<div class="grid grid-cols-2 gap-3">
			<Form.Field {form} name="deadline" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs font-medium text-muted-foreground">Deadline</Form.Label>
						<!-- Emptying this on an EXISTING to-do is `null`, which takes the
						     deadline off; on a new one there is nothing to take off, so it
						     stays absent. `|| undefined` said "unchanged" for both, so the
						     date somebody deleted came straight back. -->
						<Input
							{...props}
							type="date"
							bind:value={
								() => $formData.deadline ?? '', (v) => ($formData.deadline = emptied(v, !!todo))
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors class="text-xs" />
			</Form.Field>
			<Form.Field {form} name="remindAt" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs font-medium text-muted-foreground">Remind me</Form.Label>
						<!-- The box speaks wall clock and the wire speaks instants, so both
						     directions go through the pair in `todo-form.ts` rather than one
						     of them slicing. Emptying this on an EXISTING to-do is `null`,
						     which removes the reminder. On a new one there is nothing to
						     remove, so it stays absent — different statements on the wire. -->
						<Input
							{...props}
							type="datetime-local"
							bind:value={
								() => localDateTimeOf($formData.remindAt),
								(v) => ($formData.remindAt = emptied(isoFromLocalDateTime(v), !!todo))
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors class="text-xs" />
			</Form.Field>
			<!-- The estimate sits HERE, in the open, beside the deadline and the
			     reminder rather than behind a fold: it is the same family (when, and
			     how much of you it wants), and it is the one field on this form that
			     changes what Pendi DOES — the plate offers "find me a slot before
			     Friday for this (~30 min)" off the back of it, and the engine weighs
			     what fits. A field the planner reads should not need finding. -->
			<Form.Field {form} name="estimatedMin" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs font-medium text-muted-foreground">
							How long? (minutes)
						</Form.Label>
						<!-- No `min`/`max`/`step`: the browser enforces those with a hard stop
						     and a tooltip in its own voice, and 5–480 is the schema's to say.
						     The shared Input coerces an emptied box to `undefined`, which
						     `emptied` then turns into the clear an edit means by it. -->
						<Input
							{...props}
							type="number"
							inputmode="numeric"
							placeholder="30"
							bind:value={
								() => $formData.estimatedMin ?? undefined,
								(v) => ($formData.estimatedMin = emptied(v, !!todo))
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors class="text-xs" />
			</Form.Field>
		</div>

		<!-- Only where the answer travels ({@link offersEmailReminder}): the update
		     port carries no email flag, so on an EDIT this switch used to take a
		     person's answer and drop it at save. -->
		{#if offersEmailReminder($formData, !!todo)}
			<label class="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
				<span>Also email me</span>
				<Switch bind:checked={$formData.emailReminder} />
			</label>
		{/if}

		<Form.Field {form} name="notBefore" class="space-y-1.5">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="text-xs font-medium text-muted-foreground">
						Don't show before
					</Form.Label>
					<!-- Emptying the gate on an EXISTING to-do lets the item come back now,
					     which is a `null` and not an absent key. -->
					<Input
						{...props}
						type="datetime-local"
						bind:value={
							() => localDateTimeOf($formData.notBefore),
							(v) => ($formData.notBefore = emptied(isoFromLocalDateTime(v), !!todo))
						}
					/>
				{/snippet}
			</Form.Control>
			<Form.Description class="text-[11px] text-muted-foreground">
				Keep it off your recommendations until then (e.g. registration opens). It can still be P0
				the moment it does.
			</Form.Description>
			<Form.FieldErrors class="text-xs" />
		</Form.Field>

		<!-- Break it down: the manual activation scaffold. Folded by default so a
		     quick to-do stays quick; opens itself when one already exists. -->
		<Collapsible.Root bind:open={breakdownOpen}>
			<Collapsible.Trigger
				class="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted/60"
			>
				<ListTree class="size-4 text-muted-foreground" />
				<span class="flex-1 text-left">
					Break it down
					{#if !breakdownOpen && (steps.length || $formData.firstStep || $formData.ifThen)}
						<span class="text-muted-foreground">
							· {steps.length ? `${steps.filter((s) => s.done).length}/${steps.length}` : 'set'}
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
					{#if steps.length}
						<ul class="space-y-1.5">
							{#each steps as s, i (s.id ?? `draft-${i}`)}
								<li class="flex items-center gap-2">
									<Checkbox
										checked={s.done}
										onCheckedChange={(v) => ($formData.subtasks[i].done = Boolean(v))}
										aria-label={`Done: ${s.title}`}
									/>
									<Input
										bind:value={$formData.subtasks[i].title}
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
								{#if $errors.subtasks?.[i]?.title?.length}
									<li class="text-xs text-destructive">{$errors.subtasks[i].title?.[0]}</li>
								{/if}
							{/each}
						</ul>
						{#if $errors.subtasks?._errors?.length}
							<p class="text-xs text-destructive">{$errors.subtasks._errors[0]}</p>
						{/if}
					{/if}
					{#if steps.length < 20}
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

					<Form.Field {form} name="firstStep" class="space-y-1.5">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label class="text-xs font-medium text-muted-foreground">
									The first two minutes
								</Form.Label>
								<!-- No `maxlength`: a pasted paragraph that the browser silently
								     truncates is the same silent repair as a clamped number. The
								     schema's own limit says so instead. -->
								<Input
									{...props}
									bind:value={$formData.firstStep}
									placeholder="Open the doc and write one sentence"
								/>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors class="text-xs" />
					</Form.Field>

					<Form.Field {form} name="ifThen" class="space-y-1.5">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label class="text-xs font-medium text-muted-foreground">
									When ___, I will ___
								</Form.Label>
								<Input
									{...props}
									bind:value={$formData.ifThen}
									placeholder="When I finish lunch, I will open the file"
								/>
							{/snippet}
						</Form.Control>
						<Form.Description class="text-[11px] text-muted-foreground">
							Tie the start to a moment you'll actually notice: a time, a place, or the thing you do
							right before.
						</Form.Description>
						<Form.FieldErrors class="text-xs" />
					</Form.Field>
				</div>
			</Collapsible.Content>
		</Collapsible.Root>

		<!-- Notes: the long tail, and the tallest control on the form, so it folds
		     (DESIGN.md — group a tall modal's controls rather than letting it scroll
		     into a wall) beside "Break it down" rather than above the buttons as a
		     third of the page. It is a disclosure and not a hiding place: the trigger
		     says "· written" when there is something behind it, and the fold opens
		     itself on any to-do that already has notes. -->
		<Collapsible.Root bind:open={notesOpen}>
			<Collapsible.Trigger
				class="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted/60"
			>
				<NotepadText class="size-4 text-muted-foreground" />
				<span class="flex-1 text-left">
					Notes
					{#if !notesOpen && $formData.notes?.trim()}
						<span class="text-muted-foreground">· written</span>
					{:else if !notesOpen}
						<span class="font-normal text-muted-foreground">(optional)</span>
					{/if}
				</span>
				<ChevronDown
					class="size-4 text-muted-foreground transition-transform {notesOpen ? 'rotate-180' : ''}"
				/>
			</Collapsible.Trigger>
			<Collapsible.Content>
				<div class="pt-3">
					<Form.Field {form} name="notes" class="space-y-1.5">
						<Form.Control>
							{#snippet children({ props })}
								<!-- The trigger a line above already says "Notes"; saying it twice
								     is chrome, so the label is for assistive tech only. -->
								<Form.Label class="sr-only">Notes</Form.Label>
								<!-- No `maxlength` (the house rule, and the schema sets no limit
								     here anyway): a hard stop is invisible while typing and
								     truncates a paste in silence. Emptied on an EDIT is a clear. -->
								<Textarea
									{...props}
									rows={3}
									placeholder="Anything you'll want in front of you when you start"
									bind:value={
										() => $formData.notes ?? '', (v) => ($formData.notes = emptied(v, !!todo))
									}
								/>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors class="text-xs" />
					</Form.Field>
				</div>
			</Collapsible.Content>
		</Collapsible.Root>

		<div class="flex justify-end gap-2 pt-1">
			<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Form.Button disabled={$submitting}>{todo ? 'Save' : 'Add to-do'}</Form.Button>
		</div>
	</form>
</ResponsiveModal>
