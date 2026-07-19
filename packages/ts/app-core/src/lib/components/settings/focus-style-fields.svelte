<script lang="ts">
	/**
	 * The full attention-style editor (docs/ATTENTION_STYLE.md): five paired
	 * dials plus the optional peak-focus window. Each dial is a two-way segment;
	 * picking one tunes the engine, tapping it again clears it, and anything
	 * left unpicked means Pendi plans exactly the usual way. Never a diagnosis,
	 * never named back; the copy describes ways of working, not conditions.
	 */
	import type { SuperForm } from 'sveltekit-superforms';
	import type { FocusStyle, OnboardingProfile } from '@pendi/types';
	import * as Form from '@pendi/ui/form';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import TimeRangeField, { minutesToTime, timeToMinutes } from '@pendi/ui/time-range-field';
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
	// The segmented control owns the toggle-to-clear behaviour: tapping the
	// selected side hands back '' and the dial returns to unset.
	function setDial(key: DialKey, value: string) {
		const cur = styleOf();
		const next = { ...cur, [key]: value === '' ? undefined : value };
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
	// The window edits as start→end (same surface as every other time range);
	// the stored shape stays start+durationMin, derived both ways. A WRITABLE
	// derived: the schema bounds the window to 30 min..10 h, and when a clamp
	// leaves the STORED duration unchanged (a second out-of-range entry at a
	// bound) this wouldn't recompute, so a plain derived prop would keep
	// showing the rejected entry. The setters below assign the corrected
	// string unconditionally, keeping the field and the stored value in
	// agreement on every edit.
	let endDisplay = $derived.by(() => {
		const w = $formData.focusStyle?.focusWindow;
		if (!w) return '';
		const s = timeToMinutes(w.start);
		return s == null ? '' : minutesToTime(s + w.durationMin);
	});
	/** Bounded boost by design (docs/ATTENTION_STYLE.md): 30 min to 10 h. */
	const clampDuration = (d: number) => Math.min(600, Math.max(30, d === 0 ? 30 : d));
	function setWindowStart(v: string) {
		const cur = styleOf();
		if (!cur.focusWindow) return;
		const s = timeToMinutes(v);
		const e = timeToMinutes(endDisplay);
		if (s == null || e == null) {
			$formData.focusStyle = { ...cur, focusWindow: { ...cur.focusWindow, start: v } };
			return;
		}
		// Moving the start keeps the end anchored (matching how the commitment
		// range edits), so the duration re-derives from the fixed end, clamped
		// into bounds; the display snaps along with it.
		const durationMin = clampDuration((e - s + 1440) % 1440);
		$formData.focusStyle = { ...cur, focusWindow: { start: v, durationMin } };
		endDisplay = minutesToTime(s + durationMin);
	}
	function setWindowEnd(v: string) {
		const cur = styleOf();
		if (!cur.focusWindow) return;
		const s = timeToMinutes(cur.focusWindow.start);
		const e = timeToMinutes(v);
		if (s == null || e == null) return;
		const durationMin = clampDuration((e - s + 1440) % 1440);
		$formData.focusStyle = { ...cur, focusWindow: { ...cur.focusWindow, durationMin } };
		// Snap the display even when the clamped duration didn't change, so a
		// repeated out-of-range entry can never leave the field disagreeing
		// with what Pendi will actually use.
		endDisplay = minutesToTime(s + durationMin);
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
			<div class="pt-1">
				<Form.Field {form} name="focusStyle.focusWindow.start">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>When it usually runs</Form.Label>
							<div {...props}>
								<TimeRangeField
									start={$formData.focusStyle!.focusWindow!.start}
									bind:end={endDisplay}
									onStartChange={setWindowStart}
									onEndChange={setWindowEnd}
									hour12={prefs.current.clock === '12h'}
								/>
							</div>
						{/snippet}
					</Form.Control>
					<Form.Description>
						Windows run from 30 minutes up to 10 hours, so the end time snaps to fit.
					</Form.Description>
					<Form.FieldErrors />
				</Form.Field>
			</div>
		{/if}
	</div>
</div>
