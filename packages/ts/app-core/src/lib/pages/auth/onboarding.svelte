<script lang="ts">
	import { OnboardingProfile, type Amenity, type Sex, type SignupRequest } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { cn } from '@pendi/ui';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Label } from '@pendi/ui/label';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import AccountForm from '$lib/components/account-form.svelte';
	import PersonalFields from '$lib/components/settings/personal-fields.svelte';
	import CommitmentsEditor from '$lib/components/settings/commitments-editor.svelte';
	import AmenitiesEditor from '$lib/components/settings/amenities-editor.svelte';
	import GoalsEditor from '$lib/components/settings/goals-editor.svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { saveProfile } from '$lib/profile.js';
	import {
		consentNow,
		hasPendingConsent,
		setPendingConsent,
		takePendingConsent
	} from '$lib/consent.js';

	// One gentle step at a time so the setup never feels like a wall of fields.
	const steps = ['Account', 'About you', 'Commitments', 'Amenities', 'Hobbies'];
	const TOTAL = steps.length;
	let step = $state(1);

	// Per-step copy keeps each screen focused on a single idea.
	const COPY: Record<number, [string, string]> = {
		1: [
			'Create your account',
			"Pendi keeps your days in sync across sessions, so you'll need an account to start."
		],
		2: [
			'A little about you',
			'Just the basics so Pendi can read your energy. Change anything later.'
		],
		3: [
			'Your commitments',
			'Work, school, classes — the fixed anchors Pendi builds around. Add any, or skip for now.'
		],
		4: ['What you have access to', 'Gym, kitchen, park… so suggestions fit your day. Optional.'],
		5: [
			'What you want in your days',
			'Add goals and hobbies — Pendi fits them around your energy. There’s no cap.'
		]
	};

	const minStep = $derived(auth.isLoggedIn ? 2 : 1);

	// Consent is normally captured at the account step (AccountForm stashes a
	// pending consent). A user who arrives already signed-in WITHOUT one — a
	// social login from the login page, or a resumed/abandoned signup — must
	// accept here before finishing. Evaluated live (keyed to `step`) so an email
	// signup that just set pending consent in step 1 isn't asked again in step 2.
	let over13 = $state(false);
	let acceptedLegal = $state(false);
	let consentError = $state('');
	const needsInlineConsent = $derived(auth.isLoggedIn && step >= 2 && !hasPendingConsent());

	const initialData = {
		// Pre-fill from the signed-in account's name — for an OAuth sign-up that's
		// the provider's display name, so the field arrives populated.
		name: auth.user?.name ?? '',
		// No age/dob default — the user picks a date of birth in step 2, which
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
				await goto(resolve('/'));
			}
		}
	});
	const { form: formData, errors, enhance, submitting, validate } = form;

	onMount(async () => {
		await auth.restore();
		// Already signed in (e.g. finishing setup) → skip straight to the profile steps.
		if (auth.isLoggedIn) step = 2;
	});

	// When email verification is required (prod), signup creates no session, so
	// we can't proceed to the (authenticated) profile steps — gate on a
	// verify-email screen instead. Verifying then logging in resumes setup.
	let awaitingVerification = $state(false);
	let signupEmail = $state('');
	let resending = $state(false);
	let resent = $state(false);

	async function onAccount(req: SignupRequest) {
		// throws (e.g. email taken) → surfaced by AccountForm
		const signedIn = await auth.signup(req);
		if (signedIn) {
			step = 2;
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

	// The only step with required, non-defaulted fields is "About you"; gate it so
	// validation errors surface here rather than on a hidden step at the very end.
	const STEP2_FIELDS = ['name', 'dob', 'sex', 'wake', 'sleep', 'location.label'] as const;
	async function next() {
		if (step === 2) {
			// `dob` is optional in the schema (legacy profiles lack it), so require it
			// explicitly for new signups — an empty picker wouldn't fail validation.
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
			const results = await Promise.all(STEP2_FIELDS.map((f) => validate(f)));
			if (results.some((errs) => errs && errs.length)) return;
		}
		step = Math.min(step + 1, TOTAL);
	}
	function back() {
		step = Math.max(step - 1, minStep);
	}

	// Finishing setup is the one irreversible-feeling moment — Pendi builds the
	// first plan off this — so confirm before submitting. The dialog's confirm
	// fires the real (enhanced) submit via the form ref; "Back"/escape just closes.
	let confirmingFinish = $state(false);
	let formEl = $state<HTMLFormElement>();
	function confirmFinish() {
		confirmingFinish = false;
		// requestSubmit (not submit) so use:enhance intercepts and the SPA
		// onUpdate save runs — a native submit() would bypass both.
		formEl?.requestSubmit();
	}
</script>

<main class="mx-auto max-w-2xl px-5 py-12 pb-28">
	{#if awaitingVerification}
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
	{:else}
		<header class="mb-8 space-y-4">
			<!-- Slim segmented progress: one bar per step, filled as you go. -->
			<div class="space-y-1.5">
				<div class="flex gap-1.5">
					{#each steps as label, i (label)}
						<div
							class={cn('h-1.5 flex-1 rounded-full', i < step ? 'bg-primary' : 'bg-muted')}
						></div>
					{/each}
				</div>
				<p class="text-xs text-muted-foreground">
					Step {step} of {TOTAL} · {steps[step - 1]}
				</p>
			</div>

			<div class="space-y-2">
				<h1 class="font-display text-3xl font-semibold tracking-tight">{COPY[step][0]}</h1>
				<p class="text-muted-foreground">{COPY[step][1]}</p>
			</div>
		</header>

		{#if step === 1}
			<AccountForm submitLabel="Create account & continue" onsubmit={onAccount} />
			<p class="mt-6 text-sm text-muted-foreground">
				Already have an account?
				<a class="text-primary underline-offset-4 hover:underline" href={resolve('/login')}
					>Log in</a
				>
			</p>
		{:else}
			<form method="POST" use:enhance bind:this={formEl} class="space-y-8">
				{#if step === 2}
					<PersonalFields {form} />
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
				{:else if step === 3}
					<CommitmentsEditor {form} />
				{:else if step === 4}
					<AmenitiesEditor {form} />
				{:else if step === 5}
					<GoalsEditor {form} />
				{/if}

				<div class="flex items-center justify-between border-t pt-5">
					<Button type="button" variant="ghost" onclick={back} disabled={step === minStep}>
						<ChevronLeft class="mr-1 size-4" /> Back
					</Button>
					{#if step < TOTAL}
						<Button type="button" onclick={next}>
							Continue <ChevronRight class="ml-1 size-4" />
						</Button>
					{:else}
						<Button type="button" onclick={() => (confirmingFinish = true)} disabled={$submitting}>
							{$submitting ? 'Saving…' : 'Finish setup'}
						</Button>
					{/if}
				</div>
			</form>

			<Dialog.Root bind:open={confirmingFinish}>
				<Dialog.Content class="sm:max-w-md">
					<Dialog.Header>
						<Dialog.Title>Ready to start your days with Pendi?</Dialog.Title>
						<Dialog.Description>
							Pendi will build your first plan from everything you've set up. You can change any of
							it later from settings.
						</Dialog.Description>
					</Dialog.Header>
					<div class="flex justify-end gap-2">
						<Button type="button" variant="ghost" onclick={() => (confirmingFinish = false)}>
							Back
						</Button>
						<Button type="button" onclick={confirmFinish} disabled={$submitting}>
							{$submitting ? 'Saving…' : 'Finish setup'}
						</Button>
					</div>
				</Dialog.Content>
			</Dialog.Root>
		{/if}
	{/if}
</main>
