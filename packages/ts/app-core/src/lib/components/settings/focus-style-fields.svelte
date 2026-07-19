<script lang="ts">
	/**
	 * The full attention-style editor (docs/ATTENTION_STYLE.md): five paired
	 * dials plus the optional peak-focus window. Each dial is a two-way
	 * segmented control; picking a side tunes the engine, tapping it again
	 * clears it, and anything left unpicked means Pendi plans exactly the usual
	 * way. Never a diagnosis, never named back; the copy describes ways of
	 * working, not conditions.
	 */
	import type { SuperForm } from 'sveltekit-superforms';
	import type { FocusStyle, OnboardingProfile } from '@pendi/types';
	import * as Form from '@pendi/ui/form';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import TimeRangeField from '@pendi/ui/time-range-field';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { prefs } from '$lib/prefs.svelte.js';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	type DialKey = 'activation' | 'disengagement' | 'recharge' | 'loadShape' | 'timeSense';
	type Dial = {
		key: DialKey;
		label: string;
		options: [{ v: string; l: string }, { v: string; l: string }];
		/** One honest line on what picking a side changes. */
		consequence: string;
	};

	const DIALS: Dial[] = [
		{
			key: 'activation',
			label: 'Getting started',
			options: [
				{ v: 'easy', l: 'Starting comes naturally' },
				{ v: 'hard', l: 'Starting is the hard part' }
			],
			consequence:
				'Hard-to-start blocks get a tiny first step and a "when X, I will Y" plan, and land right after something with momentum.'
		},
		{
			key: 'disengagement',
			label: 'Stopping',
			options: [
				{ v: 'easy', l: 'I can put things down' },
				{ v: 'sticky', l: 'Once I am in, stopping is hard' }
			],
			consequence:
				'Absorbing blocks get landing room after them, and the meals and wind-down behind them are guarded.'
		},
		{
			key: 'recharge',
			label: 'What recharges you',
			options: [
				{ v: 'quiet', l: 'Quiet time restores me' },
				{ v: 'engaged', l: 'Doing something restores me' }
			],
			consequence:
				'Practice and making things can count toward your you-time, not only quiet rest. Movement and sleep stay protected either way.'
		},
		{
			key: 'loadShape',
			label: 'The shape of a day',
			options: [
				{ v: 'fewer-longer', l: 'Fewer, longer stretches' },
				{ v: 'shorter-varied', l: 'Shorter, varied bursts' }
			],
			consequence:
				'Sets how many blocks a day holds and how long each one runs, and whether similar work is batched or interleaved.'
		},
		{
			key: 'timeSense',
			label: 'Time sense',
			options: [
				{ v: 'reliable', l: 'My estimates usually hold' },
				{ v: 'optimistic', l: 'Things take longer than I think' }
			],
			consequence:
				'Pendi adds breathing room between blocks and quietly pads project plans, so the day holds even when things run long.'
		}
	];

	function styleOf(): FocusStyle {
		return $formData.focusStyle ?? {};
	}
	/** Drop the whole object when every dial is unset, so profiles stay clean. */
	function normalize(next: FocusStyle): FocusStyle | undefined {
		return Object.values(next).some((v) => v !== undefined) ? next : undefined;
	}
	// The segmented control reports deselection as '' — that's the "tap again
	// to clear" path, mapped back to an absent dial.
	function setDial(key: DialKey, value: string) {
		const cur = styleOf();
		const next = { ...cur, [key]: value || undefined };
		$formData.focusStyle = normalize(next) as FocusStyle | undefined;
	}

	// Peak focus window: an opt-in box, mirroring the cycle group's pattern.
	const windowOn = $derived(Boolean($formData.focusStyle?.focusWindow));
	function toggleWindow(on: boolean) {
		const cur = styleOf();
		$formData.focusStyle = normalize({
			...cur,
			focusWindow: on ? (cur.focusWindow ?? { start: '09:00', durationMin: 120 }) : undefined
		}) as FocusStyle | undefined;
	}
	// The window is stored as start+durationMin; the range field speaks
	// start+end, so the end edits back into a duration (overnight-aware).
	const toMin = (v: string) => {
		const [h, m] = v.split(':').map(Number);
		return h * 60 + m;
	};
	const toHHMM = (n: number) => {
		const mm = ((n % 1440) + 1440) % 1440;
		return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`;
	};
	const windowStart = $derived($formData.focusStyle?.focusWindow?.start ?? '09:00');
	const windowEnd = $derived(
		toHHMM(toMin(windowStart) + ($formData.focusStyle?.focusWindow?.durationMin ?? 120))
	);
	function setWindowStart(v: string) {
		const cur = styleOf();
		if (!cur.focusWindow || !v) return;
		$formData.focusStyle = { ...cur, focusWindow: { ...cur.focusWindow, start: v } };
	}
	function setWindowEnd(v: string) {
		const cur = styleOf();
		if (!cur.focusWindow || !v) return;
		const d = (toMin(v) - toMin(cur.focusWindow.start) + 1440) % 1440;
		if (d === 0) return;
		$formData.focusStyle = { ...cur, focusWindow: { ...cur.focusWindow, durationMin: d } };
	}
</script>

<div class="space-y-8">
	{#each DIALS as dial (dial.key)}
		{@const selected = $formData.focusStyle?.[dial.key]}
		<Form.Field {form} name={`focusStyle.${dial.key}`}>
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>{dial.label}</Form.Label>
					<div class="mt-1" {...props}>
						<SegmentedControl
							value={selected ?? ''}
							onValueChange={(v) => setDial(dial.key, v)}
							items={dial.options.map((o) => ({ value: o.v, label: o.l }))}
							aria-label={dial.label}
						/>
					</div>
				{/snippet}
			</Form.Control>
			{#if selected}
				<Form.Description>{dial.consequence}</Form.Description>
			{/if}
			<Form.FieldErrors />
		</Form.Field>
	{/each}

	<!-- Peak focus window (opt-in) -->
	<div class="space-y-3 rounded-xl border p-4">
		<div class="flex items-center gap-2">
			<Checkbox id="focus-window-on" checked={windowOn} onCheckedChange={toggleWindow} />
			<label for="focus-window-on" class="text-sm font-medium">
				I have a peak focus window <span class="font-normal text-muted-foreground">(optional)</span>
			</label>
		</div>
		<p class="text-xs text-muted-foreground">
			If part of your day is reliably your sharpest, tell Pendi when. Demanding work gets routed
			into it, and the taper after it is protected. However that window comes about is your
			business.
		</p>
		{#if windowOn && $formData.focusStyle?.focusWindow}
			<Form.Field {form} name="focusStyle.focusWindow.start">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>It usually runs</Form.Label>
						<div class="pt-1" {...props}>
							<TimeRangeField
								start={windowStart}
								end={windowEnd}
								onStartChange={setWindowStart}
								onEndChange={setWindowEnd}
								minMinutes={30}
								hour12={prefs.current.clock === '12h'}
								startLabel="Window starts around"
								endLabel="Window ends around"
							/>
						</div>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		{/if}
	</div>
</div>
