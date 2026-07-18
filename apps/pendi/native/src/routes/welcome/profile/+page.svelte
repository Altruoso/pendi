<script lang="ts">
	// The profile wizard — the three narrative acts (who you are → what you do →
	// what you have). The account step lives in /welcome; this saves through the
	// active backend: POST /profile on remote modes, the embedded database on local.
	// The act orchestration is the shared <OnboardingWizard> (also used by web).
	//
	// Remote modes run the SAME post-setup trial slot as the web onboarding: at
	// Finish — after every act and with the account already made — never after
	// act 1 (one act in is far too early to ask for money). Skippable, and it
	// self-skips when billing is off or the user is already entitled. On
	// iOS/Android it runs the store payment sheet in place; desktop native opens
	// Dodo hosted checkout. Local mode has no account and nothing to bill.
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
		setPendingConsent,
		subscription,
		saveOnboardingDraft,
		peekOnboardingDraft,
		clearOnboardingDraft
	} from '@pendi/app-core';
	import { conn } from '$lib/conn.svelte';

	let saveError = $state('');

	// Whether the post-setup trial slot applies at all: only remote (billable)
	// modes; local has nothing to sell.
	const billingApplies = conn.mode !== 'local';
	// The trial shows once at Finish; `trialSettled` remembers a decision
	// (subscribed, redeemed, or skipped) across a checkout hop's relaunch.
	let showEndTrial = $state(false);
	let trialSettled = $state(false);
	// The finishing save is running — show the "setting up" beat (and gate
	// re-entry) instead of flashing the wizard back mid-save.
	let finalizing = $state(false);

	const steps = ['Who you are', 'What you do', 'What you have', 'A first look'];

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

	// The ONE completing save, shared by the wizard's plain submit (local mode)
	// and the post-trial finish (remote modes). Returns whether it landed.
	async function persistNative(data: OnboardingProfile): Promise<boolean> {
		saveError = '';
		// Attach the consent accepted at the account step (or inline in the wizard).
		// Finishing the wizard marks onboarding complete (native saves once, at
		// the end — no early save — but keep the flag explicit for the app gate).
		const consent = takePendingConsent();
		try {
			await api.saveProfile({
				...(consent ? { ...data, consent } : data),
				onboardingComplete: true
			});
		} catch {
			// Put the consent back so the retry isn't rejected for arriving
			// consent-less.
			if (consent) setPendingConsent(consent);
			saveError =
				conn.mode === 'local'
					? "Couldn't save your profile to the local database."
					: "Couldn't save your profile — check your connection.";
			return false;
		}
		// api.saveProfile is the raw client call; unlike the app-core saveProfile
		// wrapper it doesn't touch the onboarding cache, so mark it done here —
		// otherwise the layout gate loops a fresh remote signup back into this
		// wizard forever (ensureOnboarded stays cached false for the token).
		markOnboarded();
		clearOnboardingDraft();
		// Remember a local profile now lives on this device, so a later logout
		// can offer to resume it instead of walking through setup again.
		if (conn.mode === 'local') await conn.markLocalProfile(data.name);
		await goto('/');
		return true;
	}

	const form = superForm(defaults(initialData, zod4(OnboardingProfile)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			await persistNative(f.data);
		}
	});
	const { form: formData } = form;

	// Finish on remote modes: the post-setup trial slot first (skippable,
	// self-skipping), then the save. Local Finish keeps the wizard's own submit.
	function runEndTrial() {
		if (subscription.aiEntitled || trialSettled) {
			void finalizeNative();
			return;
		}
		showEndTrial = true;
	}
	async function finalizeNative() {
		// Re-entrancy: a stray second onDone (or a double Finish) must not run
		// two concurrent saves — the second would arrive consent-less.
		if (finalizing) return;
		showEndTrial = false;
		trialSettled = true;
		finalizing = true;
		const result = await form.validateForm({ update: true });
		if (!result.valid) {
			// Back into the wizard AT THE START, where the field errors show —
			// never a silently dead Finish on act 4 with the error off-screen.
			resumeAct = 1;
			finalizing = false;
			saveError = 'A detail needs another look before we can save.';
			return;
		}
		const saved = await persistNative(result.data as OnboardingProfile);
		if (!saved) {
			// Transient failure: back to the first-look act, Finish retries.
			resumeAct = 4;
			finalizing = false;
		}
	}
	// Persist the in-progress form before a hosted-checkout hop (desktop native;
	// the mobile store sheet runs in place and never needs it — cheap either way).
	// The relaunch restores the form and the settled trial; Finish then saves.
	function saveDraftBeforeEndCheckout() {
		saveOnboardingDraft($formData, { act: 4, trialDone: true });
	}

	// Where the wizard mounts once the restore below has decided; re-keys the
	// wizard because `initialAct` is read exactly once.
	let resumeAct = $state(1);
	let restored = $state(false);

	onMount(async () => {
		// Quick-start name from /welcome/local; an existing profile pre-fills.
		const seeded = page.url.searchParams.get('name');
		if (seeded) $formData.name = seeded;
		try {
			const existing = await api.getProfile();
			if (existing) {
				$formData = { ...$formData, ...existing };
				// A remote profile row exists (a resumed setup) — identity is known;
				// resume past act 1 instead of re-asking it.
				if (conn.mode !== 'local') {
					resumeAct = 2;
					void subscription.hydrate();
				}
				restored = true;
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
		// A draft left by an older build (its trial step stashed one before a
		// checkout hop): restore what was entered and where they were. Remote
		// modes only — local never wrote drafts, and a stray one must not
		// clobber the ?name= quick-start seed. Peeked, not consumed; cleared
		// when onboarding finishes.
		if (conn.mode !== 'local') {
			const draft = peekOnboardingDraft();
			if (draft) {
				$formData = { ...$formData, ...(draft.data as Partial<typeof $formData>) };
				resumeAct = Math.min(Math.max(draft.act ?? 1, 1), 4);
				trialSettled = draft.trialDone ?? false;
			}
		}
		restored = true;
	});

	// The restore awaits the backend with no timeout of its own — a hung request
	// must degrade to a usable act 1, never an endless spinner.
	$effect(() => {
		const t = setTimeout(() => {
			restored = true;
		}, 4000);
		return () => clearTimeout(t);
	});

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
	{#if showEndTrial}
		<!-- The post-setup trial: every act done, the account already made at
		     /welcome — the one place the flow offers Pendi AI. Skippable, and it
		     self-skips when billing is off or the user is entitled. On mobile it
		     runs the store payment sheet in place. -->
		<OnboardingPayment onDone={finalizeNative} onBeforeCheckout={saveDraftBeforeEndCheckout} />
	{:else if finalizing}
		<!-- The "setting up" beat while the finishing save runs — mirrors web. -->
		<div
			role="status"
			class="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center"
		>
			<div
				class="size-6 animate-spin rounded-full border-2 border-muted border-t-primary motion-reduce:animate-none"
				aria-hidden="true"
			></div>
			<p class="text-sm text-muted-foreground">Setting up your account…</p>
		</div>
	{:else if restored}
		<!-- Mounted only after the restore decided `resumeAct` (it's read once). -->
		<OnboardingWizard
			{form}
			loggedIn={auth.isLoggedIn}
			localMode={conn.mode === 'local'}
			stepLabels={steps}
			totalActs={4}
			initialAct={resumeAct}
			{saveError}
			onExit={exitOnboarding}
			exitLabel={conn.mode === 'local' ? 'Start over' : 'Log in with a different account'}
			onFinish={billingApplies ? runEndTrial : undefined}
		/>
	{:else}
		<!-- Until the restore decides where to resume — never a flash of act 1.
		     The beat fades in late, so the common instant path shows nothing. -->
		<div role="status" class="quiet-loader flex min-h-[50vh] items-center justify-center">
			<div
				class="size-6 animate-spin rounded-full border-2 border-muted border-t-primary motion-reduce:animate-none"
				aria-hidden="true"
			></div>
			<span class="sr-only">Loading your setup</span>
		</div>
	{/if}
</main>

<style>
	/* Opacity-only late reveal — reduced-motion safe. */
	.quiet-loader {
		opacity: 0;
		animation: quiet-loader-in 200ms ease 250ms forwards;
	}
	@keyframes quiet-loader-in {
		to {
			opacity: 1;
		}
	}
</style>
