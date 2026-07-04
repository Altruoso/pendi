<script lang="ts">
	// The meal-anchor field group, extracted from the old settings/essentials
	// page so it can live in Life > You and autosave through the shared form.
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	const MEALS = [
		{
			name: 'essentials.breakfast' as const,
			key: 'breakfast' as const,
			skipKey: 'skipBreakfast' as const,
			label: 'Breakfast',
			hint: 'Auto: about an hour after you wake.'
		},
		{
			name: 'essentials.lunch' as const,
			key: 'lunch' as const,
			skipKey: 'skipLunch' as const,
			label: 'Lunch',
			hint: 'Auto: midday, after the morning settles.'
		},
		{
			name: 'essentials.dinner' as const,
			key: 'dinner' as const,
			skipKey: 'skipDinner' as const,
			label: 'Dinner',
			hint: 'Auto: ~3 hours before sleep, protecting wind-down.'
		}
	];
</script>

<div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
	{#each MEALS as meal (meal.key)}
		{@const skipped = $formData.essentials[meal.skipKey] === true}
		<div class="space-y-4 rounded-xl border p-4">
			<Form.Field {form} name={meal.name}>
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class={skipped ? 'text-muted-foreground' : ''}>{meal.label}</Form.Label>
						<Input
							{...props}
							type="time"
							class="h-9 w-full"
							disabled={skipped}
							bind:value={$formData.essentials[meal.key]}
						/>
					{/snippet}
				</Form.Control>
				<Form.Description>
					{skipped ? 'Not scheduled; the time stays free.' : meal.hint}
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
			<div class="flex items-center gap-2">
				<Switch
					id="skip-{meal.key}"
					checked={skipped}
					onCheckedChange={(v) => ($formData.essentials[meal.skipKey] = v)}
				/>
				<Label for="skip-{meal.key}" class="text-xs text-muted-foreground">
					I skip this meal
				</Label>
			</div>
		</div>
	{/each}
</div>
