<script lang="ts">
	import { OnboardingProfile, type Sex } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import * as Select from '@pendi/ui/select';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Button } from '@pendi/ui/button';
	import { X, Plus } from '@lucide/svelte';

	let {
		initial,
		submitLabel = 'Save',
		onsubmit
	}: {
		initial?: Partial<OnboardingProfile> | null;
		submitLabel?: string;
		onsubmit: (profile: OnboardingProfile) => Promise<void> | void;
	} = $props();

	const initialData = {
		name: '',
		age: 30,
		sex: 'prefer_not_to_say' as Sex,
		wake: '07:00',
		sleep: '23:00',
		amenities: [] as string[],
		interests: [] as { label: string; cadencePerWeek: number }[],
		location: { label: '' },
		cycle: { enabled: false, avgCycleLength: 28, lastPeriodStart: undefined },
		...initial
	};

	const form = superForm(defaults(initialData, zod4(OnboardingProfile)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile),
		async onUpdate({ form: f }) {
			if (f.valid) await onsubmit(f.data);
		}
	});
	const { form: formData, enhance, submitting } = form;

	const SEX_LABEL: Record<Sex, string> = {
		female: 'Female',
		male: 'Male',
		other: 'Other',
		prefer_not_to_say: 'Prefer not to say'
	};

	let amenityDraft = $state('');
	let interestDraft = $state('');
	let cadenceDraft = $state('3');
	const CADENCE_LABEL: Record<string, string> = {
		'7': 'daily',
		'3': 'a few times a week',
		'1': 'weekly'
	};
	const cadenceText = (n: number) => (n >= 7 ? 'daily' : n >= 3 ? 'a few times a week' : 'weekly');

	function addAmenity() {
		const v = amenityDraft.trim();
		if (v && !$formData.amenities.includes(v)) $formData.amenities = [...$formData.amenities, v];
		amenityDraft = '';
	}
	function addInterest() {
		const v = interestDraft.trim();
		if (v && !$formData.interests.some((i) => i.label === v))
			$formData.interests = [
				...$formData.interests,
				{ label: v, cadencePerWeek: Number(cadenceDraft) }
			];
		interestDraft = '';
	}
</script>

<form method="POST" use:enhance class="space-y-6">
	<div class="grid gap-4 sm:grid-cols-2">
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
	</div>

	<!-- Amenities -->
	<Form.Field {form} name="amenities">
		<Label>What do you have access to?</Label>
		<Form.Description>
			Gym, kitchen, park, home office, a bike… so suggestions fit your day.
		</Form.Description>
		<div class="flex gap-2">
			<Input
				bind:value={amenityDraft}
				placeholder="Add an amenity"
				onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addAmenity())}
			/>
			<Button type="button" variant="outline" size="icon" onclick={addAmenity}>
				<Plus class="size-4" />
			</Button>
		</div>
		{#if $formData.amenities.length}
			<div class="flex flex-wrap gap-2">
				{#each $formData.amenities as a (a)}
					<span class="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
						{a}
						<button
							type="button"
							aria-label="Remove {a}"
							onclick={() => ($formData.amenities = $formData.amenities.filter((x) => x !== a))}
						>
							<X class="size-3" />
						</button>
					</span>
				{/each}
			</div>
		{/if}
		<Form.FieldErrors />
	</Form.Field>

	<!-- Interests -->
	<Form.Field {form} name="interests">
		<Label>What do you love?</Label>
		<Form.Description>
			Music, art, games, anime, reading… and how often you'd like to make time for them.
		</Form.Description>
		<div class="flex gap-2">
			<Input
				bind:value={interestDraft}
				placeholder="Add an interest"
				onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addInterest())}
			/>
			<Select.Root type="single" bind:value={cadenceDraft}>
				<Select.Trigger class="w-44">{CADENCE_LABEL[cadenceDraft]}</Select.Trigger>
				<Select.Content>
					<Select.Item value="7" label="daily" />
					<Select.Item value="3" label="a few times a week" />
					<Select.Item value="1" label="weekly" />
				</Select.Content>
			</Select.Root>
			<Button type="button" variant="outline" size="icon" onclick={addInterest}>
				<Plus class="size-4" />
			</Button>
		</div>
		{#if $formData.interests.length}
			<div class="flex flex-wrap gap-2">
				{#each $formData.interests as i (i.label)}
					<span class="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
						{i.label} · {cadenceText(i.cadencePerWeek)}
						<button
							type="button"
							aria-label="Remove {i.label}"
							onclick={() =>
								($formData.interests = $formData.interests.filter((x) => x.label !== i.label))}
						>
							<X class="size-3" />
						</button>
					</span>
				{/each}
			</div>
		{/if}
		<Form.FieldErrors />
	</Form.Field>

	<!-- Cycle (opt-in) -->
	<div class="space-y-3 rounded-xl border p-4">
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
				<div class="grid gap-4 pt-1 sm:grid-cols-2">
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

	<Form.Button disabled={$submitting} class="w-full sm:w-auto">
		{$submitting ? 'Saving…' : submitLabel}
	</Form.Button>
</form>
