<script lang="ts">
	import { OnboardingProfile, type Amenity, type Sex, type SignupRequest } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { cn } from '@pendi/ui';
	import { Button } from '@pendi/ui/button';
	import AccountForm from '$lib/components/account-form.svelte';
	import OnboardingWizard from '$lib/components/onboarding-wizard.svelte';
	import OnboardingPayment from '$lib/components/onboarding-payment.svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { saveProfile } from '$lib/profile.js';
	import { takePendingConsent } from '$lib/consent.js';

	// A story that zooms in — who you are → what you do → what you have to do it.
	// The account step lives here; the three narrative acts are the shared
	// <OnboardingWizard> (also mounted by native's /welcome/profile).
	const steps = ['Account', 'Who you are', 'What you do', 'What you have', 'Ready'];
	// True once the account exists (signed up or already signed in) → show the acts.
	let accountDone = $state(false);
	// True once the profile is saved → show the (new-signup-only) Payment step:
	// Pendi AI's free trial. Skippable — the deterministic app works on Free.
	let showPayment = $state(false);

	const initialData = {
		// Pre-fill from the signed-in account's name — for an OAuth sign-up that's
		// the provider's display name, so the field arrives populated.
		name: auth.user?.name ?? '',
		// No age/dob default — the user picks a date of birth in the first act, which
		// derives the (schema-required) age. See PersonalFields.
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
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile),
		async onUpdate({ form: f }) {
			if (f.valid) {
				// Attach the consent captured at signup (email or OAuth) so the
				// profile carries proof of Privacy/Terms acceptance.
				const consent = takePendingConsent();
				await saveProfile(consent ? { ...f.data, consent } : f.data);
				// New signups land on the Payment step (Pendi AI's free trial) before
				// the app. It's skippable and self-skips when billing is off, so a
				// self-hosted / billing-disabled instance flows straight through.
				showPayment = true;
			}
		}
	});

	onMount(async () => {
		await auth.restore();
		// Already signed in (e.g. finishing setup) → skip straight to the acts.
		if (auth.isLoggedIn) accountDone = true;
	});

	// When email verification is required (prod), signup creates no session, so
	// we can't proceed to the (authenticated) acts — gate on a verify-email screen
	// instead. Verifying then logging in resumes setup.
	let awaitingVerification = $state(false);
	let signupEmail = $state('');
	let resending = $state(false);
	let resent = $state(false);

	async function onAccount(req: SignupRequest) {
		// throws (e.g. email taken) → surfaced by AccountForm
		const signedIn = await auth.signup(req);
		if (signedIn) {
			accountDone = true;
		} else {
			signupEmail = req.email;
			awaitingVerification = true;
		}
	}

	async function resend() {
		resending = true;
		resent = false;
		try {
			await auth.resendVerification(signupEmail);
			resent = true;
		} catch {
			/* non-critical — the blocked sign-in also re-sends */
		} finally {
			resending = false;
		}
	}

	// Bail out of setup to sign in as someone else. A signed-in account with no
	// profile (OAuth, or a resumed signup) otherwise gets trapped in the wizard —
	// drop the session and hand them back to the login screen.
	async function switchAccount() {
		await auth.logout();
		await goto(resolve('/login'));
	}
</script>

<main class="mx-auto max-w-2xl px-5 py-12 pb-28">
	{#if showPayment}
		<OnboardingPayment onDone={() => goto(resolve('/'))} />
	{:else if awaitingVerification}
		<div class="space-y-3">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Check your inbox</h1>
			<p class="text-muted-foreground">
				We sent a verification link to <span class="font-medium text-foreground">{signupEmail}</span
				>. Click it to verify your email, then log in to finish setting up Pendi.
			</p>
			<div class="flex flex-wrap items-center gap-3 pt-2">
				<Button href={resolve('/login')}>Go to log in</Button>
				<Button variant="ghost" onclick={resend} disabled={resending}>
					{resending ? 'Sending…' : 'Resend email'}
				</Button>
			</div>
			{#if resent}
				<p class="text-sm text-muted-foreground">Sent — check your inbox (and spam).</p>
			{/if}
		</div>
	{:else if !accountDone}
		<header class="mb-8 space-y-4">
			<!-- Slim segmented progress: account is step 1 of {steps.length}. -->
			<div class="space-y-1.5">
				<div class="flex gap-1.5">
					{#each steps as label, i (label)}
						<div class={cn('h-1.5 flex-1 rounded-full', i < 1 ? 'bg-primary' : 'bg-muted')}></div>
					{/each}
				</div>
				<p class="text-xs text-muted-foreground">Step 1 of {steps.length} · {steps[0]}</p>
			</div>
			<div class="space-y-2">
				<h1 class="font-display text-3xl font-semibold tracking-tight">Create your account</h1>
				<p class="text-muted-foreground">
					Pendi keeps your days in sync across sessions, so you'll need an account to start.
				</p>
			</div>
		</header>

		<AccountForm submitLabel="Create account & continue" onsubmit={onAccount} />
		<p class="mt-6 text-sm text-muted-foreground">
			Already have an account?
			<a class="text-primary underline-offset-4 hover:underline" href={resolve('/login')}>Log in</a>
		</p>
	{:else}
		{#if auth.user?.email}
			<!-- OAuth signups often never see the email their provider gave us; show
			     it up front so they know their account email (it's what support and
			     receipts key on). -->
			<p class="mb-5 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
				You're signed in as
				<span class="font-medium text-foreground">{auth.user.email}</span>. That's your Pendi
				account email, the one to mention if you ever need help.
			</p>
		{/if}
		<OnboardingWizard
			{form}
			loggedIn={auth.isLoggedIn}
			stepLabels={steps}
			stepOffset={1}
			onExit={switchAccount}
			exitLabel="Log in with a different account"
		/>
	{/if}
</main>
