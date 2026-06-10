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

	type Weekday = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';
	type Goal = {
		label: string;
		cadencePerWeek: number;
		activityType: 'leisure' | 'focus' | 'movement' | 'rest' | 'meal' | 'other';
		durationMin: number;
	};

	const initialData = {
		name: '',
		age: 30,
		sex: 'prefer_not_to_say' as Sex,
		wake: '07:00',
		sleep: '23:00',
		amenities: [] as string[],
		work: { days: [] as Weekday[], start: '09:00', end: '17:00' },
		goals: [] as Goal[],
		location: { label: '' },
		cycle: { enabled: false, avgCycleLength: 28, lastPeriodStart: undefined },
		...initial
	};

	const WEEKDAYS: { v: Weekday; l: string }[] = [
		{ v: 'MO', l: 'Mon' },
		{ v: 'TU', l: 'Tue' },
		{ v: 'WE', l: 'Wed' },
		{ v: 'TH', l: 'Thu' },
		{ v: 'FR', l: 'Fri' },
		{ v: 'SA', l: 'Sat' },
		{ v: 'SU', l: 'Sun' }
	];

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
	let goalDraft = $state('');
	let cadenceDraft = $state('7');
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
	function addGoal() {
		const v = goalDraft.trim();
		if (v && !$formData.goals.some((g) => g.label === v))
			$formData.goals = [
				...$formData.goals,
				{ label: v, cadencePerWeek: Number(cadenceDraft), activityType: 'leisure', durationMin: 45 }
			];
		goalDraft = '';
	}
	function toggleWorkDay(d: Weekday) {
		const days = $formData.work.days;
		$formData.work.days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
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

	<!-- Work rhythm (profile-driven; weekend is whatever you say it is) -->
	<div class="space-y-3">
		<Label>When do you work?</Label>
		<p class="text-sm text-muted-foreground">
			Pick your work days and hours — there's no assumed Mon–Fri or 9–5. Leave days empty if you
			don't have set work time.
		</p>
		<div class="flex flex-wrap gap-1.5">
			{#each WEEKDAYS as d (d.v)}
				<button
					type="button"
					onclick={() => toggleWorkDay(d.v)}
					class={'rounded-full border px-3 py-1 text-xs transition-colors ' +
						($formData.work.days.includes(d.v)
							? 'border-primary bg-primary text-primary-foreground'
							: 'bg-muted text-muted-foreground hover:bg-muted/70')}
				>
					{d.l}
				</button>
			{/each}
		</div>
		{#if $formData.work.days.length}
			<div class="grid max-w-sm gap-4 sm:grid-cols-2">
				<div class="space-y-1">
					<Label for="work-start">Start</Label>
					<Input id="work-start" type="time" bind:value={$formData.work.start} />
				</div>
				<div class="space-y-1">
					<Label for="work-end">End</Label>
					<Input id="work-end" type="time" bind:value={$formData.work.end} />
				</div>
			</div>
		{/if}
	</div>

	<!-- Goals — uncapped; the day flexes to fit them -->
	<Form.Field {form} name="goals">
		<Label>What do you want in your days?</Label>
		<Form.Description>
			Music, art, games, piano, time with people… add as many as you like and how often. Pendi fits
			them all in — there's no cap.
		</Form.Description>
		<div class="flex gap-2">
			<Input
				bind:value={goalDraft}
				placeholder="Add a goal"
				onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addGoal())}
			/>
			<Select.Root type="single" bind:value={cadenceDraft}>
				<Select.Trigger class="w-44">{CADENCE_LABEL[cadenceDraft]}</Select.Trigger>
				<Select.Content>
					<Select.Item value="7" label="daily" />
					<Select.Item value="3" label="a few times a week" />
					<Select.Item value="1" label="weekly" />
				</Select.Content>
			</Select.Root>
			<Button type="button" variant="outline" size="icon" onclick={addGoal}>
				<Plus class="size-4" />
			</Button>
		</div>
		{#if $formData.goals.length}
			<div class="flex flex-wrap gap-2">
				{#each $formData.goals as g (g.label)}
					<span class="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
						{g.label} · {cadenceText(g.cadencePerWeek)}
						<button
							type="button"
							aria-label="Remove {g.label}"
							onclick={() => ($formData.goals = $formData.goals.filter((x) => x.label !== g.label))}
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
