<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile, Sex } from '@pendi/types';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Textarea } from '@pendi/ui/textarea';
	import * as Select from '@pendi/ui/select';
	import { Checkbox } from '@pendi/ui/checkbox';
	import AvatarField from './avatar-field.svelte';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	const SEX_LABEL: Record<Sex, string> = {
		female: 'Female',
		male: 'Male',
		other: 'Other',
		prefer_not_to_say: 'Prefer not to say'
	};
</script>

<AvatarField name={$formData.name} />

<div class="mt-6 grid gap-4 sm:grid-cols-2">
	<Form.Field {form} name="name">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>What should we call you?</Form.Label>
				<Input {...props} bind:value={$formData.name} placeholder="Your name" />
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<Form.Field {form} name="age">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Age</Form.Label>
				<Input {...props} type="number" min="13" max="120" bind:value={$formData.age} />
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<Form.Field {form} name="sex">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Sex</Form.Label>
				<Select.Root type="single" bind:value={$formData.sex} name={props.name}>
					<Select.Trigger {...props}>{SEX_LABEL[$formData.sex]}</Select.Trigger>
					<Select.Content>
						{#each Object.entries(SEX_LABEL) as [value, label] (value)}
							<Select.Item {value} {label} />
						{/each}
					</Select.Content>
				</Select.Root>
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<Form.Field {form} name="location.label">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Where are you?</Form.Label>
				<Input {...props} bind:value={$formData.location.label} placeholder="City or region" />
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<Form.Field {form} name="wake">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Usually wake at</Form.Label>
				<Input {...props} type="time" bind:value={$formData.wake} />
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<Form.Field {form} name="sleep">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Usually sleep at</Form.Label>
				<Input {...props} type="time" bind:value={$formData.sleep} />
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<Form.Field {form} name="bio" class="sm:col-span-2">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label
					>About your life right now <span class="text-muted-foreground">(optional)</span
					></Form.Label
				>
				<Textarea
					{...props}
					bind:value={$formData.bio}
					rows={2}
					maxlength={500}
					placeholder="Final-year med student · retired, two grandkids · running my own studio…"
				/>
			{/snippet}
		</Form.Control>
		<Form.Description>
			A line of context the AI reads so its reflections fit your situation — a light workday means
			something different to a student than to someone retired. Never judged, easy to clear.
		</Form.Description>
		<Form.FieldErrors />
	</Form.Field>
</div>

<!-- Cycle (opt-in) -->
<div class="mt-6 space-y-3 rounded-xl border p-4">
	{#if $formData.cycle}
		<Form.Field {form} name="cycle.enabled">
			<Form.Control>
				{#snippet children({ props })}
					<div class="flex items-center gap-2">
						<Checkbox {...props} bind:checked={$formData.cycle!.enabled} />
						<Form.Label class="font-medium">Tune my days to my cycle (optional)</Form.Label>
					</div>
				{/snippet}
			</Form.Control>
		</Form.Field>
		<p class="text-xs text-muted-foreground">
			If you menstruate, Pendi can gently lighten the load on lower-energy days. Entirely optional,
			private, and always overridable.
		</p>
		{#if $formData.cycle!.enabled}
			<div class="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
				<Form.Field {form} name="cycle.lastPeriodStart">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>First day of your last period</Form.Label>
							<Input {...props} type="date" bind:value={$formData.cycle!.lastPeriodStart} />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Form.Field {form} name="cycle.avgCycleLength">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Average cycle length (days)</Form.Label>
							<Input
								{...props}
								type="number"
								min="20"
								max="40"
								bind:value={$formData.cycle!.avgCycleLength}
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			</div>
		{/if}
	{/if}
</div>
