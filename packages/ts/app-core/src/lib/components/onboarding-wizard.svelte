<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { SuperForm } from 'sveltekit-superforms';
	import { OnboardingProfile, type GeneratedDayPlan } from '@pendi/types';
	import { generateDayPlan } from '@pendi/engine';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Label } from '@pendi/ui/label';
	import * as Collapsible from '@pendi/ui/collapsible';
	import StepProgress from '@pendi/ui/step-progress';
	import DayTimeline from '@pendi/ui/day-timeline';
	import { ChevronDown, ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { resolve } from '$app/paths';
	import PersonalFields from './settings/personal-fields.svelte';
	import AboutYouFields from './settings/about-you-fields.svelte';
	import FocusStyleQuick from './settings/focus-style-quick.svelte';
	import CommitmentsEditor from './settings/commitments-editor.svelte';
	import AmenitiesEditor from './settings/amenities-editor.svelte';
	import GoalsEditor from './settings/goals-editor.svelte';
	import { prefs } from '$lib/prefs.svelte.js';
	import { consentNow, hasPendingConsent, setPendingConsent } from '$lib/consent.js';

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
		insertedStepAfterAct,
		pauseAfterAct,
		onPause,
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
		 *  (the contiguous case). The web shell interleaves non-act steps (the trial
		 *  screen / the account save) into `stepLabels`, so it passes the real act
		 *  count explicitly. */
		totalActs?: number;
		/** Which act to start on (a shell resumes mid-wizard after trial/redirects). */
		initialAct?: number;
		/** A non-act step sits in `stepLabels` right after this act (web signed-in:
		 *  the trial step after act 1). Acts beyond it shift one slot in the progress
		 *  line, so Back to act 1 still reads "step 1", not the trial step. */
		insertedStepAfterAct?: number;
		/** After this act validates, hand control back to the shell instead of
		 *  advancing — the web shell shows the trial screen here, then re-mounts the
		 *  wizard at `initialAct`. Native/local leave it unset (no interruption). */
		pauseAfterAct?: number;
		onPause?: () => void;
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
		/** Reports act changes so the shell can snapshot progress (draft resume). */
		onActChange?: (act: number) => void;
	} = $props();

	const { form: formData, errors, validate, enhance, submitting } = form;

	// Act copy — each act references the one before it (progressive specificity).
	const ACT_COPY: [string, string][] = [
		[
			'Let’s start with you',
			'Pendi reads your energy from your rhythm: when you wake, when you wind down. The rest is yours to share or skip.'
		],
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

	// 1..actCount; the LAST act is the sample-day preview (with a recap fallback).
	let act = $state(initialAct);
	const actCount = $derived(totalActs ?? stepLabels.length - stepOffset);
	// Acts past an interleaved non-act step (the trial) shift one slot in the bar.
	const globalStep = $derived(
		stepOffset + act + (insertedStepAfterAct != null && act > insertedStepAfterAct ? 1 : 0)
	);
	$effect(() => {
		onActChange?.(act);
	});

	// Act 1's optional enrichers live behind one collapsed disclosure so the
	// first screen stays light; everything inside stays fully functional.
	let moreOpen = $state(false);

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

	// Act 1 ("Who you are") holds the only required, non-defaulted fields.
	const ACT1_FIELDS = ['name', 'dob', 'sex', 'wake', 'sleep', 'location.label'] as const;
	async function next() {
		if (act === 1) {
			// `dob` is optional in the schema (legacy profiles lack it); require it
			// explicitly here so an empty picker can't slip through.
			if (!$formData.dob) {
				$errors.dob = ['Please enter your date of birth.'];
				return;
			}
			if (needsInlineConsent) {
				if (!(over13 && acceptedLegal)) {
					consentError = 'Please confirm your age and accept the Privacy Policy and Terms.';
					return;
				}
				// Record acceptance now; the final save picks it up via takePendingConsent().
				setPendingConsent(consentNow());
			}
			const results = await Promise.all(ACT1_FIELDS.map((f) => validate(f)));
			if (results.some((errs) => errs && errs.length)) return;
		}
		// Web trial interstitial: once this act validates, hand back to the shell
		// (which paints the trial screen, then re-mounts the wizard at `initialAct`)
		// instead of advancing. `pauseAfterAct` is unset everywhere else.
		if (pauseAfterAct != null && act === pauseAfterAct) {
			onPause?.();
			return;
		}
		act = Math.min(act + 1, actCount);
	}
	function back() {
		act = Math.max(act - 1, 1);
	}

	// The final act submits the profile (unless the shell routed Finish elsewhere
	// via `onFinish`). requestSubmit (not submit) so use:enhance intercepts and
	// the SPA onUpdate save in the shell runs; a native submit() would bypass both.
	function finish() {
		formEl?.requestSubmit();
	}

	// ── The sample day (reciprocity: give a real result before the ask) ──────
	// The deterministic engine builds today's plan from the in-progress form —
	// zero AI keys, zero network. Too little/invalid data (or a surprisingly
	// thin plan) degrades to the recap card, never an empty calendar.
	const sampleDay = $derived.by((): GeneratedDayPlan | null => {
		if (act !== actCount) return null;
		const parsed = OnboardingProfile.safeParse($formData);
		if (!parsed.success) return null;
		try {
			const plan = generateDayPlan(parsed.data, today(getLocalTimeZone()).toString());
			return plan.blocks.length >= 3 ? plan : null;
		} catch {
			return null;
		}
	});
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
		<h1 class="font-display text-3xl font-semibold tracking-tight">{ACT_COPY[act - 1][0]}</h1>
		<p class="text-muted-foreground">{ACT_COPY[act - 1][1]}</p>
	</div>
</header>

<form method="POST" use:enhance bind:this={formEl} class="space-y-8">
	{#if act === 1}
		<!-- Required identity + rhythm only; the optional enrichers wait, folded. -->
		<PersonalFields {form} only="identity" avatar={loggedIn || localMode} />
		<AboutYouFields {form} only="rhythm" />
		<Collapsible.Root bind:open={moreOpen} class="rounded-xl border">
			<Collapsible.Trigger
				class="flex w-full items-center justify-between gap-3 p-4 text-left"
				aria-label="Tell Pendi a bit more (optional)"
			>
				<span class="min-w-0">
					<span class="block text-sm font-medium">
						Tell Pendi a bit more <span class="font-normal text-muted-foreground">(optional)</span>
					</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">
						Your cycle, social battery, a line about your life, how you focus. All skippable.
					</span>
				</span>
				<ChevronDown
					class="size-4 shrink-0 text-muted-foreground transition-transform {moreOpen
						? 'rotate-180'
						: ''}"
				/>
			</Collapsible.Trigger>
			<Collapsible.Content class="space-y-6 border-t px-4 pb-4 pt-4">
				<PersonalFields {form} only="cycle" />
				<AboutYouFields {form} only="extras" />
				<FocusStyleQuick {form} framed={false} />
			</Collapsible.Content>
		</Collapsible.Root>
		{#if needsInlineConsent}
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
		{#if sampleDay}
			<div class="space-y-3">
				<div class="max-h-104 overflow-y-auto rounded-xl border p-3">
					<DayTimeline
						blocks={sampleDay.blocks}
						energyCurve={sampleDay.energyCurve}
						date={sampleDay.date}
						wake={$formData.wake}
						sleep={$formData.sleep}
						hour12={prefs.current.clock === '12h'}
					/>
				</div>
				<p class="text-sm text-muted-foreground">
					A real plan, shaped from your answers just now. Save your setup to keep this day.
				</p>
			</div>
		{:else}
			<div class="rounded-xl border p-4">
				<p class="text-sm font-medium">Here's what Pendi will plan around</p>
				<ul class="mt-2 space-y-1.5 text-sm text-muted-foreground">
					<li>Awake roughly {$formData.wake}–{$formData.sleep}</li>
					<li>
						{$formData.commitments.length}
						{$formData.commitments.length === 1 ? 'commitment' : 'commitments'}
					</li>
					<li>
						{$formData.goals.length}
						{$formData.goals.length === 1 ? 'practice' : 'practices'}
					</li>
					<li>
						{$formData.amenities.length}
						{$formData.amenities.length === 1 ? 'thing you have' : 'things you have'}
					</li>
				</ul>
				<p class="mt-3 text-sm text-muted-foreground">
					Save your setup and Pendi builds your first day from it.
				</p>
			</div>
		{/if}
	{/if}

	{#if saveError}
		<p class="text-sm text-destructive">{saveError}</p>
	{/if}

	<div class="flex items-center justify-between border-t pt-5">
		<Button type="button" variant="ghost" onclick={back} disabled={act === 1}>
			<ChevronLeft class="mr-1 size-4" /> Back
		</Button>
		{#if act < actCount}
			<Button type="button" onclick={next}>
				Continue <ChevronRight class="ml-1 size-4" />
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
