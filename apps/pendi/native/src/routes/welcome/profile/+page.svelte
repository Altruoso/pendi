<script lang="ts">
	// The profile wizard — the three narrative acts (who you are → what you do →
	// what you have). The account step lives in /welcome; this saves through the
	// active backend: POST /profile on remote modes, the embedded database on local.
	// The act orchestration is the shared <OnboardingWizard> (also used by web).
	//
	// No trial step here: the paywall never interjects itself into onboarding
	// (it used to sit after act 1 on remote modes — one act in is far too early
	// to ask for money). The trial lives where the user reaches for it, on the
	// app's AI surfaces after setup.
	import { OnboardingProfile, type Amenity, type Sex } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import OnboardingWizard from '@pendi/app-core/components/onboarding-wizard';
	import {
		api,
		auth,
		markOnboarded,
		takePendingConsent,
		subscription,
		peekOnboardingDraft,
		clearOnboardingDraft
	} from '@pendi/app-core';
	import { conn } from '$lib/conn.svelte';

	let saveError = $state('');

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
	{#if restored}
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
