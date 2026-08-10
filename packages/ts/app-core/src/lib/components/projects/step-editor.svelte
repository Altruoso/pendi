<script lang="ts">
	/**
	 * Add/edit one project step (docs/PROJECTS.md) — the manual form the
	 * add_project_steps chat tool mirrors. Effort is a three-point estimate:
	 * the likely figure anchors, and an optional range feeds the buffer and
	 * the finish forecast. Dependencies are picked from the sibling steps;
	 * the server rejects cycles at the door.
	 */
	import { CreateProjectStepRequest, type ProjectStep, type TaskAppeal } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { toast } from 'svelte-sonner';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Collapsible from '@pendi/ui/collapsible';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import DateField from '@pendi/ui/date-field';
	import Stepper from '@pendi/ui/stepper';
	import { Textarea } from '@pendi/ui/textarea';
	import { ChevronDown } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { EDITOR_ERROR } from './editor-copy.js';

	let {
		open = $bindable(false),
		projectId,
		step = null,
		siblings = [],
		onSaved
	}: {
		open?: boolean;
		projectId: string;
		/** null = new step; a step = edit. */
		step?: ProjectStep | null;
		/** The project's other steps (dependency candidates). */
		siblings?: ProjectStep[];
		onSaved: () => void;
	} = $props();

	function seed() {
		return {
			title: step?.title ?? '',
			note: step?.note,
			dependsOn: step?.dependsOn ?? [],
			estimateMin: step?.estimateMin,
			optimisticMin: step?.optimisticMin,
			pessimisticMin: step?.pessimisticMin,
			targetDate: step?.targetDate,
			notBefore: step?.notBefore,
			appeal: step?.appeal,
			requiredSkill: step?.requiredSkill,
			order: step?.order
		};
	}

	const form = superForm(defaults(seed(), zod4(CreateProjectStepRequest)), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(CreateProjectStepRequest),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				if (step) {
					await api.updateProjectStep(projectId, step.id, {
						title: f.data.title,
						note: f.data.note ?? null,
						dependsOn: f.data.dependsOn,
						estimateMin: f.data.estimateMin ?? null,
						optimisticMin: f.data.optimisticMin ?? null,
						pessimisticMin: f.data.pessimisticMin ?? null,
						targetDate: f.data.targetDate ?? null,
						notBefore: f.data.notBefore ?? null,
						appeal: f.data.appeal ?? null
					});
				} else {
					await api.addProjectStep(projectId, f.data);
				}
				onSaved();
				open = false;
			} catch (e) {
				// One sentence, same reasoning as the project editor. The old description
				// guessed the reason ("Check it doesn't depend on itself through others")
				// for every failure, network drops included; the API states it itself now
				// — "Those dependencies would loop back on themselves, so nothing could
				// ever start. Try pointing them one way." — and `errorMessage` surfaces
				// that while refusing the wire text the slot used to carry.
				toast.error(errorMessage(e, EDITOR_ERROR.saveStep));
			}
		}
	});
	const { form: formData, enhance, submitting, reset } = form;

	let rangeOpen = $state(false);
	let seededFor: string | null = null;
	$effect(() => {
		if (!open) {
			seededFor = null;
			return;
		}
		const key = step?.id ?? '__new__';
		if (seededFor === key) return;
		seededFor = key;
		reset({ data: seed() });
		rangeOpen = Boolean(step?.optimisticMin || step?.pessimisticMin);
	});

	// Dependency candidates: every sibling except the step being edited.
	const candidates = $derived(siblings.filter((s) => s.id !== step?.id));
	function toggleDep(id: string) {
		const cur = $formData.dependsOn ?? [];
		$formData.dependsOn = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
	}
</script>

<ResponsiveModal
	bind:open
	title={step ? 'Edit step' : 'New step'}
	description="Small enough to schedule, big enough to matter."
	contentClass="sm:max-w-md"
