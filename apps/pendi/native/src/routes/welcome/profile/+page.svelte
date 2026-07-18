<script lang="ts">
	// The profile wizard — the three narrative acts (who you are → what you do →
	// what you have). The account step lives in /welcome; this saves through the
	// active backend: POST /profile on remote modes, the embedded database on local.
	// The act orchestration is the shared <OnboardingWizard> (also used by web).
	//
	// Remote modes interleave the SAME trial step the web onboarding shows (the
	// shared <OnboardingPayment>), right after act 1: on iOS/Android it runs the
	// store payment sheet in place (StoreKit / Play — no card form, no external
	// checkout), on desktop native it opens Dodo hosted checkout. Skippable, and
	// it self-skips when billing is off or the user is already entitled. Local
	// mode has no account and nothing to bill, so the step never appears there.
	import { OnboardingProfile, type Amenity, type Sex } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import OnboardingWizard from '@pendi/app-core/components/onboarding-wizard';
	import OnboardingPayment from '@pendi/app-core/components/onboarding-payment';
	import {
		api,
		auth,
		markOnboarded,
		takePendingConsent,
		subscription,
		saveOnboardingDraft,
		peekOnboardingDraft,
		clearOnboardingDraft
	} from '@pendi/app-core';
	import { conn } from '$lib/conn.svelte';

	let saveError = $state('');

	// Whether the trial step applies at all: only remote (billable) modes.
	const billingApplies = conn.mode !== 'local';
	// The trial interstitial shows after act 1 validates; `paymentDone` flips once
	// the user has decided (subscribed, redeemed a code, or skipped) and re-mounts
	// the wizard at act 2. Skippable — the deterministic app is free.
	let showTrial = $state(false);
	let paymentDone = $state(false);

	// Progress labels: remote interleaves 'Your plan' (the trial step) after the
	// identity act, exactly like the web onboarding; local has nothing to sell.
	const steps = billingApplies
		? ['Who you are', 'Your plan', 'What you do', 'What you have', 'A first look']
		: ['Who you are', 'What you do', 'What you have', 'A first look'];

	const initialData = {
		name: '',
		// No age/dob default — the user picks a date of birth, which derives age.
		sex: 'prefer_not_to_say' as Sex,
		wake: '07:00',
		sleep: '23:00',
		amenities: [] as Amenity[],
		commitments: [],
		goals: [],
		location: { label: '' },
		cycle: { enabled: false, avgCycleLength: 28, lastPeriodStart: undefined },
		essentials: {}
	};

	const form = superForm(defaults(initialData, zod4(OnboardingProfile)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			saveError = '';
			try {
				// Attach the consent accepted at the account step (or inline in the wizard).
				// Finishing the wizard marks onboarding complete (native saves once, at
				// the end — no early save — but keep the flag explicit for the app gate).
				const consent = takePendingConsent();
				await api.saveProfile({
					...(consent ? { ...f.data, consent } : f.data),
					onboardingComplete: true
				});
				// api.saveProfile is the raw client call; unlike the app-core saveProfile
				// wrapper it doesn't touch the onboarding cache, so mark it done here —
				// otherwise the layout gate loops a fresh remote signup back into this
				// wizard forever (ensureOnboarded stays cached false for the token).
				markOnboarded();
				// The trial step already happened mid-wizard — done with its draft.
				clearOnboardingDraft();
				// Remember a local profile now lives on this device, so a later logout
				// can offer to resume it instead of walking through setup again.
				if (conn.mode === 'local') await conn.markLocalProfile(f.data.name);
				await goto('/');
			} catch {
				saveError =
					conn.mode === 'local'
						? "Couldn't save your profile to the local database."
						: "Couldn't save your profile — check your connection.";
			}
		}
	});
	const { form: formData } = form;

	onMount(async () => {
		// Quick-start name from /welcome/local; an existing profile pre-fills.
		const seeded = page.url.searchParams.get('name');
		if (seeded) $formData.name = seeded;
		try {
			const existing = await api.getProfile();
			if (existing) {
				$formData = { ...$formData, ...existing };
				// A remote profile row exists (a resumed setup) — their plan choice is
				// made; don't re-run the trial step. Local has no trial step to skip.
				if (billingApplies) {
					paymentDone = true;
					void subscription.hydrate();
				}
				return;
			}
		} catch {
			// New profile — nothing to prefill.
		}
		// No profile and no quick-start seed: fall back to the name the account
		// already knows (a remote signup's typed name, or the OAuth provider's
		// display name) — never re-ask for data the system holds. `?name=` and an
		// existing profile above both take precedence; the field stays editable.
		if (!$formData.name && auth.user?.name?.trim()) {
			$formData.name = auth.user.name.trim();
		}
		if (!billingApplies) return;
		// Returning after a desktop-native Dodo checkout hop (or an app relaunch
		// mid-wizard): restore what they entered in act 1 and jump past the trial
		// screen — their choice is made either way. Peeked, not consumed; cleared
		// only when onboarding finishes or the user decides in place.
		const draft = peekOnboardingDraft();
		if (draft) {
			$formData = { ...$formData, ...(draft.data as Partial<typeof $formData>) };
			paymentDone = draft.trialDone ?? true;
			void subscription.hydrate();
		}
	});

	// After act 1 validates the wizard hands control here. Show the trial screen,
	// unless the user is already entitled (restored / redeemed) — then just proceed.
	function onReachTrial() {
		if (subscription.aiEntitled) paymentDone = true;
		else showTrial = true;
	}
	// The user decided on the trial screen (subscribed in place, redeemed a code,
	// or skipped) → drop any draft and re-mount the wizard at act 2.
	function resumeAfterTrial() {
		clearOnboardingDraft();
		showTrial = false;
		paymentDone = true;
	}
	// Persist the in-progress form before a hosted-checkout hop (desktop native;
	// the mobile store sheet runs in place and never needs it — cheap either way).
	// The return resumes at act 2 with the trial decided either way.
	function saveDraftBeforeCheckout() {
		saveOnboardingDraft($formData, { act: 2, trialDone: true });
	}

	// Bail out of setup back to the account screen: sign out of a remote session
	// (or drop the not-yet-saved local one) so the user can pick a different way in.
	async function exitOnboarding() {
		if (conn.mode === 'local') await conn.reset();
		else await auth.logout();
		await goto('/welcome');
	}
