<script lang="ts">
	// The day-shaping personal fields, lifted out of personal-fields.svelte so
	// they can live in Life > You (where Pendi can also fill them from chat).
	// Identity (avatar/name/dob/sex/location/cycle) stays in personal-fields.
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Textarea } from '@pendi/ui/textarea';
	import * as Select from '@pendi/ui/select';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	// Social battery — a modifier, never a box. 'between' stores nothing.
	const PERSONALITY_LABEL: Record<string, string> = {
		introvert: 'Introvert, people time costs energy',
		between: 'Somewhere in between',
		extrovert: 'Extrovert, alone time costs energy'
	};
	const personalityValue = $derived($formData.personality ?? 'between');
	function setPersonality(v: string) {
		$formData.personality = v === 'introvert' || v === 'extrovert' ? v : undefined;
	}
</script>

<div class="grid gap-5 sm:grid-cols-2">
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

	<Form.Field {form} name="personality" class="sm:col-span-2">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Social battery <span class="text-muted-foreground">(optional)</span></Form.Label
				>
				<Select.Root
					type="single"
					value={personalityValue}
					onValueChange={setPersonality}
					name={props.name}
				>
					<Select.Trigger {...props}>{PERSONALITY_LABEL[personalityValue]}</Select.Trigger>
					<Select.Content>
						{#each Object.entries(PERSONALITY_LABEL) as [value, label] (value)}
							<Select.Item {value} {label} />
						{/each}
					</Select.Content>
				</Select.Root>
			{/snippet}
		</Form.Control>
		<Form.Description>
			Decides which hours Pendi invites you to log on the Balance page: introverts log the social
			time they spent (the deliberate effort), extroverts log the solo time they carved out. Either
			way, nothing is judged.
		</Form.Description>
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
			A line of context the AI reads so its reflections fit your situation. A light workday means
			something different to a student than to someone retired. Never judged, easy to clear.
		</Form.Description>
		<Form.FieldErrors />
	</Form.Field>
</div>
