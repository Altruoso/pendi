<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { SuperForm } from 'sveltekit-superforms';
	import { OnboardingProfile, type GeneratedDayPlan, type PlanBlock } from '@pendi/types';
	import * as Dialog from '@pendi/ui/dialog';
	import Loader from '@pendi/ui/loader';
	import { generateDayPlan } from '@pendi/engine';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Label } from '@pendi/ui/label';
	import StepProgress from '@pendi/ui/step-progress';
	import DayTimeline from '@pendi/ui/day-timeline';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { resolve } from '$app/paths';
	import PersonalFields from './settings/personal-fields.svelte';
	import AboutYouFields from './settings/about-you-fields.svelte';
	import AvatarField from './settings/avatar-field.svelte';
	import FocusStyleQuick from './settings/focus-style-quick.svelte';
	import CommitmentsEditor from './settings/commitments-editor.svelte';
	import AmenitiesEditor from './settings/amenities-editor.svelte';
	import GoalsEditor from './settings/goals-editor.svelte';
	import { prefs } from '$lib/prefs.svelte.js';
	import { consentNow, hasPendingConsent, setPendingConsent } from '$lib/consent.js';
	import {
		ACT1_FIELDS,
		ACT1_STEPS,
		finishRefusal,
		missingAnswer,
		missingAnswerOn,
		subFor,
		type Act1Requirement,
		type WizardStop
	} from './onboarding-wizard-nav.js';

	// The shared profile wizard — the three narrative acts (who you are → what you
	// do → what you have to do it) plus a closing "first look": a real sample day
	// the deterministic engine builds from the in-progress form, given BEFORE any
	// save is asked for. Both the web onboarding page and the native
	// /welcome/profile route mount this so the act orchestration lives in ONE
	// place. Each shell keeps only what differs: web owns the account/save step +
	// email-verification + saveProfile; native owns prefill + api.saveProfile.
	//
	// `stepLabels` is the FULL progress label list (web appends its save step);
	// `stepOffset` is how many steps precede Act 1, so the progress line reads
	// correctly without the wizard knowing about the surrounding steps.
	let {
		form,
		loggedIn,
		localMode = false,
		stepLabels,
		stepOffset = 0,
		totalActs,
		initialAct = 1,
		initialSub = 1,
		saveError = '',
		onExit,
		exitLabel = 'Use a different account',
		chatFillBanner,
		consentSettled = false,
		onFinish,
		finishLabel,
		onActChange
	}: {
		form: SuperForm<OnboardingProfile>;
		loggedIn: boolean;
		localMode?: boolean;
		stepLabels: string[];
		stepOffset?: number;
		/** How many acts this wizard runs. Defaults to `stepLabels.length - stepOffset`
		 *  (the contiguous case). The web shell appends a non-act step (the account
		 *  save) to `stepLabels`, so it passes the real act count explicitly. */
		totalActs?: number;
		/** Which act to start on (a shell resumes mid-wizard after redirects). */
		initialAct?: number;
		/** Which act-1 micro-step to start on (draft resume; clamped internally). */
		initialSub?: number;
		saveError?: string;
		/** Optional bail-out: leave onboarding without finishing (e.g. sign out to
		 *  log in with a different account). Shown as a subtle header link — the
		 *  wizard traps you otherwise, since Back is disabled on the first step. */
		onExit?: () => void;
		exitLabel?: string;
		/** Optional accelerator shown atop the "what you do / have" acts: a host
		 *  (web onboarding) offers "let Pendi set this up" chat-fill here. Native and
		 *  local leave it unset, so nothing renders and the flow is manual-only. */
		chatFillBanner?: Snippet;
		/** Consent is already recorded (e.g. chat-fill saved the profile early) — so
		 *  don't re-prompt for it when the user steps Back to act 1. */
		consentSettled?: boolean;
		/** When set, the final act's primary button calls this instead of submitting
		 *  the form — the web guest flow routes Finish into its account/save step. */
		onFinish?: () => void;
		/** Label for the final act's primary button ('Finish setup' by default). */
		finishLabel?: string;
		/** Reports act (and act-1 micro-step) changes so the shell can snapshot
		 *  progress for draft resume. */
		onActChange?: (act: number, sub?: number) => void;
	} = $props();

	const { form: formData, errors, validate, enhance, submitting } = form;

	// Act copy for acts 2+ (indexed act - 2) — each references the one before it
	// (progressive specificity). Act 1 has no single header at all: its
	// micro-steps below each bring their own one-line question, so the first
	// screens never read as a wall.
	const ACT_COPY: [string, string][] = [
		[
			'What fills your days?',
			'First the things that are set, then the ones you choose. Pendi fits the chosen around the fixed.'
		],
		[
			'What you have to do it',
			'Answers to what you just told us, so even a rainy day has options. All optional.'
		],
		[
			'A first look at your day',
			'Built from what you told us, before you even begin. Every block stays yours to change once your days start.'
		]
	];

	// Act 1's micro-steps — one topic per screen — live in onboarding-wizard-nav
	// with the routing that reads them, so the screen that RENDERS a field and
	// the router that sends a person to it can never name two different places.
	const SUB_COUNT = ACT1_STEPS.length;

	// 1..actCount; the LAST act is the sample-day preview (with a recap fallback).
	let act = $state(initialAct);
	let sub = $state(Math.min(Math.max(initialSub, 1), SUB_COUNT));
	const actCount = $derived(totalActs ?? stepLabels.length - stepOffset);
	const globalStep = $derived(stepOffset + act);
	$effect(() => {
		onActChange?.(act, sub);
	});

	// The clock-format example teaches the difference instead of assuming it.
	const clockExample = $derived(prefs.current.clock === '12h' ? '2:30 PM' : '14:30');

	/** "HH:mm" → the user's clock format (display only; values stay canonical). */
	function fmtTime(t: string | undefined): string {
		if (!t) return '';
		if (prefs.current.clock !== '12h') return t;
		const [h = 0, m = 0] = t.split(':').map(Number);
		const meridiem = h < 12 ? 'AM' : 'PM';
		const h12 = h % 12 === 0 ? 12 : h % 12;
		return `${h12}:${String(m).padStart(2, '0')} ${meridiem}`;
	}

	// Consent is normally captured at the account/save step. A user who arrives
	// already signed-in without one (social login, resumed signup) must accept
	// here before finishing. Local mode has no account, so never needs it.
	let over13 = $state(false);
	let acceptedLegal = $state(false);
	let consentError = $state('');
	const needsInlineConsent = $derived(
		!localMode && loggedIn && !consentSettled && !hasPendingConsent()
	);

	let formEl = $state<HTMLFormElement>();

	// Why the final act refused to submit (see `finish`). Cleared by the next step
	// the person takes, so it never outlives the thing it is about.
	let finishError = $state('');

	/** Paint an unanswered question on the field that asks it. */
	function paint(missing: Act1Requirement) {
		$errors[missing.field] = [missing.message];
	}

	async function next() {
		finishError = '';
		if (act === 1) {
			// Validate just THIS micro-step's fields — one question, one answer,
			// one gentle error at a time. What the schema won't refuse on its own
			// (an empty `dob`, optional there for legacy profiles) is asked for by
			// ACT1_REQUIRED, which Finish reads too, so the two gates can't drift.
			const missingHere = missingAnswerOn(sub, $formData);
			if (missingHere) {
				paint(missingHere);
				return;
			}
			const subResults = await Promise.all(ACT1_STEPS[sub - 1].gates.map((f) => validate(f)));
			if (subResults.some((errs) => errs && errs.length)) return;
			if (sub < SUB_COUNT) {
				sub += 1;
				return;
			}
			// Leaving act 1: consent (when owed) plus a whole-act safety validate,
			// in case a resume skipped a micro-step.
			if (needsInlineConsent) {
				if (!(over13 && acceptedLegal)) {
					consentError = 'Please confirm your age and accept the Privacy Policy and Terms.';
					return;
				}
				// Record acceptance now; the final save picks it up via takePendingConsent().
				setPendingConsent(consentNow());
			}
			const missing = missingAnswer($formData);
			if (missing) {
				paint(missing);
				sub = subFor(missing.field);
				return;
			}
			const results = await Promise.all(ACT1_FIELDS.map((f) => validate(f)));
			const failing = ACT1_FIELDS.filter((_, i) => results[i] && results[i]!.length);
			if (failing.length) {
				// Jump to the micro-step that OWNS the first failing field — an error
				// rendered on a hidden screen reads as a dead Continue button.
				sub = subFor(failing[0]);
				return;
			}
		}
		if (act === actCount - 1) enterFirstLook();
		act = Math.min(act + 1, actCount);
	}
	// A short, HONEST processing beat entering the first-look act: the engine
	// genuinely just built the day from their answers — the beat gives the
	// reveal a breath instead of a teleport. Purely visual, never blocks input
	// on any other screen, and Back skips straight out of it.
	let shaping = $state(false);
	let shapingTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(shapingTimer));
	function enterFirstLook() {
		// Only when there IS a day to reveal — the sparse-data recap must never
		// sit behind a "shaping your day" promise it can't keep. Same rule the
		// preview itself applies (computeSample), so the two can't drift.
		if (!computeSample()) return;
		shaping = true;
		clearTimeout(shapingTimer);
		shapingTimer = setTimeout(() => (shaping = false), 1100);
	}

	// Tapping a block on the first-look timeline opens its detail card: on a
	// phone the blocks are too narrow to carry their title AND the warm line,
	// so the tap is where the full text lives. A passive read-only popup — the
	// sanctioned bare-Dialog case — never an editor (the preview isn't a plan
	// yet; editing arrives with the real day view).
	let detailBlock = $state<PlanBlock | null>(null);
	const blockTime = (iso: string): string => fmtTime(iso.slice(11, 16));

	function back() {
		finishError = '';
		if (act === 1) {
			sub = Math.max(sub - 1, 1);
			return;
		}
		shaping = false;
		clearTimeout(shapingTimer);
		if (act === 2) {
			// Re-enter act 1 on its LAST micro-step, mirroring where Continue left.
			act = 1;
			sub = SUB_COUNT;
			return;
		}
		act = Math.max(act - 1, 1);
	}

	/** True only across the check — a second click must not start a second one. */
	let checking = $state(false);
	// The final act submits the profile (unless the shell routed Finish elsewhere
	// via `onFinish`). requestSubmit (not submit) so use:enhance intercepts and
	// the SPA onUpdate save in the shell runs; a native submit() would bypass both.
	//
	// It validates BEFORE submitting, for the reason both shells that own their
	// own finish do (web's `finalize`, native's `finalizeNative`): both shells'
	// SPA `onUpdate` returns on an invalid form, and this act renders no fields, so a
	// submit that fails validation here paints its errors onto inputs that are not
	// mounted and shows the person a button that did nothing. So the refusal is
	// said in one sentence and the person is put on the screen that owns the
	// offending field — the same answer, now on the wizard's own path instead of
	// only on the two that a shell supplies.
	//
	// It asks ACT1_REQUIRED the same question Continue asks, too. The schema is
	// the looser of the two (an empty `dob` parses, for the legacy profiles that
	// carry only `age`), so a save gated on the schema alone would accept what
	// Continue refuses — and "you cannot reach the last act without one" is a
	// property of walking through act 1, not of the wizard: `initialAct` is a
	// supported way in, and it skips that gate entirely.
	async function finish() {
		if (checking || $submitting) return;
		finishError = '';
		checking = true;
		let stop: WizardStop | null = null;
		try {
			// `update: true` paints every error, including on fields the person never
			// touched, so the screen they land on says what is wrong.
			const result = await form.validateForm({ update: true });
			const refusal = finishRefusal({
				valid: result.valid,
				errors: result.errors,
				data: $formData,
				actCount
			});
			if (refusal) {
				// An unanswered question has no schema error to paint, and the validate
				// above has just repainted every field from the schema — so this goes
				// after it, never before.
				if (refusal.missing) paint(refusal.missing);
				stop = refusal.stop;
			}
		} finally {
			checking = false;
		}
		if (stop) {
			shaping = false;
			clearTimeout(shapingTimer);
			act = stop.act;
			sub = stop.sub;
			// The same sentence both shells say, so a refused save reads the same
			// wherever the flow runs.
			finishError = 'A detail needs another look before we can save.';
			return;
		}
		formEl?.requestSubmit();
	}

	// Act 1's micro-steps have no submit button, so Enter in a lone text input
	// would fire the browser's IMPLICIT whole-form submission (superforms would
	// then validate everything at once). Catch it and do what Continue does —
	// advance one micro-step. Only plain text-like inputs qualify: pickers,
	// toggles, and textareas keep their own keys, and portaled surfaces (the
	// location search) never bubble through this form anyway.
	function onFormKeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter' || e.isComposing || act !== 1) return;
		const el = e.target;
		if (!(el instanceof HTMLInputElement)) return;
		if (['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range'].includes(el.type))
			return;
		e.preventDefault();
		void next();
	}

	// ── The sample day (reciprocity: give a real result before the ask) ──────
	// The deterministic engine builds today's plan from the in-progress form —
	// zero AI keys, zero network. Too little/invalid data (or a surprisingly
	// thin plan) degrades to the recap card, never an empty calendar.
	function computeSample(): GeneratedDayPlan | null {
		const parsed = OnboardingProfile.safeParse($formData);
		if (!parsed.success) return null;
		try {
			const plan = generateDayPlan(parsed.data, today(getLocalTimeZone()).toString());
			return plan.blocks.length >= 3 ? plan : null;
		} catch {
			return null;
		}
	}
	const sampleDay = $derived.by((): GeneratedDayPlan | null =>
		act === actCount ? computeSample() : null
	);
