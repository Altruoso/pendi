<script lang="ts">
	import { toast } from 'svelte-sonner';
	import type { ExamPlan } from '@pendi/types';
	import type { GoalPreset } from '@pendi/presets';
	import * as Dialog from '@pendi/ui/dialog';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api.js';

	// The manual exam form — the real door (PRODUCT.md principle 7). Presets
	// only PREFILL it (catalogs go stale: dates shift, slots change, a
	// hundred other things); everything is reviewed before save and stays
	// editable after via the same dialog in edit mode.
	let {
		open = $bindable(false),
		preset = null,
		plan = null,
		onSaved
	}: {
		open?: boolean;
		/** Prefill source for CREATE mode — never committed as-is. */
		preset?: GoalPreset | null;
		/** Edit mode: patch this existing plan. */
		plan?: ExamPlan | null;
		onSaved: () => void;
	} = $props();

	let label = $state('');
	let examDate = $state('');
	let slotStart = $state('17:00');
	let slotEnd = $state('19:00');
	let durationMin = $state(60);
	let cadencePerWeek = $state(4);
	let busy = $state(false);

	// Re-seed on every open: plan (edit) > preset (prefill) > blank defaults.
	$effect(() => {
		if (!open) return;
		if (plan) {
			label = plan.label.replace(/ prep$/i, '');
			examDate = plan.examDate ?? '';
			slotStart = plan.config?.slots[0]?.start ?? '17:00';
			slotEnd = plan.config?.slots[0]?.end ?? '19:00';
			durationMin = plan.config?.durationMin ?? 60;
			cadencePerWeek = plan.config?.cadencePerWeek ?? 4;
		} else if (preset?.exam) {
			label = preset.label.replace(/ prep$/i, '');
			examDate = '';
			slotStart = preset.exam.slots[0]?.start ?? '17:00';
			slotEnd = preset.exam.slots[0]?.end ?? '19:00';
			durationMin = preset.durationMin;
			cadencePerWeek = preset.cadencePerWeek;
		} else {
			label = '';
			examDate = '';
			slotStart = '17:00';
			slotEnd = '19:00';
			durationMin = 60;
			cadencePerWeek = 4;
		}
	});

	async function save() {
		if (!label.trim() || busy) return;
		busy = true;
		try {
			if (plan) {
				await api.updateExamPlan(plan.id, {
					label: label.trim(),
					examDate: examDate || undefined,
					slotStart,
					slotEnd,
					durationMin,
					cadencePerWeek
				});
				toast.success('Updated — practice re-pinned to match.');
			} else {
				await api.createExamPlan({
					// The preset id rides along for provenance; every field below
					// is the user's reviewed value and wins regardless.
					examId: preset?.id,
					label: label.trim(),
					examDate: examDate || undefined,
					slotStart,
					slotEnd,
					durationMin,
					cadencePerWeek
				});
				toast.success(
					`${label.trim()} is a pursuit now — an obligation, with practice pinned to the sitting time.`
				);
			}
			open = false;
			onSaved();
		} catch {
			toast.error("Couldn't save the exam plan.");
		} finally {
			busy = false;
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title
				>{plan
					? `Edit ${plan.label.replace(/ prep$/i, '')}`
					: 'An exam or big deadline'}</Dialog.Title
			>
			<Dialog.Description>
				Becomes an obligation pursuit with practice pinned to the sitting time — counted under your
				ceiling, never out of your own time. Every field stays editable later.
			</Dialog.Description>
		</Dialog.Header>
		<div class="space-y-4">
			<div class="space-y-1">
				<Label for="exam-label">What is it?</Label>
				<Input
					id="exam-label"
					bind:value={label}
					placeholder="CAT · GRE · AWS SAA · thesis defense"
				/>
			</div>
			<div class="grid grid-cols-2 gap-3">
				<div class="space-y-1">
					<Label for="exam-date" class="text-xs">
						Date <span class="font-normal text-muted-foreground">(if known)</span>
					</Label>
					<Input id="exam-date" type="date" bind:value={examDate} />
				</div>
				<div class="space-y-1">
					<Label class="text-xs">Sitting window</Label>
					<div class="flex items-center gap-1.5">
						<Input type="time" bind:value={slotStart} class="min-w-0" />
						<span class="text-xs text-muted-foreground">–</span>
						<Input type="time" bind:value={slotEnd} class="min-w-0" />
					</div>
				</div>
			</div>
			<div class="grid grid-cols-2 gap-3">
				<div class="space-y-1">
					<Label for="exam-dur" class="text-xs">Practice length (min)</Label>
					<Input
						id="exam-dur"
						type="number"
						min="15"
						max="480"
						step="15"
						bind:value={durationMin}
					/>
				</div>
				<div class="space-y-1">
					<Label for="exam-cad" class="text-xs">Sessions per week</Label>
					<Input id="exam-cad" type="number" min="1" max="7" bind:value={cadencePerWeek} />
				</div>
			</div>
			<p class="text-xs text-muted-foreground">
				Practice trains at the sitting time — the brain performs best at the hour it has to perform. {plan
					? ''
					: 'Pendi reminds you to confirm the real slot when admit cards land.'}
			</p>
			<div class="flex justify-end gap-2">
				<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
				<Button type="button" disabled={busy || !label.trim()} onclick={save}>
					{busy ? 'Saving…' : plan ? 'Save changes' : 'Start the pursuit'}
				</Button>
			</div>
		</div>
	</Dialog.Content>
</Dialog.Root>