>
	<form method="POST" use:enhance class="space-y-4">
		<Form.Field {form} name="title">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>The step</Form.Label>
					<Input
						{...props}
						bind:value={$formData.title}
						placeholder="Draft the outline, wire the login flow…"
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<div class="grid grid-cols-2 gap-3">
			<Form.Field {form} name="estimateMin">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Likely effort (minutes)</Form.Label>
						<Stepper
							id={props.id}
							name={props.name}
							min={5}
							max={4800}
							step={5}
							suffix="min"
							bind:value={
								() => $formData.estimateMin,
								(v) =>
									($formData.estimateMin =
										typeof v === 'number' && Number.isFinite(v) ? v : undefined)
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field {form} name="targetDate">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Done by <span class="text-muted-foreground">(optional)</span>
						</Form.Label>
						<DateField {...props} bind:value={$formData.targetDate} />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field {form} name="notBefore">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Not before <span class="text-muted-foreground">(optional)</span>
						</Form.Label>
						<DateField {...props} bind:value={$formData.notBefore} />
					{/snippet}
				</Form.Control>
				<Form.Description>
					Holds the start until this date — dragging the bar on the timeline sets it too.
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
		</div>

		<!-- The optional three-point range: honesty about spread, not homework. -->
		<Collapsible.Root bind:open={rangeOpen}>
			<Collapsible.Trigger
				class="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted/60"
			>
				<span class="flex-1 text-left">
					If you're less sure, give a range
					<span class="font-normal text-muted-foreground">(optional)</span>
				</span>
				<ChevronDown
					class="size-4 text-muted-foreground transition-transform {rangeOpen ? 'rotate-180' : ''}"
				/>
			</Collapsible.Trigger>
			<Collapsible.Content>
				<div class="grid grid-cols-2 gap-3 pt-3">
					<Form.Field {form} name="optimisticMin">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label>If it goes well</Form.Label>
								<Stepper
									id={props.id}
									name={props.name}
									min={5}
									max={4800}
									step={5}
									suffix="min"
									bind:value={
										() => $formData.optimisticMin,
										(v) =>
											($formData.optimisticMin =
												typeof v === 'number' && Number.isFinite(v) ? v : undefined)
									}
								/>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors />
					</Form.Field>
					<Form.Field {form} name="pessimisticMin">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label>If it fights back</Form.Label>
								<Stepper
									id={props.id}
									name={props.name}
									min={5}
									max={9600}
									step={5}
									suffix="min"
									bind:value={
										() => $formData.pessimisticMin,
										(v) =>
											($formData.pessimisticMin =
												typeof v === 'number' && Number.isFinite(v) ? v : undefined)
									}
								/>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors />
					</Form.Field>
				</div>
				<p class="pt-2 text-[11px] text-muted-foreground">
					The spread feeds the project's buffer and the finish range; the padding pools there, never
					onto this step's dates.
				</p>
			</Collapsible.Content>
		</Collapsible.Root>

		<Form.Field {form} name="appeal">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>
						How is this step for you? <span class="text-muted-foreground">(optional)</span>
					</Form.Label>
					<div class="flex flex-wrap gap-1.5" {...props}>
						{#each [{ v: 'dread', l: 'Not my thing' }, { v: 'love', l: 'Love it' }] as a (a.v)}
							{@const on = $formData.appeal === a.v}
							<button
								type="button"
								class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
									? 'border-primary/50 bg-primary/10 font-medium'
									: 'text-muted-foreground hover:bg-muted'}"
								aria-pressed={on}
								onclick={() => ($formData.appeal = on ? undefined : (a.v as TaskAppeal))}
							>
								{a.l}
							</button>
						{/each}
					</div>
				{/snippet}
			</Form.Control>
			<Form.Description>
				A step that fights back gets a wider honest risk leg (it pools into the buffer); a step that
				absorbs you gets landing room when your stopping dial is on.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>

		{#if candidates.length}
			<Form.Field {form} name="dependsOn">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Waits on <span class="text-muted-foreground">(optional)</span>
						</Form.Label>
						<div class="flex flex-wrap gap-1.5" {...props}>
							{#each candidates as c (c.id)}
								{@const on = ($formData.dependsOn ?? []).includes(c.id)}
								<button
									type="button"
									class="max-w-full truncate rounded-full border px-2.5 py-1 text-xs transition-colors {on
										? 'border-primary/50 bg-primary/10 font-medium'
										: 'text-muted-foreground hover:bg-muted'}"
									aria-pressed={on}
									onclick={() => toggleDep(c.id)}
								>
									{c.title}
								</button>
							{/each}
						</div>
					{/snippet}
				</Form.Control>
				<Form.Description>This step won't schedule before these finish.</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
		{/if}

		<Form.Field {form} name="note">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>
						Notes <span class="text-muted-foreground">(optional)</span>
					</Form.Label>
					<!-- No `maxlength`: a hard stop is invisible while typing and silently
					     truncates a paste. `CreateProjectStepRequest.note` owns the bound,
					     the submit above refuses while the form is invalid, and the errors
					     below say so. -->
					<Textarea {...props} bind:value={$formData.note} rows={2} />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<div class="flex justify-end gap-2 pt-1">
			<Form.Button disabled={$submitting} class="w-full sm:w-auto">
				{$submitting ? 'Saving…' : step ? 'Save' : 'Add step'}
			</Form.Button>
		</div>
	</form>
</ResponsiveModal>
