<script lang="ts">
	import { toast } from 'svelte-sonner';
	import type { Commitment, ExamPlan, ExamSlot, Weekday } from '@pendi/types';
	import type { GoalPreset } from '@pendi/presets';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Input } from '@pendi/ui/input';
	import TimeField from '@pendi/ui/time-field';
	import Stepper from '@pendi/ui/stepper';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import { Plus, Sparkles, X } from '@lucide/svelte';
	import { PendiAiError } from '@pendi/client';
	import { api } from '$lib/api.js';
	import { subscription } from '$lib/subscription.svelte.js';
	import { WEEKDAYS } from '$lib/components/settings/labels.js';

	// The manual exam form — the real door (PRODUCT.md principle 7). Presets
	// only PREFILL it (catalogs go stale: dates shift, slots change, a hundred
	// other things) and AI autofill is just a faster way to fill the same
	// fields; everything is reviewed before save and stays editable after.
	let {
		open = $bindable(false),
		preset = null,
		plan = null,
		commitments = [],
		onSaved
	}: {
		open?: boolean;
		/** Prefill source for CREATE mode — never committed as-is. */
		preset?: GoalPreset | null;
		/** Edit mode: patch this existing plan. */
		plan?: ExamPlan | null;
		/** The user's fixed commitments — to warn when one clashes a window. */
		commitments?: Commitment[];
		onSaved: () => void;
	} = $props();

	type Win = { label: string; start: string; end: string };

	let label = $state('');
	let examDate = $state('');
	// Candidate sitting windows — practice rotates across these until confirmed.
	let windows = $state<Win[]>([{ label: 'Evening', start: '17:00', end: '19:00' }]);
	let durationMin = $state(60);
	let cadencePerWeek = $state(4);
	// Explicit study days (the goals-editor idiom): empty ⇒ Pendi spreads by
	// cadencePerWeek; picking days sets the cadence to their count; editing the
	// count clears them back to the spread. The user decides which days, always.
	let trainingDays = $state<Weekday[]>([]);
	// Coaching/tuition: fixed classes become obligation anchors on their days;
	// self-study flows around them.
	let coachingOn = $state(false);
	let coachingDays = $state<Weekday[]>(['MO', 'WE', 'FR']);
	let coachingStart = $state('18:00');
	let coachingEnd = $state('20:00');
	let busy = $state(false);
	// AI autofill — an optional accelerator; hidden once we learn there's no key.
	let aiBusy = $state(false);
	let aiHidden = $state(false);

	const defaultWindow = (): Win => ({ label: 'Evening', start: '17:00', end: '19:00' });
	const slotsToWins = (slots: readonly ExamSlot[]): Win[] =>
		slots.map((s) => ({ label: s.label, start: s.start, end: s.end }));

	// Re-seed on every open: plan (edit) > preset (prefill) > blank defaults.
	$effect(() => {
		if (!open) return;
		if (plan) {
			label = plan.label.replace(/ prep$/i, '');
			examDate = plan.examDate ?? '';
			windows = plan.config?.slots?.length ? slotsToWins(plan.config.slots) : [defaultWindow()];
			durationMin = plan.config?.durationMin ?? 60;
			cadencePerWeek = plan.config?.cadencePerWeek ?? 4;
			trainingDays = plan.config?.days ? [...plan.config.days] : [];
			const c = plan.config?.coaching;
			coachingOn = c != null;
			coachingDays = c ? [...c.days] : ['MO', 'WE', 'FR'];
			coachingStart = c?.start ?? '18:00';
			coachingEnd = c?.end ?? '20:00';
		} else if (preset?.exam) {
			label = preset.label.replace(/ prep$/i, '');
			examDate = '';
			windows = preset.exam.slots.length ? slotsToWins(preset.exam.slots) : [defaultWindow()];
			durationMin = preset.durationMin;
			cadencePerWeek = preset.cadencePerWeek;
			trainingDays = [];
			coachingOn = false;
			coachingDays = ['MO', 'WE', 'FR'];
			coachingStart = '18:00';
			coachingEnd = '20:00';
		} else {
			label = '';
			examDate = '';
			windows = [defaultWindow()];
			durationMin = 60;
			cadencePerWeek = 4;
			trainingDays = [];
			coachingOn = false;
			coachingDays = ['MO', 'WE', 'FR'];
			coachingStart = '18:00';
			coachingEnd = '20:00';
		}
	});

	// ── Sitting windows ──────────────────────────────────────────────────────
	/** A friendly label from the start hour (the confirm dropdown shows these). */
	function windowLabel(start: string): string {
		const h = Number(start.slice(0, 2));
		if (h < 12) return 'Morning';
		if (h < 16) return 'Afternoon';
		if (h < 20) return 'Evening';
		return 'Night';
	}
	function addWindow() {
		windows = [...windows, { label: 'Morning', start: '09:00', end: '12:00' }];
	}
	function removeWindow(i: number) {
		if (windows.length <= 1) return;
		windows = windows.filter((_, j) => j !== i);
	}
	function windowsPayload(): ExamSlot[] {
		return windows
			.filter((w) => w.start)
			.map((w) => ({ label: windowLabel(w.start), start: w.start, end: w.end || w.start }));
	}

	function toggleCoachingDay(d: Weekday) {
		coachingDays = coachingDays.includes(d)
			? coachingDays.filter((x) => x !== d)
			: [...coachingDays, d];
	}

	// Picked days ARE the cadence (goals-editor idiom); editing the count below
	// clears them back to the auto-spread.
	function toggleTrainingDay(d: Weekday) {
		trainingDays = trainingDays.includes(d)
			? trainingDays.filter((x) => x !== d)
			: [...trainingDays, d];
		if (trainingDays.length) cadencePerWeek = trainingDays.length;
	}

	// ── Weekly-load readout: self-study vs coaching (so the split is visible) ──
	const toMin = (t: string): number => {
		const [h, m] = t.split(':').map(Number);
		return (h || 0) * 60 + (m || 0);
	};
	const classMin = $derived.by(() => {
		const s = toMin(coachingStart);
		let e = toMin(coachingEnd);
		if (e <= s) e += 1440;
		return Math.min(480, Math.max(15, e - s));
	});
	const hoursish = (min: number): string => {
		const h = Math.round((min / 60) * 10) / 10;
		return `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
	};
	const selfStudyWeekMin = $derived(durationMin * (trainingDays.length || cadencePerWeek));
	const coachingWeekMin = $derived(coachingOn ? classMin * coachingDays.length : 0);

	/** The coaching payload the API wants — undefined when off / no days set. */
	function coachingPayload() {
		if (!coachingOn || coachingDays.length === 0) return undefined;
		return { days: coachingDays, start: coachingStart, end: coachingEnd };
	}

	/** A fixed commitment whose time overlaps one of the windows, if any — the
	 *  "sustained obligation blocks a slot" heads-up the user asked for. */
	function commitmentClash(): string | null {
		for (const w of windows) {
			const ws = toMin(w.start);
			const we = toMin(w.end || w.start);
			for (const c of commitments) {
				if (!c.days?.length) continue;
				if (toMin(c.start) < we && ws < toMin(c.end)) return c.label;
			}
		}
		return null;
	}

	async function autofill() {
		if (!label.trim() || aiBusy) return;
		aiBusy = true;
		try {
			const s = await api.suggestExam(label.trim());
			if (!s.aiAvailable) {
				aiHidden = true;
				toast.info('Connect an AI key to autofill, or just fill it in below.');
				return;
			}
			let filled = false;
			let foundWindows = 0;
			if (s.windows?.length) {
				// The AI looked up the exam's shifts — replace the windows with all
				// of them (the user can still add/remove/edit before saving).
				windows = s.windows.map((w) => ({
					label: w.label ?? '',
					start: w.start,
					end: w.end
				}));
				foundWindows = windows.length;
				filled = true;
			} else if (s.slotStart || s.slotEnd) {
				windows = [
					{
						label: '',
						start: s.slotStart ?? windows[0].start,
						end: s.slotEnd ?? windows[0].end
					},
					...windows.slice(1)
				];
				filled = true;
			}
			if (s.durationMin) {
				durationMin = s.durationMin;
				filled = true;
			}
			if (s.cadencePerWeek) {
				cadencePerWeek = s.cadencePerWeek;
				filled = true;
			}
			if (s.examDate) {
				examDate = s.examDate;
				filled = true;
			}
			if (filled) {
				const base =
					s.note?.trim() || 'Filled in some starting points. Tweak anything before you save.';
				toast.success(foundWindows > 1 ? `Found ${foundWindows} sitting windows. ${base}` : base);
			} else {
				toast.info("Couldn't find details for that one. Fill it in below.");
			}
		} catch (err) {
			if (err instanceof PendiAiError) {
				// Not entitled / over budget: hide the AI affordance and stay warm — the
				// manual form is the real door and keeps working either way.
				aiHidden = true;
				toast.info(
					err.isQuota
						? 'You’ve reached your Pendi AI limit for now. The form still works.'
						: 'Pendi AI can autofill this. The form still works either way.'
				);
			} else {
				toast.error("Couldn't reach the AI just now. The form still works.");
			}
		} finally {
			aiBusy = false;
		}
	}

	async function save() {
		if (!label.trim() || busy) return;
		busy = true;
		try {
			const wins = windowsPayload();
			if (plan) {
				await api.updateExamPlan(plan.id, {
					label: label.trim(),
					examDate: examDate || undefined,
					windows: wins,
					durationMin,
					cadencePerWeek,
					// null clears explicit days back to the auto-spread.
					days: trainingDays.length ? trainingDays : null,
					// null explicitly drops coaching when the toggle is off.
					coaching: coachingPayload() ?? null
				});
				toast.success('Updated. Practice re-tuned to match.');
			} else {
				await api.createExamPlan({
					// The preset id rides along for provenance; every field below
					// is the user's reviewed value and wins regardless.
					examId: preset?.id,
					label: label.trim(),
					examDate: examDate || undefined,
					windows: wins,
					durationMin,
					cadencePerWeek,
					days: trainingDays.length ? trainingDays : undefined,
					coaching: coachingPayload()
				});
				toast.success(
					wins.length > 1
						? `${label.trim()} is a pursuit now. Practice rotates across your ${wins.length} windows until you confirm a slot.`
						: `${label.trim()} is a pursuit now, an obligation, with practice pinned to the sitting time.`
				);
			}
			// Heads-up if a fixed commitment sits in one of the windows.
			const clash = commitmentClash();
			if (clash) {
				toast.info(
					`Heads up: "${clash}" overlaps one of your sitting windows. On those days you'll see both on your plan and choose which to do. Pendi won't quietly pick for you.`,
					{ duration: 8000 }
				);
			}
			open = false;
			onSaved();
		} catch {
			toast.error("Couldn't save the exam plan.");
		} finally {
			busy = false;
		}
	}
</script>

<ResponsiveModal
	bind:open
	title={plan ? `Edit ${plan.label.replace(/ prep$/i, '')}` : 'An exam or big deadline'}
	description="Becomes an obligation pursuit. Practice rotates across your candidate sitting windows until you confirm a slot, then it locks to that hour. Counted under your ceiling, never out of your own time, and every field stays editable later."
	contentClass="sm:max-w-md"
>
	<div class="space-y-4">
		<div class="space-y-1">
			<div class="flex items-center justify-between gap-2">
				<Label for="exam-label">What is it?</Label>
				{#if !aiHidden && subscription.aiEntitled}
					<!-- AI is the optional fast path; the form is the door. Fills the
						     same fields you could type, all still editable. Hidden for
						     unentitled users so a click can't hit a paywall 402. -->
					<Button
						type="button"
						variant="ghost"
						size="sm"
						class="h-auto gap-1 px-1.5 py-0.5 text-xs text-muted-foreground"
						disabled={!label.trim() || aiBusy}
						onclick={autofill}
					>
						<Sparkles class="size-3.5" />
						{aiBusy ? 'Filling…' : 'Autofill'}
					</Button>
				{/if}
			</div>
			<Input
				id="exam-label"
				bind:value={label}
				placeholder="CAT · GRE · AWS SAA · thesis defense"
			/>
		</div>

		<div class="space-y-1">
			<Label for="exam-date" class="text-xs">
				Date <span class="font-normal text-muted-foreground">(if known)</span>
			</Label>
			<Input id="exam-date" type="date" bind:value={examDate} />
		</div>

		<!-- Candidate sitting windows: practice rotates across them. -->
		<div class="space-y-1.5">
			<Label class="text-xs">Sitting windows</Label>
			<p class="text-[11px] leading-relaxed text-muted-foreground">
				Many exams offer more than one shift, fixed only close to the date. List every window it
				could sit in. Practice rotates across them so you're trained for whichever lands.
			</p>
			<div class="space-y-1.5">
				{#each windows as w, i (i)}
					<div class="flex items-center gap-1.5">
						<TimeField bind:value={w.start} class="min-w-0" />
						<span class="text-xs text-muted-foreground">–</span>
						<TimeField bind:value={w.end} class="min-w-0" />
						<button
							type="button"
							class="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-destructive disabled:opacity-30"
							aria-label="Remove window"
							disabled={windows.length <= 1}
							onclick={() => removeWindow(i)}
						>
							<X class="size-3.5" />
						</button>
					</div>
				{/each}
			</div>
			<button
				type="button"
				class="inline-flex items-center gap-1 text-xs text-primary transition-colors hover:underline"
				onclick={addWindow}
			>
				<Plus class="size-3.5" /> Add another window
			</button>
		</div>

		<div class="grid grid-cols-2 gap-3">
			<div class="space-y-1">
				<Label for="exam-dur" class="text-xs">Self-study length (min)</Label>
				<Stepper
					id="exam-dur"
					min={15}
					max={480}
					step={15}
					suffix="min"
					allowEmpty={false}
					aria-label="Self-study length in minutes"
					value={durationMin}
					onValueChange={(v) => (durationMin = v ?? durationMin)}
				/>
			</div>
			<div class="space-y-1">
				<Label for="exam-cad" class="text-xs">Self-study / week</Label>
				<Stepper
					id="exam-cad"
					min={1}
					max={7}
					allowEmpty={false}
					aria-label="Self-study sessions per week"
					value={cadencePerWeek}
					onValueChange={(v) => {
						cadencePerWeek = v ?? cadencePerWeek;
						trainingDays = [];
					}}
				/>
			</div>
		</div>

		<!-- Study days: your explicit choice. Pendi never decides which days
			     are free — pick them, or leave blank to spread by the count above. -->
		<div class="space-y-1">
			<Label class="text-xs">
				Study days <span class="font-normal text-muted-foreground">(optional)</span>
			</Label>
			<div class="flex flex-wrap gap-1.5">
				{#each WEEKDAYS as d (d.v)}
					<button
						type="button"
						onclick={() => toggleTrainingDay(d.v)}
						class={'rounded-full border px-3 py-1 text-xs transition-colors ' +
							(trainingDays.includes(d.v)
								? 'border-primary bg-primary text-primary-foreground'
								: 'bg-muted text-muted-foreground hover:bg-muted/70')}
					>
						{d.l}
					</button>
				{/each}
			</div>
			<p class="text-xs text-muted-foreground">
				{#if trainingDays.length}
					Studying the <span class="font-medium text-foreground"
						>{trainingDays.length} {trainingDays.length === 1 ? 'day' : 'days'}</span
					> you picked. Change the count above to let Pendi spread it instead.
				{:else}
					Leave blank and Pendi spreads {cadencePerWeek}×/week, or pick the exact days you'll study.
				{/if}
			</p>
		</div>

		<!-- Coaching / tuition: fixed classes the engine anchors the week to. -->
		<div class="space-y-3 rounded-lg border p-3">
			<div class="flex items-center justify-between gap-2">
				<Label for="coaching-on" class="text-sm">Also taking coaching / tuition?</Label>
				<Switch id="coaching-on" bind:checked={coachingOn} />
			</div>
			{#if coachingOn}
				<div class="space-y-1">
					<Label class="text-xs">Class days</Label>
					<div class="flex flex-wrap gap-1.5">
						{#each WEEKDAYS as d (d.v)}
							<button
								type="button"
								onclick={() => toggleCoachingDay(d.v)}
								class={'rounded-full border px-3 py-1 text-xs transition-colors ' +
									(coachingDays.includes(d.v)
										? 'border-primary bg-primary text-primary-foreground'
										: 'bg-muted text-muted-foreground hover:bg-muted/70')}
							>
								{d.l}
							</button>
						{/each}
					</div>
					{#if !coachingDays.length}
						<p class="text-xs text-muted-foreground">Pick at least one class day.</p>
					{/if}
				</div>
				<div class="space-y-1">
					<Label class="text-xs">Class time</Label>
					<div class="flex items-center gap-1.5">
						<TimeField bind:value={coachingStart} class="min-w-0" />
						<span class="text-xs text-muted-foreground">–</span>
						<TimeField bind:value={coachingEnd} class="min-w-0" />
					</div>
				</div>
			{/if}
			<p class="text-xs text-muted-foreground">
				{#if coachingOn && coachingDays.length}
					Weekly load: <span class="font-medium text-foreground"
						>Coaching {hoursish(coachingWeekMin)}</span
					>
					·
					<span class="font-medium text-foreground">Self-study {hoursish(selfStudyWeekMin)}</span>.
					Classes anchor the week; self-study fills the gaps around them.
				{:else}
					Self-study only: <span class="font-medium text-foreground"
						>{hoursish(selfStudyWeekMin)}/week</span
					>. Turn this on if you also attend coaching or tuition; those become fixed blocks on your
					days.
				{/if}
			</p>
		</div>

		<p class="text-xs text-muted-foreground">
			Rotating practice across the candidate windows trains your mind to be sharp at each, so
			whichever time the exam lands on, you're ready. {plan
				? ''
				: 'Pendi reminds you to confirm the real slot when admit cards land.'}
		</p>
		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Button type="button" disabled={busy || !label.trim()} onclick={save}>
				{busy ? 'Saving…' : plan ? 'Save changes' : 'Start the pursuit'}
			</Button>
		</div>
	</div>
</ResponsiveModal>
