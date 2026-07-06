<script lang="ts">
	import { OnboardingProfile, type Amenity, type Sex, type SignupRequest } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { toast } from 'svelte-sonner';
	import { Sparkles, Lock } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import { Button } from '@pendi/ui/button';
	import AccountForm from '$lib/components/account-form.svelte';
	import OnboardingWizard from '$lib/components/onboarding-wizard.svelte';
	import OnboardingPayment from '$lib/components/onboarding-payment.svelte';
	import PendiChat from '$lib/components/chat/pendi-chat.svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { subscription } from '$lib/subscription.svelte.js';
	import { saveProfile, loadProfile } from '$lib/profile.js';
	import { takePendingConsent } from '$lib/consent.js';
	import {
		saveOnboardingDraft,
		peekOnboardingDraft,
		clearOnboardingDraft
	} from '$lib/onboarding-draft.js';

	// A story that zooms in — who you are → invest in it → what you do → what you
	// have. The trial sits at step 3 (right after identity), so a user commits to
	// Pendi up front, then fills the rest. The account step + the trial interstitial
	// live here; the three narrative acts are the shared <OnboardingWizard> (also
	// mounted by native's /welcome/profile, which has no account/trial step).
	// Short progress labels (the wizard shows the full act titles). 'Your plan' is
	// the trial step, inserted right after the identity act.
	const steps = ['Account', 'Who you are', 'Your plan', 'What you do', 'What you have', 'Ready'];
	// True once the account exists (signed up or already signed in) → show the acts.
	let accountDone = $state(false);
	// The trial interstitial (step 3) shows after act 1 validates; `paymentDone`
	// flips once the user has decided (started a trial, redeemed a code, or skipped)
	// and re-mounts the wizard at act 2. Skippable — the deterministic app is free.
	let showTrial = $state(false);
	let paymentDone = $state(false);
	// Acts 2-3 offer an AI chat-fill accelerator (trial users only). `fillPhase`
	// swaps the manual wizard for the embedded Pendi chat; `profileSaved` tracks
	// the one early save that gives the chat a profile row to write to.
	let fillPhase = $state<'form' | 'chat'>('form');
	let profileSaved = $state(false);
	let enteringChat = $state(false);
	let finishing = $state(false);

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
				// The trial already happened at step 3 — finishing the wizard just
				// saves the profile and drops the user into their first day.
				clearOnboardingDraft();
				await goto(resolve('/'));
			}
		}
	});

	const { form: formData } = form;

	onMount(async () => {
		await auth.restore();
		// Already signed in (e.g. finishing setup) → skip straight to the acts.
		if (auth.isLoggedIn) accountDone = true;
		// If a profile row already exists — a reload part-way through AI chat-fill
		// (which saved the row early), or an account already set up — the server is
		// the source of truth. Reseed from it and resume past the trial, so a later
		// manual finish can never overwrite what the chat already saved.
		if (auth.isLoggedIn) {
			try {
				const existing = await loadProfile();
				if (existing) {
					form.reset({ data: existing });
					paymentDone = true;
					profileSaved = true;
					void subscription.hydrate();
					return;
				}
			} catch {
				/* no profile yet, or offline — fall through to the draft path */
			}
		}
		// Returning from the Dodo redirect mid-wizard: restore what they entered in
		// step 1 and jump past the trial screen (their choice is made either way).
		// Peeked, not consumed — a browser Back to the return page and forward again
		// still restores; the draft is cleared only when onboarding finishes.
		const draft = peekOnboardingDraft();
		if (draft) {
			$formData = { ...$formData, ...(draft as Partial<typeof $formData>) };
			paymentDone = true;
			void subscription.hydrate();
		}
	});

	// After act 1 validates the wizard hands control here. Show the trial screen,
	// unless the user is already entitled (resumed / redeemed) — then just proceed.
	function onReachTrial() {
		if (subscription.aiEntitled) paymentDone = true;
		else showTrial = true;
	}
	// The user decided on the trial screen (skipped or redeemed a code, no redirect)
	// → drop any draft and re-mount the wizard at act 2.
	function resumeAfterTrial() {
		clearOnboardingDraft();
		showTrial = false;
		paymentDone = true;
	}
	// Persist the in-progress form before the checkout redirect wipes the page.
	function saveDraftBeforeCheckout() {
		saveOnboardingDraft($formData);
	}

	// ── AI chat-fill (acts 2-3) ──────────────────────────────────────────────
	// Onboarding-flavoured prompts for the embedded chat's empty state.
	const ONBOARDING_SUGGESTIONS = [
		'I work Monday to Friday, 9 to 5',
		'Add my Tuesday and Thursday class, 6 to 8pm',
		'I want to start running and read more',
		'I have a gym membership and a desk at home',
		'Help me make time for the guitar'
	];
	const ONBOARDING_HINT =
		'Tell Pendi about your week and what matters to you. It sets up your commitments, the things you want to make time for, and what you have to do them. You can fine-tune it all here after.';

	// Persist the current form so the AI chat — which needs a saved profile — has
	// the latest to work from. Runs on EVERY chat entry (saveProfile is an upsert),
	// so manual edits made between chat sessions are never dropped. Consent is only
	// needed to CREATE the row, so it's consumed once, on the first save.
	async function ensureProfileSaved() {
		const consent = profileSaved ? undefined : takePendingConsent();
		await saveProfile(consent ? { ...$formData, consent } : $formData);
		profileSaved = true;
	}

	// The chat-fill accelerator. A Free user is routed (back) to the trial screen
	// without losing anything ($formData is untouched); an entitled user gets the
	// embedded chat once their profile row exists.
	async function enterChatFill() {
		if (!subscription.aiEntitled) {
			showTrial = true;
			return;
		}
		enteringChat = true;
		try {
			await ensureProfileSaved();
			fillPhase = 'chat';
		} catch {
			toast.error("Couldn't start chat setup just now. You can fill it in here instead.");
		} finally {
			enteringChat = false;
		}
	}

	// Back to the manual forms — reseed from the server first so the editors
	// reflect anything the chat already saved (the chat's work is never lost).
	async function exitChatFill() {
		try {
			const fresh = await loadProfile();
			if (fresh) form.reset({ data: fresh });
		} catch {
			/* keep the current form; re-entering chat will converge it */
		}
		fillPhase = 'form';
	}

	// Everything the chat set up is already saved server-side (the early save plus
	// its own tool writes), so finishing just drops the user into their first day.
	async function finishFromChat() {
		finishing = true;
		clearOnboardingDraft();
		await goto(resolve('/'));
	}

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
		{#if !showTrial && fillPhase === 'form' && auth.user?.email}
			<!-- OAuth signups often never see the email their provider gave us; show
			     it up front so they know their account email (it's what support and
			     receipts key on). The trial screen shows the same email itself. -->
			<p class="mb-5 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
				You're signed in as
				<span class="font-medium text-foreground">{auth.user.email}</span>. That's your Pendi
				account email, the one to mention if you ever need help.
			</p>
		{/if}
		{#if showTrial}
			<!-- Step 3: invest in Pendi AI (or continue on Free). Sits between act 1
			     and the rest of the wizard; skippable and self-skips when billing is off. -->
			<OnboardingPayment
				stepLabels={steps}
				stepIndex={2}
				onDone={resumeAfterTrial}
				onBeforeCheckout={saveDraftBeforeCheckout}
			/>
		{:else if fillPhase === 'chat'}
			<!-- Chat-fill: Pendi interviews the user and fills the same fields the
			     acts-2-3 forms do. The profile row was saved on the way in, so the
			     chat has something to write to; "Fill it in myself" reseeds from the
			     server and returns to the manual forms with nothing lost. -->
			<div class="flex h-[72dvh] min-h-[460px] flex-col">
				<header class="mb-4 space-y-1.5">
					<div class="flex items-start justify-between gap-3">
						<div class="flex items-center gap-2.5">
							<span
								class="flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary"
							>
								<Sparkles class="size-4" />
							</span>
							<h1 class="font-display text-2xl font-semibold tracking-tight">
								Set up your days with Pendi
							</h1>
						</div>
						<button
							type="button"
							class="mt-1 shrink-0 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
							onclick={exitChatFill}
						>
							Fill it in myself
						</button>
					</div>
					<p class="text-sm text-muted-foreground">
						Tell Pendi about your week and it sets up the rest. Everything it adds stays yours to
						edit here after.
					</p>
				</header>
				<div class="min-h-0 flex-1">
					<PendiChat suggestions={ONBOARDING_SUGGESTIONS} emptyHint={ONBOARDING_HINT} />
				</div>
				<div class="mt-4 flex justify-end border-t pt-4">
					<Button onclick={finishFromChat} disabled={finishing}>
						{finishing ? 'Saving…' : 'All done, start my days'}
					</Button>
				</div>
			</div>
		{:else}
			<!-- `paymentDone` re-keys the wizard so it re-mounts at act 2 after the
			     trial step (props alone wouldn't reset the internal act state). -->
			{#key paymentDone}
				<OnboardingWizard
					{form}
					loggedIn={auth.isLoggedIn}
					stepLabels={steps}
					totalActs={4}
					stepOffset={1}
					insertedStepAfterAct={1}
					initialAct={paymentDone ? 2 : 1}
					pauseAfterAct={paymentDone ? undefined : 1}
					onPause={onReachTrial}
					onExit={switchAccount}
					exitLabel="Log in with a different account"
					consentSettled={profileSaved}
					{chatFillBanner}
				/>
			{/key}
		{/if}
	{/if}
</main>

{#snippet chatFillBanner()}
	<!-- Sits atop acts 2-3. Entitled → open the chat; Free → a locked teaser that
	     routes to the trial (manual progress is never lost). AI is an accelerator
	     on the same fields, never the only door. Held until entitlement is known,
	     so a just-paid user never flashes the locked variant. -->
	{#if subscription.loaded}
		<div class="rounded-xl border bg-primary/[0.04] p-4">
			<div class="flex items-start gap-3">
				<span
					class="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
				>
					{#if subscription.aiEntitled}
						<Sparkles class="size-4.5" />
					{:else}
						<Lock class="size-4" />
					{/if}
				</span>
				<div class="min-w-0 flex-1">
					<p class="text-sm font-medium">
						{subscription.aiEntitled
							? 'Rather just talk it through?'
							: 'Let Pendi set this up for you'}
					</p>
					<p class="mt-0.5 text-sm text-muted-foreground">
						{subscription.aiEntitled
							? 'Tell Pendi about your days in a quick chat and it fills these in for you.'
							: 'Pendi AI can interview you and fill these in. It comes with the free trial.'}
					</p>
					<Button
						variant={subscription.aiEntitled ? 'secondary' : 'outline'}
						size="sm"
						class="mt-3"
						onclick={enterChatFill}
						disabled={enteringChat}
					>
						{#if subscription.aiEntitled}
							{enteringChat ? 'Opening…' : 'Set it up with Pendi'}
						{:else}
							Start the free trial
						{/if}
					</Button>
				</div>
			</div>
		</div>
	{/if}
{/snippet}
