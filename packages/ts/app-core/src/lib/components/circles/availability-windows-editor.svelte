<script lang="ts">
	import { onMount } from 'svelte';
	import {
		SetAvailabilityWindowsRequest,
		type AvailabilityWindow,
		type Circle,
		type Weekday
	} from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { Button } from '@pendi/ui/button';
	import * as Select from '@pendi/ui/select';
	import { Input } from '@pendi/ui/input';
	import TimeField from '@pendi/ui/time-field';
	import { cn } from '@pendi/ui/utils';
	import { Plus, Trash2 } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { SOCIAL_FALLBACK } from '$lib/social-copy.js';
	import { localDateStr } from '$lib/local-date.js';

	let {
		windows = [],
		circles = [],
		onSaved
	}: {
		windows?: AvailabilityWindow[];
		circles?: Circle[];
		onSaved?: (w: AvailabilityWindow[]) => void;
	} = $props();

	const WD: { code: Weekday; short: string }[] = [
		{ code: 'MO', short: 'M' },
		{ code: 'TU', short: 'T' },
		{ code: 'WE', short: 'W' },
		{ code: 'TH', short: 'T' },
		{ code: 'FR', short: 'F' },
		{ code: 'SA', short: 'S' },
		{ code: 'SU', short: 'S' }
	];
	const todayStr = localDateStr();

	let error = $state('');
	let saved = $state(false);

	const form = superForm(defaults(zod4(SetAvailabilityWindowsRequest)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(SetAvailabilityWindowsRequest),
		async onUpdate({ form: f }) {
			if (!f.valid) {
				error = 'Each window needs a time range, plus day(s) or a date.';
				return;
			}
			error = '';
			try {
				const result = await api.setAvailabilityWindows(f.data.windows);
				onSaved?.(result);
				saved = true;
				setTimeout(() => (saved = false), 1800);
			} catch (e) {
				error = errorMessage(e, SOCIAL_FALLBACK.openHours);
			}
		}
	});
	const { form: formData, enhance, submitting } = form;

	onMount(() => {
		$formData.windows = windows.map((w) => ({
			kind: w.kind,
			days: [...w.days],
			...(w.date ? { date: w.date } : {}),
			start: w.start,
			end: w.end,
			...(w.circleId ? { circleId: w.circleId } : {}),
			...(w.label ? { label: w.label } : {})
		}));
	});

	function addWindow() {
		$formData.windows = [
			...$formData.windows,
			{
				kind: 'weekly',
				days: ['MO', 'TU', 'WE', 'TH', 'FR'] as Weekday[],
				start: '18:00',
				end: '21:00'
			}
		];
	}
	const removeWindow = (i: number) =>
		($formData.windows = $formData.windows.filter((_, k) => k !== i));

	function setKind(i: number, kind: 'weekly' | 'once') {
		const w = $formData.windows[i];
		w.kind = kind;
		if (kind === 'once') {
			w.days = [];
			if (!w.date) w.date = todayStr;
		} else {
			w.date = undefined;
			if (!w.days.length) w.days = ['MO', 'TU', 'WE', 'TH', 'FR'] as Weekday[];
		}
		$formData.windows = $formData.windows;
	}
	function toggleDay(i: number, code: Weekday) {
		const days = $formData.windows[i].days;
		$formData.windows[i].days = days.includes(code)
			? days.filter((d) => d !== code)
			: [...days, code];
		$formData.windows = $formData.windows;
	}
	function setCircle(i: number, value: string) {
		$formData.windows[i].circleId = value || undefined;
		$formData.windows = $formData.windows;
	}
</script>

<form method="POST" use:enhance class="space-y-3">
	{#if $formData.windows.length === 0}
		<p class="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
			You're open all your waking hours by default. Add windows to say when you're open — weekly
			hours, or a one-time slot — and optionally reserve one for a single circle.
		</p>
	{/if}

	{#each $formData.windows as win, i (i)}
		<div class="space-y-2 rounded-xl border p-3">
			<div class="flex gap-1.5">
				<button
					type="button"
					class={cn(
						'rounded-md px-2.5 py-1 text-xs font-medium transition',
						win.kind === 'weekly'
							? 'bg-primary text-primary-foreground'
							: 'bg-muted text-muted-foreground'
					)}
					onclick={() => setKind(i, 'weekly')}>Weekly</button
				>
				<button
					type="button"
					class={cn(
						'rounded-md px-2.5 py-1 text-xs font-medium transition',
						win.kind === 'once'
							? 'bg-primary text-primary-foreground'
							: 'bg-muted text-muted-foreground'
					)}
					onclick={() => setKind(i, 'once')}>One-time</button
				>
			</div>

			{#if win.kind === 'once'}
				<Input type="date" bind:value={win.date} min={todayStr} class="w-44" />
			{:else}
				<div class="flex flex-wrap gap-1">
					{#each WD as wd (wd.code)}
						<button
							type="button"
							class={cn(
								'flex size-8 items-center justify-center rounded-md text-xs font-medium transition',
								win.days.includes(wd.code)
									? 'bg-primary text-primary-foreground'
									: 'bg-muted text-muted-foreground hover:bg-muted/70'
							)}
							aria-pressed={win.days.includes(wd.code)}
							onclick={() => toggleDay(i, wd.code)}
						>
							{wd.short}
						</button>
					{/each}
				</div>
			{/if}

			<div class="flex items-center gap-2">
				<TimeField bind:value={win.start} class="w-28" />
				<span class="text-sm text-muted-foreground">to</span>
				<TimeField bind:value={win.end} class="w-28" />
				<Button
					type="button"
					variant="ghost"
					size="icon"
					class="ml-auto text-muted-foreground"
					aria-label="Remove window"
					onclick={() => removeWindow(i)}
				>
					<Trash2 class="size-4" />
				</Button>
			</div>

			{#if circles.length}
				<div class="flex items-center gap-2 text-xs text-muted-foreground">
					<span>Open to</span>
					<Select.Root
						type="single"
						value={win.circleId ?? ''}
						onValueChange={(v) => setCircle(i, v)}
					>
						<Select.Trigger class="flex-1">
							{@const sel = circles.find((c) => c.id === win.circleId)}
							{win.circleId
								? `Only ${sel?.emoji ? sel.emoji + ' ' : ''}${sel?.name ?? ''}`
								: 'All circles'}
						</Select.Trigger>
						<Select.Content>
							<Select.Item value="" label="All circles" />
							{#each circles as c (c.id)}
								<Select.Item value={c.id} label={`Only ${c.emoji ? `${c.emoji} ` : ''}${c.name}`} />
							{/each}
						</Select.Content>
					</Select.Root>
				</div>
				{#if win.circleId}
					<p class="text-xs text-muted-foreground">
						Reserved for this circle — this time is hidden from your other circles.
					</p>
				{/if}
			{/if}
		</div>
	{/each}

	{#if error}<p class="text-sm text-destructive">{error}</p>{/if}

	<div class="flex items-center gap-2">
		<Button type="button" variant="outline" size="sm" class="gap-1.5" onclick={addWindow}>
			<Plus class="size-4" /> Add window
		</Button>
		<Button type="submit" size="sm" disabled={$submitting} class="gap-1.5">
			{$submitting ? 'Saving…' : saved ? 'Saved ✓' : 'Save hours'}
		</Button>
	</div>
</form>
