<script lang="ts">
	// The profile wizard — the three narrative acts (who you are → what you do →
	// what you have). The account step lives in /welcome; this saves through the
	// active backend: POST /profile on remote modes, the embedded database on local.
	// The act orchestration is the shared <OnboardingWizard> (also used by web).
	import { OnboardingProfile, type Amenity, type Sex } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import OnboardingWizard from '@pendi/app-core/components/onboarding-wizard';
	import { api, auth, markOnboarded, takePendingConsent } from '@pendi/app-core';
	import { conn } from '$lib/conn.svelte';

	let saveError = $state('');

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
			if (existing) $formData = { ...$formData, ...existing };
		} catch {
			// New profile — nothing to prefill.
		}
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
	<OnboardingWizard
		{form}
		loggedIn={auth.isLoggedIn}
		localMode={conn.mode === 'local'}
		stepLabels={['Who you are', 'What you do', 'What you have', 'Ready']}
		{saveError}
		onExit={exitOnboarding}
		exitLabel={conn.mode === 'local' ? 'Start over' : 'Log in with a different account'}
	/>
</main>
