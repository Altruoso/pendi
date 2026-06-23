<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import { computeAge, MAX_AGE, MIN_AGE, type OnboardingProfile, type Sex } from '@pendi/types';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Textarea } from '@pendi/ui/textarea';
	import * as Select from '@pendi/ui/select';
	import { Checkbox } from '@pendi/ui/checkbox';
	import AvatarField from './avatar-field.svelte';
	import LocationField from './location-field.svelte';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	// Date of birth is the source of truth; bound the picker to plausible ages.
	const todayDate = today(getLocalTimeZone());
	const maxDob = todayDate.subtract({ years: MIN_AGE }).toString(); // youngest allowed
	const minDob = todayDate.subtract({ years: MAX_AGE }).toString(); // oldest allowed
	const derivedAge = $derived($formData.dob ? computeAge($formData.dob) : null);

	// Keep the (schema-required, engine-read) `age` a fresh mirror of `dob`, and
	// never let an empty date input persist as "" (which would fail the date type).
	$effect(() => {
		if ($formData.dob === '') {
			$formData.dob = undefined;
		} else if ($formData.dob) {
			const a = computeAge($formData.dob);
			if (a >= MIN_AGE && a <= MAX_AGE && $formData.age !== a) $formData.age = a;
		}
	});

	const SEX_LABEL: Record<Sex, string> = {
		female: 'Female',
		male: 'Male',
		other: 'Other',
		prefer_not_to_say: 'Prefer not to say'
	};

	// Social battery — a modifier, never a box. 'between' stores nothing.
	const PERSONALITY_LABEL: Record<string, string> = {
		introvert: 'Introvert — people time costs energy',
		between: 'Somewhere in between',
		extrovert: 'Extrovert — alone time costs energy'
	};
	const personalityValue = $derived($formData.personality ?? 'between');
	function setPersonality(v: string) {
		$formData.personality = v === 'introvert' || v === 'extrovert' ? v : undefined;
	}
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

	<Form.Field {form} name="dob">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Date of birth</Form.Label>
				<Input {...props} type="date" min={minDob} max={maxDob} bind:value={$formData.dob} />
			{/snippet}
		</Form.Control>
		<Form.Description>
			{#if derivedAge !== null}
				You're {derivedAge}. Pendi keeps this current as you grow older.
			{:else}
				Set your date of birth so Pendi keeps your age current.
			{/if}
		</Form.Description>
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

	<LocationField {form} />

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
