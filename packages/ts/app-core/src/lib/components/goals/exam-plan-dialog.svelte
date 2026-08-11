<script lang="ts">
	import { z } from 'zod';
	import { toast } from 'svelte-sonner';
	import { ClockTime, Weekday, type Commitment, type ExamPlan, type ExamSlot } from '@pendi/types';
	import type { GoalPreset } from '@pendi/presets';
	import { superForm, defaults, setError } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import TimeField from '@pendi/ui/time-field';
	import Stepper from '@pendi/ui/stepper';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import { Plus, Sparkles, X } from '@lucide/svelte';
	import { PendiAiError } from '@pendi/client';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { subscription } from '$lib/subscription.svelte.js';
	import { WEEKDAYS } from '$lib/components/settings/labels.js';
	import {
		CadencePerWeekField,
		coachingCreate,
		coachingUpdate,
		DurationMinField,
		examDateCreate,
		examDateUpdate,
		ExamLabelField,
		windowLabel,
		windowsPayload
	} from './exam-plan-payload.js';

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

	type Win = { start: string; end: string };

	/**
	 * The form's own flat schema, and deliberately NOT derived from
	 * `CreateExamPlanRequest`.
	 *
	 * That request carries a `.refine()` ("pass examId or describe the exam"),
	 * and `.omit()`/`.partial()`/`.pick()` on a refined Zod schema THROW at
	 * module evaluation — a failure `tsc` cannot see and that takes the whole
	 * bundle down at import. So this states the fields the person actually fills
	 * and `onUpdate` assembles the request from them, exactly as `hangout-form`
	 * does with its recurrence union. The bounds are copied from the DTO on
	 * purpose: what the server enforces is what the person is told, in the field,
	 * before a round trip spends their time.
	 */
	const ExamForm = z
		.object({
			// Bound AND sentences in `exam-plan-payload`, where a test can read them,
			// with the ceiling itself read off the DTO rather than restated here.
			label: ExamLabelField,
			// Optional, so "" is a real answer. Validated rather than capped by an
			// `Input` attribute so a pasted-in date is corrected out loud instead of
			// being trimmed behind the person's back.
			examDate: z
				.string()
				.refine(
					(v) => v === '' || z.iso.date().safeParse(v).success,
					'Use a date like 2026-05-14.'
				),
			// Candidate sitting windows — practice rotates across these until the
			// slot is confirmed, so the list is the thing and `.min(1)` is real.
			windows: z
				.array(z.object({ start: ClockTime, end: ClockTime }))
				.min(1, 'Keep at least one window it could sit in.'),
			// Bounds AND the sentences shown when one is missed — both in
			// `exam-plan-payload`, where a test can read them.
			durationMin: DurationMinField,
			cadencePerWeek: CadencePerWeekField,
			// Explicit study days: empty ⇒ Pendi spreads by cadencePerWeek; picking
			// days sets the cadence to their count; editing the count clears them
			// back to the spread. The user decides which days, always.
			trainingDays: z.array(Weekday).max(7),
			// Coaching/tuition: fixed classes become obligation anchors on their
			// days, and self-study flows around them.
			coachingOn: z.boolean(),
			coachingDays: z.array(Weekday).max(7),
			coachingStart: ClockTime,
			coachingEnd: ClockTime
		})
		.superRefine((v, ctx) => {
			// The state that used to delete coaching on save. It is a question the
			// form cannot answer — "on, but on no days" is not a week — so it is
			// asked here rather than resolved by throwing something away.
			if (v.coachingOn && v.coachingDays.length === 0) {
				ctx.addIssue({
					code: 'custom',
					path: ['coachingDays'],
					message: 'Pick at least one class day, or turn coaching off.'
				});
			}
		});

	const defaultWindow = (): Win => ({ start: '17:00', end: '19:00' });
	const slotsToWins = (slots: readonly ExamSlot[]): Win[] =>
		slots.map((s) => ({ start: s.start, end: s.end }));

	/** plan (edit) > preset (prefill) > blank defaults. */
	function seed(): z.infer<typeof ExamForm> {
		if (plan) {
			const c = plan.config?.coaching;
			return {
				label: plan.label.replace(/ prep$/i, ''),
				examDate: plan.examDate ?? '',
				windows: plan.config?.slots?.length ? slotsToWins(plan.config.slots) : [defaultWindow()],
				durationMin: plan.config?.durationMin ?? 60,
				cadencePerWeek: plan.config?.cadencePerWeek ?? 4,
				trainingDays: plan.config?.days ? [...plan.config.days] : [],
				coachingOn: c != null,
				coachingDays: c ? [...c.days] : ['MO', 'WE', 'FR'],
				coachingStart: c?.start ?? '18:00',
				coachingEnd: c?.end ?? '20:00'
			};
		}
		return {
			label: preset?.exam ? preset.label.replace(/ prep$/i, '') : '',
			examDate: '',
			windows: preset?.exam?.slots.length ? slotsToWins(preset.exam.slots) : [defaultWindow()],
			durationMin: preset?.exam ? preset.durationMin : 60,
			cadencePerWeek: preset?.exam ? preset.cadencePerWeek : 4,
			trainingDays: [],
			coachingOn: false,
			coachingDays: ['MO', 'WE', 'FR'],
			coachingStart: '18:00',
			coachingEnd: '20:00'
		};
	}

	// AI autofill — an optional accelerator; hidden once we learn there's no key.
	let aiBusy = $state(false);
	let aiHidden = $state(false);

	const form = superForm(defaults(seed(), zod4(ExamForm)), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(ExamForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			const d = f.data;
			const wins = windowsPayload(d.windows);
			const coaching = {
				on: d.coachingOn,
				days: d.coachingDays,
				start: d.coachingStart,
				end: d.coachingEnd
			};
			try {
				if (plan) {
					const drop = coachingUpdate(coaching);
					await api.updateExamPlan(plan.id, {
						label: d.label,
						// null clears a date entered by mistake — see `examDateUpdate`.
						examDate: examDateUpdate(d.examDate),
						windows: wins,
						durationMin: d.durationMin,
						cadencePerWeek: d.cadencePerWeek,
						// null clears explicit days back to the auto-spread.
						days: d.trainingDays.length ? d.trainingDays : null,
						// Three answers, one of which is "don't touch it" — see
						// `coachingUpdate`. Spread rather than assigned so absent stays
						// absent instead of riding along as an explicit `undefined`.
						...(drop !== undefined ? { coaching: drop } : {})
					});
					toast.success('Updated. Practice re-tuned to match.');
				} else {
					await api.createExamPlan({
						// The preset id rides along for provenance; every field below
						// is the user's reviewed value and wins regardless.
						examId: preset?.id,
						label: d.label,
						examDate: examDateCreate(d.examDate),
						windows: wins,
						durationMin: d.durationMin,
						cadencePerWeek: d.cadencePerWeek,
						days: d.trainingDays.length ? d.trainingDays : undefined,
						coaching: coachingCreate(coaching)
					});
					toast.success(
						wins.length > 1
							? `${d.label} is a pursuit now. Practice rotates across your ${wins.length} windows until you confirm a slot.`
							: `${d.label} is a pursuit now, an obligation, with practice pinned to the sitting time.`
					);
				}
				// Heads-up if a fixed commitment sits in one of the windows.
				const clash = commitmentClash(d.windows);
				if (clash) {
					toast.info(
						`Heads up: "${clash}" overlaps one of your sitting windows. On those days you'll see both on your plan and choose which to do. Pendi won't quietly pick for you.`,
						{ duration: 8000 }
					);
				}
				open = false;
				onSaved();
			} catch (e) {
				// In the form, not a toast: the modal is still open on the fields the
				// refusal is about, and the server's own reason beats our fallback
				// whenever it wrote one.
				setError(f, errorMessage(e, "Couldn't save the exam plan."));
			}
		}
	});
	const { form: formData, enhance, submitting, errors, reset } = form;

	// Re-seed whenever the modal opens for a (different) exam — the project-editor
	// idiom, keyed so that swapping `plan` or `preset` under an already-open modal
	// still reseeds, while a re-render never throws away what is being typed. A
	// plain `let`, not `$state`: the effect both reads and writes it, and the flag
	// is bookkeeping rather than something to react to.
	let seededFor: string | null = null;
	$effect(() => {
		if (!open) {
			seededFor = null;
			return;
		}
		const key = plan?.id ?? preset?.id ?? '__new__';
		if (seededFor === key) return;
		seededFor = key;
		reset({ data: seed() });
	});

	// ── Sitting windows ──────────────────────────────────────────────────────
	function addWindow() {
		$formData.windows = [...$formData.windows, { start: '09:00', end: '12:00' }];
	}
	function removeWindow(i: number) {
		if ($formData.windows.length <= 1) return;
		$formData.windows = $formData.windows.filter((_, j) => j !== i);
	}
	/**
	 * One sentence for the whole group.
	 *
	 * `$errors.windows` carries `_errors` for the array itself (our own "keep at
	 * least one") and a numeric key per row for the times inside it. A row's
	 * failure is `ClockTime`'s, whose message is the pattern — "HH:MM" — which is
	 * the shape of the field and not a thing to say to somebody. So the array's
	 * own message is passed through and a row's is answered in Pendi's words.
	 */
	const windowsError = $derived.by((): string | null => {
		const e: unknown = $errors.windows;
		if (!e || typeof e !== 'object') return null;
		const own = (e as { _errors?: string[] })._errors;
		if (own?.length) return own[0];
		for (const row of Object.values(e as Record<string, unknown>)) {
			if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
			for (const msgs of Object.values(row as Record<string, unknown>)) {
				if (Array.isArray(msgs) && msgs.length) {
					return 'Every window needs a start and an end.';
				}
			}
		}
		return null;
	});

	function toggleCoachingDay(d: Weekday) {
		$formData.coachingDays = $formData.coachingDays.includes(d)
			? $formData.coachingDays.filter((x) => x !== d)
			: [...$formData.coachingDays, d];
	}

	// Picked days ARE the cadence (goals-editor idiom); editing the count below
	// clears them back to the auto-spread.
	function toggleTrainingDay(d: Weekday) {
		const next = $formData.trainingDays.includes(d)
			? $formData.trainingDays.filter((x) => x !== d)
			: [...$formData.trainingDays, d];
		$formData.trainingDays = next;
		if (next.length) $formData.cadencePerWeek = next.length;
	}

	// ── Weekly-load readout: self-study vs coaching (so the split is visible) ──
	const toMin = (t: string): number => {
		const [h, m] = t.split(':').map(Number);
		return (h || 0) * 60 + (m || 0);
	};
	const classMin = $derived.by(() => {
		const s = toMin($formData.coachingStart);
		let e = toMin($formData.coachingEnd);
		if (e <= s) e += 1440;
		return Math.min(480, Math.max(15, e - s));
	});
	const hoursish = (min: number): string => {
		const h = Math.round((min / 60) * 10) / 10;
		return `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
	};
	const selfStudyWeekMin = $derived(
		$formData.durationMin * ($formData.trainingDays.length || $formData.cadencePerWeek)
	);
	const coachingWeekMin = $derived(
		$formData.coachingOn ? classMin * $formData.coachingDays.length : 0
	);

	/** A fixed commitment whose time overlaps one of the windows, if any — the
	 *  "sustained obligation blocks a slot" heads-up the user asked for. */
	function commitmentClash(windows: readonly Win[]): string | null {
		for (const w of windows) {
			const ws = toMin(w.start);
			const we = toMin(w.end);
			for (const c of commitments) {
				if (!c.days?.length) continue;
				if (toMin(c.start) < we && ws < toMin(c.end)) return c.label;
			}
		}
		return null;
	}

	async function autofill() {
		if (!$formData.label.trim() || aiBusy) return;
		aiBusy = true;
		try {
			const s = await api.suggestExam($formData.label.trim());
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
				$formData.windows = s.windows.map((w) => ({ start: w.start, end: w.end }));
				foundWindows = $formData.windows.length;
				filled = true;
			} else if (s.slotStart || s.slotEnd) {
				$formData.windows = [
					{
						start: s.slotStart ?? $formData.windows[0].start,
						end: s.slotEnd ?? $formData.windows[0].end
					},
					...$formData.windows.slice(1)
				];
				filled = true;
			}
			if (s.durationMin) {
				$formData.durationMin = s.durationMin;
				filled = true;
			}
			if (s.cadencePerWeek) {
				$formData.cadencePerWeek = s.cadencePerWeek;
				filled = true;
			}
			if (s.examDate) {
				$formData.examDate = s.examDate;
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
</script>

<ResponsiveModal
	bind:open
	title={plan ? `Edit ${plan.label.replace(/ prep$/i, '')}` : 'An exam or big deadline'}
	description="Becomes an obligation pursuit. Practice rotates across your candidate sitting windows until you confirm a slot, then it locks to that hour. Counted under your ceiling, never out of your own time, and every field stays editable later."
	contentClass="sm:max-w-md"
>
	<form method="POST" use:enhance class="space-y-4">
		<Form.Field {form} name="label">
			<Form.Control>
				{#snippet children({ props })}
					<div class="flex items-center justify-between gap-2">
						<Form.Label>What is it?</Form.Label>
						{#if !aiHidden && subscription.aiEntitled}
							<!-- AI is the optional fast path; the form is the door. Fills the
								     same fields you could type, all still editable. Hidden for
								     unentitled users so a click can't hit a paywall 402. -->
							<Button
								type="button"
								variant="ghost"
								size="sm"
								class="h-auto gap-1 px-1.5 py-0.5 text-xs text-muted-foreground"
								disabled={!$formData.label.trim() || aiBusy}
								onclick={autofill}
							>
								<Sparkles class="size-3.5" />
								{aiBusy ? 'Filling…' : 'Autofill'}
							</Button>
						{/if}
					</div>
					<Input
						{...props}
						bind:value={$formData.label}
						placeholder="CAT · GRE · AWS SAA · thesis defense"
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<Form.Field {form} name="examDate">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="text-xs">
						Date <span class="font-normal text-muted-foreground">(if known)</span>
					</Form.Label>
					<Input {...props} type="date" bind:value={$formData.examDate} />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<!-- Candidate sitting windows: practice rotates across them. -->
		<div class="space-y-1.5">
			<Label class="text-xs">Sitting windows</Label>
			<p class="text-[11px] leading-relaxed text-muted-foreground">
				Many exams offer more than one shift, fixed only close to the date. List every window it
				could sit in. Practice rotates across them so you're trained for whichever lands.
			</p>
			<div class="space-y-1.5">
				{#each $formData.windows as w, i (i)}
					<div class="flex items-center gap-1.5">
						<TimeField
							bind:value={$formData.windows[i].start}
							class="min-w-0"
							aria-label="Window {i + 1} start"
						/>
						<span class="text-xs text-muted-foreground">–</span>
						<TimeField
							bind:value={$formData.windows[i].end}
							class="min-w-0"
							aria-label="Window {i + 1} end"
						/>
						<button
							type="button"
							class="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-destructive disabled:opacity-30"
							aria-label="Remove the {windowLabel(w.start).toLowerCase()} window"
							disabled={$formData.windows.length <= 1}
							onclick={() => removeWindow(i)}
						>
							<X class="size-3.5" />
						</button>
					</div>
				{/each}
			</div>
			{#if windowsError}
				<p class="text-sm font-medium text-destructive">{windowsError}</p>
			{/if}
			<button
				type="button"
				class="inline-flex items-center gap-1 text-xs text-primary transition-colors hover:underline"
				onclick={addWindow}
			>
				<Plus class="size-3.5" /> Add another window
			</button>
		</div>

		<div class="grid grid-cols-2 gap-3">
			<Form.Field {form} name="durationMin">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs">Self-study length (min)</Form.Label>
						<Stepper
							id={props.id}
							name={props.name}
							min={15}
							max={480}
							step={15}
							suffix="min"
							allowEmpty={false}
							aria-label="Self-study length in minutes"
							value={$formData.durationMin}
							onValueChange={(v) => ($formData.durationMin = v ?? $formData.durationMin)}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field {form} name="cadencePerWeek">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs">Self-study / week</Form.Label>
						<Stepper
							id={props.id}
							name={props.name}
							min={1}
							max={7}
							allowEmpty={false}
							aria-label="Self-study sessions per week"
							value={$formData.cadencePerWeek}
							onValueChange={(v) => {
								$formData.cadencePerWeek = v ?? $formData.cadencePerWeek;
								$formData.trainingDays = [];
							}}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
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
						aria-pressed={$formData.trainingDays.includes(d.v)}
						class={'rounded-full border px-3 py-1 text-xs transition-colors ' +
							($formData.trainingDays.includes(d.v)
								? 'border-primary bg-primary text-primary-foreground'
								: 'bg-muted text-muted-foreground hover:bg-muted/70')}
					>
						{d.l}
					</button>
				{/each}
			</div>
			<p class="text-xs text-muted-foreground">
				{#if $formData.trainingDays.length}
					Studying the <span class="font-medium text-foreground"
						>{$formData.trainingDays.length}
						{$formData.trainingDays.length === 1 ? 'day' : 'days'}</span
					> you picked. Change the count above to let Pendi spread it instead.
				{:else}
					Leave blank and Pendi spreads {$formData.cadencePerWeek}×/week, or pick the exact days
					you'll study.
				{/if}
			</p>
		</div>

		<!-- Coaching / tuition: fixed classes the engine anchors the week to. -->
		<div class="space-y-3 rounded-lg border p-3">
			<div class="flex items-center justify-between gap-2">
				<Label for="coaching-on" class="text-sm">Also taking coaching / tuition?</Label>
				<Switch id="coaching-on" bind:checked={$formData.coachingOn} />
			</div>
			{#if $formData.coachingOn}
				<div class="space-y-1">
					<Label class="text-xs">Class days</Label>
					<div class="flex flex-wrap gap-1.5">
						{#each WEEKDAYS as d (d.v)}
							<button
								type="button"
								onclick={() => toggleCoachingDay(d.v)}
								aria-pressed={$formData.coachingDays.includes(d.v)}
								class={'rounded-full border px-3 py-1 text-xs transition-colors ' +
									($formData.coachingDays.includes(d.v)
										? 'border-primary bg-primary text-primary-foreground'
										: 'bg-muted text-muted-foreground hover:bg-muted/70')}
							>
								{d.l}
							</button>
						{/each}
					</div>
					<!-- The hint and the refusal are the same sentence, one just arrives
					     louder. Nothing here throws the coaching away to make the save
					     go through — see `coachingUpdate`. -->
					{#if $errors.coachingDays?.length}
						<p class="text-sm font-medium text-destructive">{$errors.coachingDays[0]}</p>
					{:else if !$formData.coachingDays.length}
						<p class="text-xs text-muted-foreground">Pick at least one class day.</p>
					{/if}
				</div>
				<div class="space-y-1">
					<Label class="text-xs">Class time</Label>
					<div class="flex items-center gap-1.5">
						<TimeField
							bind:value={$formData.coachingStart}
							class="min-w-0"
							aria-label="Class start"
						/>
						<span class="text-xs text-muted-foreground">–</span>
						<TimeField bind:value={$formData.coachingEnd} class="min-w-0" aria-label="Class end" />
					</div>
				</div>
			{/if}
			<p class="text-xs text-muted-foreground">
				{#if $formData.coachingOn && $formData.coachingDays.length}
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
		{#if $errors._errors?.length}
			<p class="text-sm font-medium text-destructive">{$errors._errors[0]}</p>
		{/if}
		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<!-- Live only on `submitting`: an empty name is answered with a sentence
			     under the field, never with a button that refuses to explain itself. -->
			<Form.Button disabled={$submitting}>
				{$submitting ? 'Saving…' : plan ? 'Save changes' : 'Start the pursuit'}
			</Form.Button>
		</div>
	</form>
</ResponsiveModal>
