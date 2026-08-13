<script lang="ts">
	import { onMount } from 'svelte';
	import { z } from 'zod';
	import {
		ClockTime,
		Weekday,
		type Hangout,
		type HangoutRecurrence,
		type MutualFreeWindow
	} from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import TimeField from '@pendi/ui/time-field';
	import { Button } from '@pendi/ui/button';
	import { ToggleGroup, ToggleGroupItem } from '@pendi/ui/toggle-group';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { SOCIAL_FALLBACK } from '$lib/social-copy.js';
	import { localDateStr } from '$lib/local-date.js';

	let {
		circleId,
		suggestion,
		onCreated
	}: {
		circleId: string;
		suggestion?: MutualFreeWindow;
		onCreated: (h: Hangout) => void;
	} = $props();

	const WD: { code: z.infer<typeof Weekday>; short: string }[] = [
		{ code: 'MO', short: 'M' },
		{ code: 'TU', short: 'T' },
		{ code: 'WE', short: 'W' },
		{ code: 'TH', short: 'T' },
		{ code: 'FR', short: 'F' },
		{ code: 'SA', short: 'S' },
		{ code: 'SU', short: 'S' }
	];

	const todayStr = localDateStr();

	// Flat form schema — the wire `recurrence` is a discriminated union, so we
	// collect fields flatly and assemble it on submit.
	const HangoutForm = z.object({
		title: z.string().min(1).max(120),
		mode: z.enum(['once', 'weekly']),
		date: z.iso.date(),
		days: z.array(Weekday),
		startLocal: ClockTime,
		durationMin: z.number().int().min(15).max(720)
	});

	let error = $state('');

	const form = superForm(defaults(zod4(HangoutForm)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(HangoutForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			const d = f.data;
			if (d.mode === 'weekly' && d.days.length === 0) {
				error = 'Pick at least one day for a repeating hangout.';
				return;
			}
			error = '';
			const recurrence: HangoutRecurrence =
				d.mode === 'once'
					? { kind: 'once', date: d.date }
					: { kind: 'weekly', days: d.days, anchorDate: todayStr };
			try {
				const hangout = await api.createHangout(circleId, {
					title: d.title,
					startLocal: d.startLocal,
					durationMin: d.durationMin,
					recurrence
				});
				onCreated(hangout);
			} catch (e) {
				error = errorMessage(e, SOCIAL_FALLBACK.hangoutCreate);
			}
		}
	});
	const { form: formData, enhance, submitting } = form;

	onMount(() => {
		$formData.title = '';
		$formData.mode = 'once';
		$formData.date = suggestion?.date ?? todayStr;
		$formData.days = [];
		$formData.startLocal = suggestion?.start ?? '17:00';
		$formData.durationMin = 90;
	});
</script>

<form method="POST" use:enhance class="space-y-4">
	<Form.Field {form} name="title">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>What</Form.Label>
				<Input {...props} bind:value={$formData.title} placeholder="Bouldering, dinner, a walk…" />
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<div class="grid grid-cols-2 gap-2">
		<Button
			type="button"
			variant={$formData.mode === 'once' ? 'default' : 'outline'}
			onclick={() => ($formData.mode = 'once')}
		>
			One time
		</Button>
		<Button
			type="button"
			variant={$formData.mode === 'weekly' ? 'default' : 'outline'}
			onclick={() => ($formData.mode = 'weekly')}
		>
			Every week
		</Button>
	</div>

	{#if $formData.mode === 'once'}
		<Form.Field {form} name="date">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Date</Form.Label>
					<Input {...props} type="date" bind:value={$formData.date} min={todayStr} />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
	{:else}
		<div class="space-y-1.5">
			<span class="text-sm font-medium">Repeats on</span>
			<ToggleGroup
				type="multiple"
				value={$formData.days}
				onValueChange={(v) => ($formData.days = v as typeof $formData.days)}
				class="flex flex-wrap gap-1"
				aria-label="Repeats on"
			>
				{#each WD as wd (wd.code)}
					<ToggleGroupItem value={wd.code} aria-label={wd.short} class="size-9 rounded-md text-xs">
						{wd.short}
					</ToggleGroupItem>
				{/each}
			</ToggleGroup>
		</div>
	{/if}

	<div class="grid grid-cols-2 gap-2">
		<Form.Field {form} name="startLocal">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Start</Form.Label>
					<TimeField {...props} bind:value={$formData.startLocal} />
				{/snippet}
			</Form.Control>
		</Form.Field>
		<Form.Field {form} name="durationMin">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Minutes</Form.Label>
					<Input
						{...props}
						type="number"
						min={15}
						max={720}
						step={15}
						bind:value={$formData.durationMin}
					/>
				{/snippet}
			</Form.Control>
		</Form.Field>
	</div>

	{#if error}<p class="text-sm text-destructive">{error}</p>{/if}

	<Form.Button disabled={$submitting} class="w-full">
		{$submitting ? 'Planning…' : 'Plan hangout'}
	</Form.Button>
</form>
