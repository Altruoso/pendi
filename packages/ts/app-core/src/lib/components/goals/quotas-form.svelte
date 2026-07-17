<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { ProfileQuotas, type OnboardingProfile, type Weekday } from '@pendi/types';
	import { sleepNeedMin, QUOTA_TUNING } from '@pendi/engine';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Form from '@pendi/ui/form';
	import * as Select from '@pendi/ui/select';
	import Slider from '@pendi/ui/slider';
	import { api } from '$lib/api.js';

	// Per-cycle time quotas: sleep, you-time, an optional obligations ceiling,
	// and the weekly review anchor. Inputs are hours (converted to minutes on
	// save); blanks fall back to the research defaults (docs/GOALS.md).
	let {
		open = $bindable(false),
		profile,
		onSaved
	}: {
		open?: boolean;
		profile: OnboardingProfile;
		onSaved: (p: OnboardingProfile) => void;
	} = $props();

	const DAYS: { v: Weekday; l: string }[] = [
		{ v: 'MO', l: 'Monday' },
		{ v: 'TU', l: 'Tuesday' },
		{ v: 'WE', l: 'Wednesday' },
		{ v: 'TH', l: 'Thursday' },
		{ v: 'FR', l: 'Friday' },
		{ v: 'SA', l: 'Saturday' },
		{ v: 'SU', l: 'Sunday' }
	];

	const form = superForm(
		defaults(profile.quotas ?? { weekAnchor: 'MO' as const }, zod4(ProfileQuotas)),
		{
			SPA: true,
			dataType: 'json',
			validators: zod4Client(ProfileQuotas),
			resetForm: false,
			async onUpdate({ form: f }) {
				if (!f.valid) return;
				try {
					const updated = await api.saveQuotas(f.data);
					open = false;
					onSaved(updated);
					toast.success('Saved. Your cycles know their shape now.');
				} catch {
					toast.error("Couldn't save your quotas.");
				}
			}
		}
	);
	const { form: formData, enhance, submitting, reset } = form;

	$effect(() => {
		if (open) reset({ data: profile.quotas ?? { weekAnchor: 'MO' as const } });
	});

	// Hours ↔ minutes bridges for the three numeric fields.
	const hoursOf = (min: number | undefined): number => (min != null ? min / 60 : 0);
	const minOf = (hours: string): number | undefined => {
		const h = Number(hours);
		return hours.trim() !== '' && Number.isFinite(h) ? Math.round(h * 60) : undefined;
	};

	const sleepDefaultH = sleepNeedMin(profile.age) / 60;
	const youTimeDefaultH = QUOTA_TUNING.youTimeDefaultMin / 60;
	const socialDefaultH = QUOTA_TUNING.socialDefaultMin / 60;
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Time quotas</Dialog.Title>
			<Dialog.Description>
				Per wake-to-sleep cycle. Pendi follows your rhythm, not the calendar. Soft targets, never
				alarms.
			</Dialog.Description>
		</Dialog.Header>

		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="sleepMin">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Sleep (hours per cycle)</Form.Label>
						<Slider
							id={props.id}
							min={6}
							max={12}
							step={0.5}
							showValue
							formatValue={(v) => `${v}h`}
							aria-label="Sleep hours per cycle"
							bind:value={
								() => hoursOf($formData.sleepMin), (v) => ($formData.sleepMin = minOf(String(v)))
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field {form} name="youTimeMin">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>You time (hours per cycle)</Form.Label>
						<Slider
							id={props.id}
							min={1}
							max={8}
							step={0.5}
							showValue
							formatValue={(v) => `${v}h`}
							aria-label="You time hours per cycle"
							bind:value={
								() => hoursOf($formData.youTimeMin),
								(v) => ($formData.youTimeMin = minOf(String(v)))
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.Description>
					Under ~2h a day reads as pressure; plenty is never a problem.
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field {form} name="socialMin">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Social time (hours per cycle)</Form.Label>
						<Slider
							id={props.id}
							min={0}
							max={8}
							step={0.5}
							showValue
							formatValue={(v) => `${v}h`}
							aria-label="Social time hours per cycle"
							bind:value={
								() => hoursOf($formData.socialMin), (v) => ($formData.socialMin = minOf(String(v)))
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.Description>
					Connection is its own thing, never folded into you-time. 0 is a valid choice; yours is the
					number that counts.
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field {form} name="obligatedMaxMin">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Obligations ceiling (hours) <span class="text-muted-foreground">(optional)</span>
						</Form.Label>
						<Slider
							id={props.id}
							min={0}
							max={16}
							step={0.5}
							showValue
							formatValue={(v) => `${v}h`}
							aria-label="Obligations ceiling hours"
							bind:value={
								() => hoursOf($formData.obligatedMaxMin),
								(v) => ($formData.obligatedMaxMin = minOf(String(v)))
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field {form} name="weekAnchor">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Weekly review day</Form.Label>
						<Select.Root type="single" bind:value={$formData.weekAnchor} name={props.name}>
							<Select.Trigger {...props} class="w-full min-w-0">
								<span class="truncate">{DAYS.find((d) => d.v === $formData.weekAnchor)?.l}</span>
							</Select.Trigger>
							<Select.Content>
								{#each DAYS as d (d.v)}
									<Select.Item value={d.v} label={d.l} />
								{/each}
							</Select.Content>
						</Select.Root>
					{/snippet}
				</Form.Control>
				<Form.Description
					>A fresh-start landmark: quotas reset, pursuits get a check-in.</Form.Description
				>
			</Form.Field>

			<div class="flex justify-end gap-2">
				<Form.Button variant="ghost" type="button" onclick={() => (open = false)}
					>Cancel</Form.Button
				>
				<Form.Button disabled={$submitting}>{$submitting ? 'Saving…' : 'Save'}</Form.Button>
			</div>
		</form>
	</Dialog.Content>
</Dialog.Root>
