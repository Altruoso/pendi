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
	import { lifeSignal } from '$lib/life-signal.svelte.js';
	import { saveProfile, loadProfile } from '$lib/profile.js';
	import { takePendingConsent, peekPendingConsent, clearPendingConsent } from '$lib/consent.js';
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
	// Acts 2-3 offer an AI chat-fill accelerator (trial users only). `chatOpen`
	// docks a floating Pendi chat over the wizard; the form stays put and updates
	// live as the chat writes. `profileSaved` tracks the early save that gives the
	// chat a profile row to write to.
	let chatOpen = $state(false);
	let profileSaved = $state(false);
	let enteringChat = $state(false);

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
				// onboardingComplete:true is the ONLY thing that opens the app gate —
				// reaching Finish is what makes onboarding done (the chat-fill early save
				// left it false), so the last steps can't be skipped into the dashboard.
				await saveProfile({
					...(consent ? { ...f.data, consent } : f.data),
					onboardingComplete: true
				});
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
	// Onboarding prompts for the chat's empty state: a hint that poses the three
	// things the form collects, plus tappable example answers.
	const ONBOARDING_SUGGESTIONS = [
		'I work Monday to Friday, 9 to 5',
		'Add my Tuesday and Thursday class, 6 to 8pm',
		'I want to start running and read more',
		'I have a gym membership and a desk at home',
		'Help me make time for the guitar'
	];
	const ONBOARDING_HINT =
		"Tell me about your week and I'll fill it in as we go: your fixed commitments, the things you want to make time for, and what you have to work with. Tap a starter or just type.";

	// Persist the current form so the AI chat — which needs a saved profile — has
	// the latest to work from. Runs on EVERY chat entry (saveProfile is an upsert),
	// so manual edits made before opening the chat are carried in. Consent is only
	// needed to CREATE the row, and is consumed only AFTER the save succeeds, so a
	// failed save can be retried (a premature take would strand the user).
	async function ensureProfileSaved() {
		const consent = profileSaved ? undefined : peekPendingConsent();
		// onboardingComplete:false — this early save gives the chat a profile row to
		// write to WITHOUT counting as finished onboarding; only the wizard's Finish
		// flips it true, so the app gate keeps the user here until they complete.
		await saveProfile({
			...(consent ? { ...$formData, consent } : $formData),
			onboardingComplete: false
		});
		if (consent) clearPendingConsent();
		profileSaved = true;
	}

	// Open the docked chat. A Free user is routed (back) to the trial screen
	// without losing anything ($formData is untouched); an entitled user gets the
	// floating chat once their profile row exists.
	async function enterChatFill() {
		if (!subscription.aiEntitled) {
			showTrial = true;
			return;
		}
		enteringChat = true;
		try {
			await ensureProfileSaved();
			chatOpen = true;
		} catch {
			toast.error("Couldn't start chat setup just now. You can fill it in here instead.");
		} finally {
			enteringChat = false;
		}
	}

	// Close the pane. Pull the final server state FIRST so $formData carries every
	// write the chat made — otherwise the wizard's own Finish (saveProfile) or a
	// re-open (ensureProfileSaved) would push a stale form back and clobber the
	// chat's last writes. The tool card the user acted on renders only after the
	// server committed, so by the time they hit Done the write is there to pull.
	async function closeChatFill() {
		await reseedFromServer();
		chatOpen = false;
	}

	// Live form: while the chat pane is open, reflect Pendi's writes into the
	// wizard's editors so commitments/practices/amenities appear as the user
	// answers. The chat writes the server profile and bumps lifeSignal once per
	// turn; we re-pull and reset the form. Onboarding has no autosave, so there's
	// no writer to race — the chat is the only mutator while the pane is open.
	let seenLifeSignal = lifeSignal.version;
	$effect(() => {
		const v = lifeSignal.version;
		if (v === seenLifeSignal) return;
		seenLifeSignal = v;
		if (!chatOpen) return;
		if (
			lifeSignal.kinds.some(
				(k) => k === 'commitment' || k === 'amenity' || k === 'practice' || k === 'profile'
			)
		)
			void reseedFromServer();
	});
	async function reseedFromServer() {
		try {
			const fresh = await loadProfile();
			if (fresh) form.reset({ data: fresh });
		} catch {
			/* keep the current form; the next write converges it */
		}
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

<main class="mx-auto max-w-2xl px-5 pt-12 {chatOpen ? 'pb-[62dvh] sm:pb-28' : 'pb-28'}">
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
		{#if !showTrial && auth.user?.email}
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
		{:else}
			<!-- `paymentDone` re-keys the wizard so it re-mounts at act 2 after the
			     trial step (props alone wouldn't reset the internal act state). The
			     chat-fill runs as a floating pane OVER this form (below), so the user
			     always sees what's being recorded. -->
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

{#if chatOpen}
	<!-- The chat docks alongside the wizard (bottom-right on desktop, a bottom
	     sheet on phones) so the form stays visible and updates live as Pendi fills
	     it. Non-modal on purpose: the user watches details land in the form. -->
	<section
		class="fixed inset-x-0 bottom-0 z-50 flex h-[58dvh] flex-col overflow-hidden rounded-t-2xl border bg-background shadow-2xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:h-[70vh] sm:max-h-[640px] sm:w-[400px] sm:rounded-2xl"
		aria-label="Set up with Pendi"
	>
		<header class="flex items-center justify-between gap-2 border-b px-4 py-3">
			<div class="flex items-center gap-2.5">
				<span
					class="flex size-7 items-center justify-center rounded-full bg-primary/10 text-primary"
				>
					<Sparkles class="size-3.5" />
				</span>
				<div>
					<p class="text-sm font-semibold leading-none">Set up with Pendi</p>
					<p class="mt-1 text-xs text-muted-foreground">Your answers fill the form live</p>
				</div>
			</div>
			<Button variant="ghost" size="sm" class="shrink-0" onclick={closeChatFill}>Done</Button>
		</header>
		<div class="flex min-h-0 flex-1 flex-col px-4 pb-3">
			<PendiChat onboarding suggestions={ONBOARDING_SUGGESTIONS} emptyHint={ONBOARDING_HINT} />
		</div>
	</section>
{/if}

{#snippet chatFillBanner()}
	<!-- Sits atop acts 2-3. Entitled → open the chat; Free → a locked teaser that
	     routes to the trial (manual progress is never lost). AI is an accelerator
	     on the same fields, never the only door. Held until entitlement is known,
	     so a just-paid user never flashes the locked variant. Hidden while the
	     chat pane is open (the offer is already taken). -->
	{#if subscription.loaded && !chatOpen}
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
