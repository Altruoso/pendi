<script lang="ts">
	import { OnboardingProfile, type Amenity, type Sex, type SignupRequest } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { toast } from 'svelte-sonner';
	import { Sparkles, Lock, ChevronLeft } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import StepProgress from '@pendi/ui/step-progress';
	import AccountForm from '$lib/components/account-form.svelte';
	import OnboardingWizard from '$lib/components/onboarding-wizard.svelte';
	import OnboardingPayment from '$lib/components/onboarding-payment.svelte';
	import PendiChat from '$lib/components/chat/pendi-chat.svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { subscription } from '$lib/subscription.svelte.js';
	import { lifeSignal } from '$lib/life-signal.svelte.js';
	import { saveProfile, loadProfile } from '$lib/profile.js';
	import {
		takePendingConsent,
		peekPendingConsent,
		setPendingConsent,
		clearPendingConsent
	} from '$lib/consent.js';
	import {
		saveOnboardingDraft,
		peekOnboardingDraft,
		clearOnboardingDraft
	} from '$lib/onboarding-draft.js';

	// Build first, save later. A fresh visitor walks the narrative acts (who you
	// are → what you do → what you have → a first look at a REAL generated day)
	// with everything held client-side; the account step is the LAST step, framed
	// as saving work they already own — never a wall in front of it. A signed-in
	// arrival (an OAuth signup, or a resumed signup) skips the save step and gets
	// the trial interstitial right after the identity act, exactly as before.
	// The acts themselves are the shared <OnboardingWizard> (also mounted by
	// native's /welcome/profile, which has no account step).
	const ACT_COUNT = 4;
	// Fresh visitors: the four acts, then the account save.
	const GUEST_STEPS = [
		'Who you are',
		'What you do',
		'What you have',
		'A first look',
		'Save your days'
	];
	// Signed-in arrivals: no save step; the trial ('Your plan') sits after act 1.
	const MEMBER_STEPS = ['Who you are', 'Your plan', 'What you do', 'What you have', 'A first look'];

	// True once an account exists (signed up or already signed in).
	let accountDone = $state(false);
	// The guest reached the save step (all acts done, account form on screen).
	let atAccount = $state(false);
	// Signed-in mid-wizard trial interstitial (after act 1), exactly as before.
	let showTrial = $state(false);
	let paymentDone = $state(false);
	// Guest path: the trial runs AFTER the account exists (it needs one), right
	// before the final save. `trialSettled` remembers a decision across redirects.
	let postAccountTrial = $state(false);
	let trialSettled = $state(false);
	// A signed-in user who built everything as a guest (OAuth / verified-email
	// return): Finish routes through the end-of-flow trial gate, not a plain submit.
	let endTrialPending = $state(false);
	let finalizing = $state(false);
	// Where the wizard (re)mounts, kept fresh by onActChange + the resume paths.
	let resumeAct = $state(1);
	let currentAct = $state(1);
	// Act 1's micro-step position, same lifecycle: reported by the wizard,
	// stashed in the draft, restored on remount (the wizard clamps out-of-range).
	let resumeSub = $state(1);
	let currentSub = $state(1);
	// Flips once the mount restore has decided where to resume. It re-keys the
	// wizard, because for a GUEST nothing else in the key changes: the wizard
	// mounts at act 1 before the async restore lands, and `initialAct` is read
	// exactly once — without this remount a mid-act reload would dump the guest
	// back to act 1 (and the draft writer would then clobber the stored act).
	let restored = $state(false);
	// Guards: no draft writes until the mount restore settled / after the save.
	let hydrated = $state(false);
	let finished = false;
	// Acts 2-3 offer an AI chat-fill accelerator (signed-in trial users only).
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
			if (!f.valid) return;
			try {
				await persistProfile(f.data);
			} catch {
				toast.error("Couldn't save your profile just now. Please try again.");
			}
		}
	});

	const { form: formData } = form;

	// The ONE completing save: attach the consent captured at signup (email or
	// OAuth) and flip the gate open. onboardingComplete:true is the ONLY thing
	// that opens the app gate — reaching the end is what makes onboarding done
	// (the chat-fill early save left it false). A failed save puts the consent
	// back so a retry isn't rejected for arriving consent-less.
	async function persistProfile(data: OnboardingProfile) {
		const consent = takePendingConsent();
		finished = true;
		try {
			await saveProfile({
				...(consent ? { ...data, consent } : data),
				onboardingComplete: true
			});
		} catch (e) {
			finished = false;
			if (consent) setPendingConsent(consent);
			throw e;
		}
		clearOnboardingDraft();
		await goto(resolve('/'));
	}

	onMount(async () => {
		await auth.restore();
		// Already signed in (e.g. finishing setup) → the account step is done.
		if (auth.isLoggedIn) accountDone = true;
		// If a profile row already exists — a reload part-way through AI chat-fill
		// (which saved the row early), or an account already set up — the server is
		// the source of truth. Reseed from it and resume past the trial, so a later
		// manual finish can never overwrite what the chat already saved.
		if (auth.isLoggedIn) {
			try {
				const existing = await loadProfile();
				if (existing) {
					// Onboarding already finished (a post-setup checkout hop landing
					// back here, or a manual visit) → the app, not the wizard.
					if (existing.onboardingComplete !== false) {
						clearOnboardingDraft();
						await goto(resolve('/'));
						return;
					}
					form.reset({ data: existing });
					paymentDone = true;
					resumeAct = 2;
					currentAct = 2;
					profileSaved = true;
					void subscription.hydrate();
					restored = true;
					hydrated = true;
					return;
				}
			} catch {
				/* no profile yet, or offline — fall through to the draft path */
			}
		}
		// A draft survives every full-page departure: the guest's own reload, the
		// OAuth signup hand-off, the email-verification round trip, and the Dodo
		// checkout redirect. Peeked, not consumed — a browser Back to the return
		// page and forward again still restores; it's cleared only when onboarding
		// finishes (and on logout).
		const draft = peekOnboardingDraft();
		if (draft) {
			$formData = { ...$formData, ...(draft.data as Partial<typeof $formData>) };
			trialSettled = draft.trialDone ?? false;
			if (auth.isLoggedIn && draft.readyToSave) {
				// They built everything as a guest, then account creation took them
				// away. Resume at the first-look act with one Finish (routed through
				// the trial gate) between them and their first day. Nothing re-asked.
				endTrialPending = true;
				resumeAct = ACT_COUNT;
				paymentDone = true; // the mid-wizard trial slot never re-runs here
			} else if (auth.isLoggedIn) {
				paymentDone = draft.trialDone ?? false;
				resumeAct = clampAct(draft.act ?? (paymentDone ? 2 : 1));
				if (paymentDone) void subscription.hydrate();
			} else {
				resumeAct = clampAct(draft.act ?? 1);
				if (draft.readyToSave) atAccount = true;
			}
			// Keep the writer honest from the first debounce: the wizard reports
			// its act only after the remount, and while the SAVE step is showing
			// (wizard unmounted) nothing reports at all — without this a reload
			// there would persist act 1 over the draft's real position.
			currentAct = resumeAct;
			resumeSub = draft.sub ?? 1;
			currentSub = resumeSub;
		}
		restored = true;
		hydrated = true;
	});

	const clampAct = (a: number) => Math.min(Math.max(a, 1), ACT_COUNT);

	// Continuous draft: while onboarding is in progress AND the server holds no
	// row yet, keep the form + position stashed so nothing typed is lost to a
	// redirect or reload. After a chat-fill early save (`profileSaved`) the
	// SERVER is the source of truth and the writer stops — a reload then reseeds
	// from the server, so manual edits made after that point ride only as far as
	// the next chat entry or Finish. Debounced; guarded until the restore settled.
	let draftTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const data = $formData;
		const meta = {
			act: currentAct,
			sub: currentSub,
			trialDone: trialSettled || paymentDone,
			readyToSave: atAccount || endTrialPending || postAccountTrial
		};
		if (!hydrated || finished || profileSaved) return;
		clearTimeout(draftTimer);
		draftTimer = setTimeout(() => {
			if (finished || profileSaved) return;
			saveOnboardingDraft(data, meta);
		}, 400);
		return () => clearTimeout(draftTimer);
	});

	// ── Signed-in mid-wizard trial (after act 1) ─────────────────────────────
	// After act 1 validates the wizard hands control here. Show the trial screen,
	// unless the user is already entitled (resumed / redeemed) — then just proceed.
	function onReachTrial() {
		resumeAct = 2;
		// Already decided (entitled, or settled on the guest path before a failed
		// final save bounced them back) → straight on, never a second trial ask.
		if (subscription.aiEntitled || trialSettled) paymentDone = true;
		else showTrial = true;
	}
	// The user decided on the trial screen (skipped or redeemed a code, no redirect)
	// → re-mount the wizard at act 2.
	function resumeAfterTrial() {
		showTrial = false;
		resumeAct = 2;
		paymentDone = true;
	}
	// Persist the in-progress form before the checkout redirect wipes the page.
	function saveDraftBeforeCheckout() {
		saveOnboardingDraft($formData, { act: 2, trialDone: true });
	}

	// ── Guest flow: acts first, account last ─────────────────────────────────
	function goToAccount() {
		resumeAct = ACT_COUNT;
		atAccount = true;
		saveOnboardingDraft($formData, { act: ACT_COUNT, trialDone: trialSettled, readyToSave: true });
	}
	function backToWizard() {
		// In-memory answers live in the shell's superForm — nothing is lost.
		atAccount = false;
	}
	// After the account exists: run the trial interstitial once (it needs an
	// account to attach to, which is why it sits here on the guest path), then
	// persist everything in one submit. OnboardingPayment self-skips when billing
	// is off or the user is already entitled, so this never traps anyone.
	function runEndTrial() {
		if (trialSettled) {
			void finalize();
			return;
		}
		postAccountTrial = true;
	}
	function saveDraftBeforeEndCheckout() {
		saveOnboardingDraft($formData, { act: ACT_COUNT, trialDone: true, readyToSave: true });
	}
	async function finalize() {
		postAccountTrial = false;
		trialSettled = true;
		finalizing = true;
		try {
			const result = await form.validateForm({ update: true });
			if (!result.valid) {
				// Back into the wizard, where the field errors show.
				endTrialPending = true;
				resumeAct = 1;
				finalizing = false;
				toast.error('A detail needs another look before we can save.');
				return;
			}
			await persistProfile(result.data as OnboardingProfile);
		} catch {
			finalizing = false;
			endTrialPending = true;
			resumeAct = ACT_COUNT;
			toast.error("Couldn't save your setup just now. Please try again.");
		}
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
	// we can't finish the save yet — gate on a verify-email screen instead. The
	// draft keeps everything built; verifying then logging in resumes at the end.
	let awaitingVerification = $state(false);
	let signupEmail = $state('');
	let resending = $state(false);
	let resent = $state(false);

	async function onAccount(req: SignupRequest) {
		// throws (e.g. email taken) → surfaced by AccountForm
		const signedIn = await auth.signup(req);
		if (signedIn) {
			accountDone = true;
			atAccount = false;
			runEndTrial();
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
	// A guest who already has an account heads to login instead (their draft
	// stays on this device; a finished account clears it on return).
	async function goLogin() {
		await goto(resolve('/login'));
	}
</script>

<main class="mx-auto max-w-2xl px-5 pt-12 {chatOpen ? 'pb-[62dvh] sm:pb-28' : 'pb-28'}">
	{#if awaitingVerification}
		<div class="space-y-3">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Check your inbox</h1>
			<p class="text-muted-foreground">
				We sent a verification link to <span class="font-medium text-foreground">{signupEmail}</span
				>. Click it to verify your email, then log in to finish saving your setup.
			</p>
			<p class="text-sm text-muted-foreground">
				Everything you built is kept safe on this device. Log in after verifying and you'll pick up
				right where you left off.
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
	{:else if postAccountTrial}
		<!-- Guest path, account just created: the trial interstitial (it needs an
		     account to attach to). Skippable; self-skips when billing is off or
		     the user is already entitled. Deciding leads into the one final save. -->
		<OnboardingPayment onDone={finalize} onBeforeCheckout={saveDraftBeforeEndCheckout} />
	{:else if finalizing}
		<div class="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center">
			<div
				class="size-6 animate-spin rounded-full border-2 border-muted border-t-primary"
				aria-label="Saving your setup"
			></div>
			<p class="text-sm text-muted-foreground">Saving your days…</p>
		</div>
	{:else if atAccount && !accountDone}
		<!-- The save step: the LAST step. The user has already built their setup;
		     this just gives it a home. Consent (13+ / Terms) is captured here,
		     before the account is created. -->
		<header class="mb-8 space-y-4">
			<StepProgress steps={GUEST_STEPS} current={GUEST_STEPS.length} minFill={0.2} encouraging />
			<div class="space-y-2">
				<h1 class="font-display text-3xl font-semibold tracking-tight">
					Save your setup so your days sync everywhere
				</h1>
				<p class="text-muted-foreground">
					Your answers are kept, this just gives them a home. Pendi will build
					{$formData.name ? `${$formData.name}'s` : 'your'} first day the moment you're in.
				</p>
			</div>
		</header>

		<AccountForm name={$formData.name} submitLabel="Continue" onsubmit={onAccount} />
		<div class="mt-6 flex items-center justify-between border-t pt-5">
			<Button type="button" variant="ghost" onclick={backToWizard}>
				<ChevronLeft class="mr-1 size-4" /> Back
			</Button>
			<p class="text-sm text-muted-foreground">
				Already have an account?
				<a class="text-primary underline-offset-4 hover:underline" href={resolve('/login')}
					>Log in</a
				>
			</p>
		</div>
	{:else}
		{#if accountDone && !showTrial && auth.user?.email && currentAct === 1 && currentSub === 1}
			<!-- OAuth signups often never see the email their provider gave us; show
			     it up front so they know their account email (it's what support and
			     receipts key on). ONCE, on the very first screen — repeating it on
			     every micro-step would give each "one question" page a second topic.
			     The trial screen shows the same email itself. -->
			<p class="mb-5 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
				You're signed in as
				<span class="font-medium text-foreground">{auth.user.email}</span>. That's your Pendi
				account email, the one to mention if you ever need help.
			</p>
		{/if}
		{#if accountDone && showTrial}
			<!-- Signed-in arrivals: invest in Pendi AI (or continue on Free). Sits
			     between act 1 and the rest of the wizard; skippable and self-skips
			     when billing is off. -->
			<OnboardingPayment
				stepLabels={MEMBER_STEPS}
				stepIndex={1}
				onDone={resumeAfterTrial}
				onBeforeCheckout={saveDraftBeforeCheckout}
			/>
		{:else}
			<!-- `paymentDone` re-keys the wizard so it re-mounts at the right act
			     after the trial step, and `restored` re-keys it once the mount
			     restore lands (props alone wouldn't reset the internal act state —
			     for a guest neither flag ever flips, so without `restored` a mid-act
			     reload would stay on act 1). The chat-fill runs as a floating pane
			     OVER this form (below), so the user always sees what's recorded. -->
			{#key `${accountDone}-${paymentDone}-${restored}`}
				<OnboardingWizard
					{form}
					loggedIn={auth.isLoggedIn}
					stepLabels={accountDone ? MEMBER_STEPS : GUEST_STEPS}
					totalActs={ACT_COUNT}
					stepOffset={0}
					insertedStepAfterAct={accountDone ? 1 : undefined}
					initialAct={resumeAct}
					initialSub={resumeSub}
					pauseAfterAct={accountDone && !paymentDone ? 1 : undefined}
					onPause={onReachTrial}
					onExit={accountDone ? switchAccount : goLogin}
					exitLabel={accountDone ? 'Log in with a different account' : 'Have an account? Log in'}
					consentSettled={profileSaved}
					chatFillBanner={accountDone ? chatFillBanner : undefined}
					onFinish={!accountDone ? goToAccount : endTrialPending ? runEndTrial : undefined}
					finishLabel={!accountDone ? 'Continue' : 'Finish setup'}
					onActChange={(a, s) => {
						currentAct = a;
						resumeAct = a;
						if (s != null) {
							currentSub = s;
							resumeSub = s;
						}
					}}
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
