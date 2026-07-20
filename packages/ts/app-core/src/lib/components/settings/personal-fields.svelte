<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import { computeAge, MAX_AGE, MIN_AGE, type OnboardingProfile, type Sex } from '@pendi/types';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import Slider from '@pendi/ui/slider';
	import DateField from '@pendi/ui/date-field';
	import * as Select from '@pendi/ui/select';
	import { Checkbox } from '@pendi/ui/checkbox';
	import AvatarField from './avatar-field.svelte';
	import LocationField from './location-field.svelte';

	// `only` scopes what renders: 'identity' (avatar/name/dob/sex/location all at
	// once, the settings layout), or the onboarding micro-steps' finer slices —
	// 'name', 'birth' (dob + sex), 'location' — one topic per screen, plus
	// 'cycle' (the opt-in block) for the optional extras. Settings omits `only`
	// and keeps everything inline. `avatar` hides the photo uploader where
	// there's no account to upload to yet (the build-first guest flow).
	let {
		form,
		only,
		avatar = true
	}: {
		form: SuperForm<OnboardingProfile>;
		only?: 'identity' | 'name' | 'birth' | 'location' | 'cycle';
		avatar?: boolean;
	} = $props();
	const { form: formData } = form;

	const wants = (slice: 'name' | 'birth' | 'location') =>
		only == null || only === 'identity' || only === slice;

	// Date of birth is the source of truth; bound the picker to plausible ages.
	const todayDate = today(getLocalTimeZone());
	const todayStr = todayDate.toString();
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
	// Wake/sleep, social battery and bio moved to Life > You (about-you-fields);
	// only identity the user alone defines lives here.
</script>

{#if only !== 'cycle'}
	{#if avatar && (only == null || only === 'identity')}
		<AvatarField name={$formData.name} />
	{/if}

	<div
		class={only == null || only === 'identity' ? 'mt-6 grid gap-5 sm:grid-cols-2' : 'grid gap-5'}
	>
		{#if wants('name')}
			<Form.Field {form} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>{only === 'name' ? 'Your name' : 'What should we call you?'}</Form.Label>
						<!-- In the wizard's one-question micro-step the keyboard's Enter
						     advances (the wizard intercepts it), so the key says so. -->
						<Input
							{...props}
							autocomplete="name"
							autocapitalize="words"
							enterkeyhint={only === 'name' ? 'next' : undefined}
							bind:value={$formData.name}
							placeholder="Your name"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		{/if}

		{#if wants('birth')}
			<Form.Field {form} name="dob">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Date of birth</Form.Label>
						<DateField
							{...props}
							min={minDob}
							max={maxDob}
							bind:value={$formData.dob}
							placeholder="Pick your date of birth"
						/>
					{/snippet}
				</Form.Control>
				{#if derivedAge !== null}
					<!-- Show, don't tell: the derived age simply appears — no line
					     explaining what the date is for. -->
					<Form.Description>You're {derivedAge}.</Form.Description>
				{/if}
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field {form} name="sex">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Sex <span class="text-muted-foreground">(optional)</span></Form.Label>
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
		{/if}

		{#if wants('location')}
			<LocationField {form} label={only === 'location' ? 'City or region' : undefined} />
		{/if}
	</div>
{/if}

{#if only == null || only === 'cycle'}
	<!-- Cycle (opt-in). Renders ONLY on the settings surface (no `only`) and on
	     onboarding's late "a bit more" screen (only='cycle') — never alongside
	     the identity micro-slices, where a period question would be the first
	     thing a stranger gets asked. -->
	<div class={only === 'cycle' ? 'space-y-3' : 'mt-6 space-y-3 rounded-xl border p-4'}>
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
				If you menstruate, Pendi can gently lighten the load on lower-energy days. Entirely
				optional, private, and always overridable.
			</p>
			{#if $formData.cycle!.enabled}
				<div class="grid grid-cols-1 gap-5 pt-1 sm:grid-cols-2">
					<Form.Field {form} name="cycle.lastPeriodStart">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label>First day of your last period</Form.Label>
								<DateField
									{...props}
									max={todayStr}
									bind:value={$formData.cycle!.lastPeriodStart}
								/>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors />
					</Form.Field>
					<Form.Field {form} name="cycle.avgCycleLength">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label>Average cycle length (days)</Form.Label>
								<Slider
									id={props.id}
									min={20}
									max={40}
									step={1}
									showValue
									formatValue={(v) => `${v} days`}
									aria-label="Average cycle length in days"
									bind:value={
										() => $formData.cycle!.avgCycleLength ?? 28,
										(v) => ($formData.cycle!.avgCycleLength = v)
									}
								/>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors />
					</Form.Field>
				</div>
			{/if}
		{/if}
	</div>
{/if}
