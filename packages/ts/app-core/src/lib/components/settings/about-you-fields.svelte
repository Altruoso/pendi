<script lang="ts">
	// The day-shaping personal fields, lifted out of personal-fields.svelte so
	// they can live in Life > You (where Pendi can also fill them from chat).
	// Identity (avatar/name/dob/sex/location/cycle) stays in personal-fields.
	//
	// `only` scopes what renders: 'rhythm' (the wake/sleep heart of onboarding)
	// or 'extras' (social battery + bio) — onboarding folds the extras into its
	// collapsed disclosure; Life settings omit it and keep everything inline.
	import type { SuperForm } from 'sveltekit-superforms';
	import { computeAge, MIN_AGE, type OnboardingProfile } from '@pendi/types';
	import { sleepNeedMin } from '@pendi/engine';
	import * as Collapsible from '@pendi/ui/collapsible';
	import * as Form from '@pendi/ui/form';
	import { Textarea } from '@pendi/ui/textarea';
	import TimeRangeField from '@pendi/ui/time-range-field';
	import SleepScheduleRing from '@pendi/ui/sleep-schedule-ring';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { ChevronDown } from '@lucide/svelte';
	import { prefs } from '$lib/prefs.svelte.js';

	let {
		form,
		only
	}: {
		form: SuperForm<OnboardingProfile>;
		only?: 'rhythm' | 'extras';
	} = $props();
	const { form: formData, errors } = form;

	const hour12 = $derived(prefs.current.clock === '12h');

	// The ring is the ONE rhythm control (its caption shows the exact times); the
	// typed fields wait behind a small disclosure for anyone who prefers keys —
	// two always-on controls for the same two values read as a form asking twice.
	let typedOpen = $state(false);

	// The nightly target the ring compares against: the user's own quota when set,
	// else the age-derived need. Age comes from dob when present (always current),
	// else the stored age; before either exists (onboarding asks rhythm before
	// birth date) there is no target and the ring simply reports the night.
	const sleepTargetMin = $derived.by(() => {
		const quota = $formData.quotas?.sleepMin;
		if (quota) return quota;
		let age = $formData.age ?? 0;
		if ($formData.dob) {
			try {
				age = computeAge($formData.dob);
			} catch {
				/* mid-edit dob; fall back to the stored age */
			}
		}
		return age >= MIN_AGE ? sleepNeedMin(age) : undefined;
	});
	// A wake/sleep validation error must never hide inside the closed disclosure
	// (its FieldErrors live there) — surface the typed fields when one appears.
	$effect(() => {
		if (($errors.wake?.length || $errors.sleep?.length) && !typedOpen) typedOpen = true;
	});

	// Social battery — a modifier, never a box. 'between' stores nothing.
	const personalityValue = $derived($formData.personality ?? 'between');
	function setPersonality(v: string) {
		$formData.personality = v === 'introvert' || v === 'extrovert' ? v : undefined;
	}
</script>

<div class="grid gap-5 sm:grid-cols-2">
	{#if only !== 'extras'}
		<div class="grid gap-3 sm:col-span-2">
			<!-- Dragging writes the SAME superform fields the typed TimeFields bind,
			     so validation and the debounced autosave see one source of truth. -->
			<SleepScheduleRing
				sleep={$formData.sleep ?? ''}
				wake={$formData.wake ?? ''}
				targetMin={sleepTargetMin}
				{hour12}
				onChange={(v) => {
					$formData.sleep = v.sleep;
					$formData.wake = v.wake;
				}}
				class="mx-auto"
			/>
			<Collapsible.Root bind:open={typedOpen}>
				<Collapsible.Trigger
					class="mx-auto flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
				>
					Prefer to type the times?
					<ChevronDown class="size-3.5 transition-transform {typedOpen ? 'rotate-180' : ''}" />
				</Collapsible.Trigger>
				<Collapsible.Content>
					<!-- The same coupled range surface the commitment editor uses: the two
					     times with the night's length reading back live between them. The
					     inputs carry the aria names; this label row is visual only. The
					     overnight hint is off — a night ending the next day is the normal
					     case here, and the ring's caption already narrates the night. -->
					<div class="space-y-1 pt-3">
						<div
							class="flex items-center justify-between text-xs font-medium text-muted-foreground"
							aria-hidden="true"
						>
							<span>Usually asleep by</span>
							<span>Usually up at</span>
						</div>
						<TimeRangeField
							start={$formData.sleep ?? ''}
							end={$formData.wake ?? ''}
							onStartChange={(v) => ($formData.sleep = v)}
							onEndChange={(v) => ($formData.wake = v)}
							startLabel="Usually asleep by"
							endLabel="Usually up at"
							hints={false}
							{hour12}
						/>
						<Form.Field {form} name="sleep">
							<Form.FieldErrors />
						</Form.Field>
						<Form.Field {form} name="wake">
							<Form.FieldErrors />
						</Form.Field>
					</div>
				</Collapsible.Content>
			</Collapsible.Root>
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
					<!-- No `maxlength`: a hard stop is invisible while typing and silently
					     truncates a paste — and this is the field most likely to receive
					     one. `OnboardingProfile.bio` owns the bound, and because the
					     profile saves as one row every surface that writes it already
					     refuses rather than trims: the Life tab paints this field's error
					     and names its section ("About you" is in LIFE_SECTION for exactly
					     this), and both onboarding shells validate before their one save
					     and come back with a reason. -->
					<Textarea
						{...props}
						bind:value={$formData.bio}
						rows={2}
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
