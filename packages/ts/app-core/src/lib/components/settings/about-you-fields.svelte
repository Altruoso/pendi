<script lang="ts">
	// The day-shaping personal fields, lifted out of personal-fields.svelte so
	// they can live in Life > You (where Pendi can also fill them from chat).
	// Identity (avatar/name/dob/sex/location/cycle) stays in personal-fields.
	//
	// `only` scopes what renders: 'rhythm' (the wake/sleep heart of onboarding)
	// or 'extras' (social battery + bio) — onboarding folds the extras into its
	// collapsed disclosure; Life settings omit it and keep everything inline.
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import * as Form from '@pendi/ui/form';
	import { Textarea } from '@pendi/ui/textarea';
	import TimeField from '@pendi/ui/time-field';
	import ClockRangeDial from '@pendi/ui/clock-range-dial';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { prefs } from '$lib/prefs.svelte.js';

	let {
		form,
		only
	}: {
		form: SuperForm<OnboardingProfile>;
		only?: 'rhythm' | 'extras';
	} = $props();
	const { form: formData } = form;

	const hour12 = $derived(prefs.current.clock === '12h');

	// Social battery — a modifier, never a box. 'between' stores nothing.
	const personalityValue = $derived($formData.personality ?? 'between');
	function setPersonality(v: string) {
		$formData.personality = v === 'introvert' || v === 'extrovert' ? v : undefined;
	}
</script>

<div class="grid gap-5 sm:grid-cols-2">
	{#if only !== 'extras'}
		<div class="grid gap-4 sm:col-span-2">
			<ClockRangeDial
				start={$formData.sleep ?? ''}
				end={$formData.wake ?? ''}
				startLabel="Sleep"
				endLabel="Wake"
				onChange={(v) => {
					$formData.sleep = v.start;
					$formData.wake = v.end;
				}}
				class="mx-auto"
			/>
			<div class="grid gap-4 sm:grid-cols-2">
				<Form.Field {form} name="wake">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Usually wake at</Form.Label>
							<TimeField {...props} {hour12} bind:value={$formData.wake} />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>

				<Form.Field {form} name="sleep">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Usually sleep at</Form.Label>
							<TimeField {...props} {hour12} bind:value={$formData.sleep} />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			</div>
		</div>
	{/if}

	{#if only !== 'rhythm'}
		<Form.Field {form} name="personality" class="sm:col-span-2">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label
						>Social battery <span class="text-muted-foreground">(optional)</span></Form.Label
					>
					<input type="hidden" name={props.name} value={$formData.personality ?? ''} />
					<SegmentedControl
						value={personalityValue}
						onValueChange={setPersonality}
						items={[
							{ value: 'introvert', label: 'Introvert' },
							{ value: 'between', label: 'In between' },
							{ value: 'extrovert', label: 'Extrovert' }
						]}
						aria-label="Social battery"
					/>
				{/snippet}
			</Form.Control>
			<Form.Description>
				Decides which hours Pendi invites you to log on the Balance page: introverts log the social
				time they spent (the deliberate effort), extroverts log the solo time they carved out.
				Either way, nothing is judged.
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
	{/if}
</div>