</script>

<main
	class="mx-auto max-w-2xl px-5 pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top))+3rem)] pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom))+7rem)]"
>
	{#if showTrial}
		<!-- The trial step: invest in Pendi AI (or continue on Free). Sits between
		     act 1 and the rest of the wizard; skippable and self-skips when billing
		     is off. On mobile it runs the store payment sheet in place. -->
		<OnboardingPayment
			stepLabels={steps}
			stepIndex={1}
			onDone={resumeAfterTrial}
			onBeforeCheckout={saveDraftBeforeCheckout}
		/>
	{:else}
		<!-- `paymentDone` re-keys the wizard so it re-mounts at act 2 after the
		     trial step (props alone wouldn't reset the internal act state). -->
		{#key paymentDone}
			<OnboardingWizard
				{form}
				loggedIn={auth.isLoggedIn}
				localMode={conn.mode === 'local'}
				stepLabels={steps}
				totalActs={4}
				insertedStepAfterAct={billingApplies ? 1 : undefined}
				initialAct={paymentDone ? 2 : 1}
				pauseAfterAct={billingApplies && !paymentDone ? 1 : undefined}
				onPause={onReachTrial}
				{saveError}
				onExit={exitOnboarding}
				exitLabel={conn.mode === 'local' ? 'Start over' : 'Log in with a different account'}
			/>
		{/key}
	{/if}
</main>
