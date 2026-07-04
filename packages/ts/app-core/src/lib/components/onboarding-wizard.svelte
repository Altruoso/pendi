<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import { cn } from '@pendi/ui';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Label } from '@pendi/ui/label';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { resolve } from '$app/paths';
	import PersonalFields from './settings/personal-fields.svelte';
	import AboutYouFields from './settings/about-you-fields.svelte';
	import FocusStyleQuick from './settings/focus-style-quick.svelte';
	import CommitmentsEditor from './settings/commitments-editor.svelte';
	import AmenitiesEditor from './settings/amenities-editor.svelte';
	import GoalsEditor from './settings/goals-editor.svelte';
	import { consentNow, hasPendingConsent, setPendingConsent } from '$lib/consent.js';

	// The shared profile wizard — the three narrative acts (who you are → what you
	// do → what you have to do it). Both the web onboarding page and the native
	// /welcome/profile route mount this so the act orchestration lives in ONE
	// place. Each shell keeps only what differs: web owns the account step +
	// email-verification + saveProfile; native owns prefill + api.saveProfile.
	//
	// `stepLabels` is the FULL progress label list (web prepends 'Account');
	// `stepOffset` is how many steps precede Act 1 (web: 1, native: 0), so the
	// progress line reads correctly without the wizard knowing about the account.
	let {
		form,
		loggedIn,
		localMode = false,
		stepLabels,
		stepOffset = 0,
		saveError = '',
		onExit,
		exitLabel = 'Use a different account'
	}: {
		form: SuperForm<OnboardingProfile>;
		loggedIn: boolean;
		localMode?: boolean;
		stepLabels: string[];
		stepOffset?: number;
		saveError?: string;
		/** Optional bail-out: leave onboarding without finishing (e.g. sign out to
		 *  log in with a different account). Shown as a subtle header link — the
		 *  wizard traps you otherwise, since Back is disabled on the first step. */
		onExit?: () => void;
		exitLabel?: string;
	} = $props();

	const { form: formData, errors, validate, enhance, submitting } = form;

	// Act copy — each act references the one before it (progressive specificity).
	const ACT_COPY: [string, string][] = [
		[
			'Let’s start with you',
			'Pendi reads your energy from your rhythm — when you wake, when you wind down. The rest is yours to share or skip.'
		],
		[
			'What fills your days?',
			'First the things that are set, then the ones you choose — Pendi fits the chosen around the fixed.'
		],
		[
			'What you have to do it',
			'Answers to what you just told us, so even a rainy day has options. All optional.'
		],
		[
			'Ready to start your days?',
			"Pendi will build your first plan from everything you've set up. You can change any of it later from settings."
		]
	];

	// 1..actCount; the LAST act is a review/confirm step (replaces the old dialog).
	let act = $state(1);
	const TOTAL = $derived(stepLabels.length);
	const actCount = $derived(stepLabels.length - stepOffset);
	const globalStep = $derived(stepOffset + act);

	// Consent is normally captured at the account step. A user who arrives
	// already signed-in without one (social login, resumed signup) must accept
	// here before finishing. Local mode has no account, so never needs it.
	let over13 = $state(false);
	let acceptedLegal = $state(false);
	let consentError = $state('');
	const needsInlineConsent = $derived(!localMode && loggedIn && !hasPendingConsent());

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
		act = Math.min(act + 1, actCount);
	}
	function back() {
		act = Math.max(act - 1, 1);
	}

	// The last act is the review/confirm step — finishing submits the profile.
	// requestSubmit (not submit) so use:enhance intercepts and the SPA onUpdate
	// save in the shell runs; a native submit() would bypass both.
	function finish() {
		formEl?.requestSubmit();
	}
</script>

<header class="mb-8 space-y-4">
	<!-- Slim segmented progress: one bar per step, filled as you go. -->
	<div class="space-y-1.5">
		<div class="flex gap-1.5">
			{#each stepLabels as label, i (label)}
				<div
					class={cn('h-1.5 flex-1 rounded-full', i < globalStep ? 'bg-primary' : 'bg-muted')}
				></div>
			{/each}
		</div>
		<div class="flex items-baseline justify-between gap-3">
			<p class="text-xs text-muted-foreground">
				Step {globalStep} of {TOTAL} · {stepLabels[globalStep - 1]}
				{#if localMode}<span class="ml-1">· local, on this device</span>{/if}
			</p>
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
	</div>

	<div class="space-y-2">
		<h1 class="font-display text-3xl font-semibold tracking-tight">{ACT_COPY[act - 1][0]}</h1>
		<p class="text-muted-foreground">{ACT_COPY[act - 1][1]}</p>
	</div>
</header>

<form method="POST" use:enhance bind:this={formEl} class="space-y-8">
	{#if act === 1}
		<PersonalFields {form} />
		<AboutYouFields {form} />
		<FocusStyleQuick {form} />
		{#if needsInlineConsent}
			<div class="space-y-3 rounded-xl border p-4">
				<p class="text-sm font-medium">One quick thing</p>
				<div class="flex items-start gap-2.5">
					<Checkbox bind:checked={over13} id="ob-over13" class="mt-0.5" />
					<Label for="ob-over13" class="font-normal">I am 13 or older.</Label>
				</div>
				<div class="flex items-start gap-2.5">
					<Checkbox bind:checked={acceptedLegal} id="ob-legal" class="mt-0.5" />
					<Label for="ob-legal" class="font-normal">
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
		<!-- Act 2 — what you do: the fixed anchors, then the chosen practices. -->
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
		<AmenitiesEditor {form} goals={$formData.goals} />
	{:else}
		<!-- Final act — a gentle recap before Pendi builds the first plan. -->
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
		</div>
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
		{:else}
			<Button type="button" onclick={finish} disabled={$submitting}>
				{$submitting ? 'Saving…' : 'Finish setup'}
			</Button>
		{/if}
	</div>
</form>
