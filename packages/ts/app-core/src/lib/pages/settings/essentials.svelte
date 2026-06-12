<script lang="ts">
	import { OnboardingProfile } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import { getSettingsCtx } from '$lib/components/settings/context.js';

	const ctx = getSettingsCtx();
	const form = superForm(defaults(ctx.profile, zod4(OnboardingProfile)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile),
		async onUpdate({ form: f }) {
			if (f.valid) await ctx.save(f.data);
		}
	});
	const { form: formData, enhance, submitting } = form;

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

<h1 class="mb-2 font-display text-2xl font-semibold tracking-tight">Essentials</h1>
<p class="mb-6 text-sm text-muted-foreground">
	The daily anchors Pendi plans around. Set the times you actually eat — or leave one blank and
	Pendi places it from your wake and sleep rhythm.
</p>

<form method="POST" use:enhance class="space-y-6">
	<div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
		{#each MEALS as meal (meal.key)}
			{@const skipped = $formData.essentials[meal.skipKey] === true}
			<div class="space-y-2.5">
				<Form.Field {form} name={meal.name}>
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class={skipped ? 'text-muted-foreground' : ''}>{meal.label}</Form.Label>
							<Input
								{...props}
								type="time"
								disabled={skipped}
								bind:value={$formData.essentials[meal.key]}
							/>
						{/snippet}
					</Form.Control>
					<Form.Description>
						{skipped ? 'Not scheduled — the time stays free.' : meal.hint}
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
	<Form.Button disabled={$submitting} class="w-full sm:w-auto">
		{$submitting ? 'Saving…' : 'Save changes'}
	</Form.Button>
</form>