</script>

<header class="mb-8 space-y-4">
	<div class="flex items-end justify-between gap-3">
		<!-- One StepProgress everywhere: minFill credits the defaulted start, and
		     the first step reads as encouragement, not a cold counter. -->
		<StepProgress
			class="min-w-0 flex-1"
			steps={stepLabels}
			current={globalStep}
			minFill={0.2}
			encouraging
			note={localMode ? 'local, on this device' : undefined}
		/>
		{#if onExit}
			<button
				type="button"
				class="shrink-0 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
				onclick={onExit}
			>
				{exitLabel}
			</button>
		{/if}
	</div>

	<div class="space-y-2">
		{#if act === 1}
			<!-- One question per screen: the micro-step's question IS the headline,
			     with a single line of context and quiet dots for the sub-position. -->
			<h1 class="font-display text-3xl font-semibold tracking-tight">
				{ACT1_STEPS[sub - 1].title}
			</h1>
			{#if sub === SUB_COUNT && needsInlineConsent}
				<p class="text-muted-foreground">
					Almost done. One quick agreement below; everything else is optional.
				</p>
			{:else if ACT1_STEPS[sub - 1].context}
				<p class="text-muted-foreground">{ACT1_STEPS[sub - 1].context}</p>
			{/if}
			<div class="flex items-center gap-1.5 pt-1">
				<span class="sr-only" aria-live="polite">Part {sub} of {SUB_COUNT}</span>
				{#each ACT1_STEPS as s, i (s.title)}
					<span
						aria-hidden="true"
						class="size-1.5 rounded-full transition-colors {i < sub ? 'bg-primary' : 'bg-muted'}"
					></span>
				{/each}
			</div>
		{:else}
			<h1 class="font-display text-3xl font-semibold tracking-tight">{ACT_COPY[act - 2][0]}</h1>
			<p class="text-muted-foreground">{ACT_COPY[act - 2][1]}</p>
		{/if}
	</div>
</header>

<form method="POST" use:enhance bind:this={formEl} onkeydown={onFormKeydown} class="space-y-8">
	{#if act === 1}
		<!-- The identity act, one micro-step at a time. -->
		{#if sub === 1}
			<PersonalFields {form} only="name" />
		{:else if sub === 2}
			<div class="space-y-5">
				<AboutYouFields {form} only="rhythm" />
				<!-- Clock format lives here, where times are on screen: it defaults
				     from the locale (a saved choice always wins — prefs), and flipping
				     it re-reads every time shown, so no screen ever asks about it. -->
				<div
					class="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/40 px-4 py-3"
				>
					<span class="text-sm text-muted-foreground">
						Times read as <span class="font-medium text-foreground">{clockExample}</span>
					</span>
					<SegmentedControl
						size="sm"
						class="w-auto"
						value={prefs.current.clock}
						onValueChange={(v) => {
							if (v === '12h' || v === '24h') prefs.set('clock', v);
						}}
						items={[
							{ value: '12h', label: '12-hour' },
							{ value: '24h', label: '24-hour' }
						]}
						aria-label="Clock format"
					/>
				</div>
			</div>
		{:else if sub === 3}
			<PersonalFields {form} only="birth" />
		{:else if sub === 4}
			<PersonalFields {form} only="location" />
		{:else}
			<!-- The optional enrichers, each its own small block — no required field
			     hides among them, so Continue is always a fine answer. -->
			<div class="space-y-6">
				{#if loggedIn || localMode}
					<AvatarField name={$formData.name} />
				{/if}
				<PersonalFields {form} only="cycle" />
				<AboutYouFields {form} only="extras" />
				<FocusStyleQuick {form} framed={false} />
			</div>
		{/if}
		{#if needsInlineConsent && sub === SUB_COUNT}
			<div class="space-y-3 rounded-xl border p-4">
				<p class="text-sm font-medium">One quick thing</p>
				<div class="flex items-start gap-2.5">
					<Checkbox bind:checked={over13} id="ob-over13" class="mt-0.5" />
					<Label for="ob-over13" class="font-normal">I am 13 or older.</Label>
				</div>
				<div class="flex items-start gap-2.5">
					<Checkbox bind:checked={acceptedLegal} id="ob-legal" class="mt-0.5" />
					<!-- `inline` overrides Label's default `flex`, which would otherwise
					     break this sentence-with-links into misaligned columns. -->
					<Label for="ob-legal" class="inline font-normal leading-snug">
						I agree to the
						<a
							href={resolve('/privacy')}
							target="_blank"
							rel="noreferrer"
							class="text-primary underline underline-offset-4">Privacy Policy</a
						>
						and
						<a
							href={resolve('/terms')}
							target="_blank"
							rel="noreferrer"
							class="text-primary underline underline-offset-4">Terms of Service</a
						>.
					</Label>
				</div>
				{#if consentError}<p class="text-sm text-destructive">{consentError}</p>{/if}
			</div>
		{/if}
	{:else if act === 2}
		<!-- Act 2 — what you do: the fixed anchors, then the chosen practices. An
		     optional chat-fill accelerator sits above (web only). -->
		{@render chatFillBanner?.()}
		<div class="space-y-3">
			<h2 class="font-display text-lg font-semibold tracking-tight">The fixed parts</h2>
			<p class="-mt-1 text-sm text-muted-foreground">
				Work, school, a standing class. Add any; skip if your days are open.
			</p>
			<CommitmentsEditor {form} />
		</div>
		<div class="space-y-3 border-t pt-6">
			<h2 class="font-display text-lg font-semibold tracking-tight">And the parts you reach for</h2>
			<GoalsEditor {form} variant="onboarding" />
		</div>
	{:else if act === 3}
		<!-- Act 3 — what you have to do it: seeded from the activities above. -->
		{@render chatFillBanner?.()}
		<AmenitiesEditor {form} goals={$formData.goals} />
	{:else}
		<!-- Final act — a real generated sample day (the engine's gift before any
		     ask), or a gentle recap when there's too little to build from. -->
		{#if shaping}
			<div
				class="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center"
				aria-live="polite"
			>
				<Loader size="md" />
				<p class="text-sm text-muted-foreground">Shaping your day from your answers…</p>
			</div>
		{:else if sampleDay}
			<div class="space-y-3">
				<div class="scroll-fade-y max-h-104 overflow-y-auto rounded-xl border p-3">
					<DayTimeline
						blocks={sampleDay.blocks}
						energyCurve={sampleDay.energyCurve}
						date={sampleDay.date}
						wake={$formData.wake}
						sleep={$formData.sleep}
						hour12={prefs.current.clock === '12h'}
						onEdit={(b) => (detailBlock = b)}
					/>
				</div>
				<p class="text-sm text-muted-foreground">
					A real plan, shaped from your answers just now. Tap any block for its full note. Save your
					setup to keep this day.
				</p>
			</div>
		{:else}
			<!-- The gentle recap: only what EXISTS gets a line (a skipped act never
			     reads back as a row of zeros), and starting light is framed as
			     exactly enough — the rhythm alone is a real starting point. -->
			<div class="rounded-xl border p-4">
				<p class="text-sm font-medium">Here's what Pendi will plan around</p>
				<p class="mt-2 text-sm text-muted-foreground">
					Pendi will start with your rhythm, awake {fmtTime($formData.wake)} to {fmtTime(
						$formData.sleep
					)}, and learn the rest as you go.
				</p>
				{#if $formData.commitments.length || $formData.goals.length || $formData.amenities.length}
					<ul class="mt-2 space-y-1.5 text-sm text-muted-foreground">
						{#if $formData.commitments.length}
							<li>
								{$formData.commitments.length}
								{$formData.commitments.length === 1 ? 'commitment' : 'commitments'}
							</li>
						{/if}
						{#if $formData.goals.length}
							<li>
								{$formData.goals.length}
								{$formData.goals.length === 1 ? 'practice' : 'practices'}
							</li>
						{/if}
						{#if $formData.amenities.length}
							<li>
								{$formData.amenities.length}
								{$formData.amenities.length === 1 ? 'thing you have' : 'things you have'}
							</li>
						{/if}
					</ul>
				{/if}
				<p class="mt-3 text-sm text-muted-foreground">
					Save your setup and Pendi builds your first day from it.
				</p>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					class="-ml-2 mt-2"
					onclick={() => (act = 2)}
				>
					<ChevronLeft class="mr-1 size-4" /> Add one thing first
				</Button>
			</div>
		{/if}
	{/if}

	<!-- This act's refusal to submit at all, or the shell's failure to save what
	     was submitted — the newer one, which is always the refusal, since it is
	     cleared before any submit can reach the shell. `alert` because the
	     refusal usually arrives with a change of screen, and a line that scrolls
	     into view unannounced is most of the silence this replaced. -->
	{#if finishError || saveError}
		<p class="text-sm text-destructive" role="alert">{finishError || saveError}</p>
	{/if}

	<div class="flex items-center justify-between border-t pt-5">
		<Button type="button" variant="ghost" onclick={back} disabled={act === 1 && sub === 1}>
			<ChevronLeft class="mr-1 size-4" /> Back
		</Button>
		{#if act < actCount}
			<!-- The last Continue says what it reveals (the CTA names the payoff,
			     not the mechanism) — everywhere else stays a plain step forward. -->
			<Button type="button" onclick={next}>
				{act === actCount - 1 ? 'See my first day' : 'Continue'}
				<ChevronRight class="ml-1 size-4" />
			</Button>
		{:else if onFinish}
			<Button type="button" onclick={onFinish}>
				{finishLabel ?? 'Continue'}
				<ChevronRight class="ml-1 size-4" />
			</Button>
		{:else}
			<Button type="button" onclick={finish} disabled={$submitting}>
				{$submitting ? 'Saving…' : (finishLabel ?? 'Finish setup')}
			</Button>
		{/if}
	</div>
</form>

<!-- The first-look block detail: the tapped block's full title and warm note,
     for the screens where the block itself is too narrow to carry them. A
     passive read-only card (the sanctioned bare-Dialog case, never an input
     surface) — the preview isn't a plan yet, so there is nothing to edit. -->
<Dialog.Root
	open={!!detailBlock}
	onOpenChange={(o) => {
		if (!o) detailBlock = null;
	}}
>
	<Dialog.Content class="max-w-sm">
		{#if detailBlock}
			<Dialog.Header>
				<Dialog.Title>{detailBlock.title}</Dialog.Title>
				<Dialog.Description>
					{blockTime(detailBlock.start)} to {blockTime(detailBlock.end)}
				</Dialog.Description>
			</Dialog.Header>
			{#if detailBlock.recommendation}
				<p class="text-sm leading-relaxed">{detailBlock.recommendation}</p>
			{/if}
			{#if detailBlock.activation?.firstStep}
				<p class="text-sm text-muted-foreground italic">
					Start small: {detailBlock.activation.firstStep}
				</p>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
