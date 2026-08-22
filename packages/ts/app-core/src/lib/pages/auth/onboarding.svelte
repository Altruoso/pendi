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
	import Loader from '@pendi/ui/loader';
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
		clearPendingConsent,
		hasPendingConsent
	} from '$lib/consent.js';
	import {
		saveOnboardingDraft,
		peekOnboardingDraft,
		clearOnboardingDraft
	} from '$lib/onboarding-draft.js';
	import {
		pollVerificationClaim,
		getPendingVerification as peekPendingVerification
	} from '$lib/verification-claim.js';

	// Build first, save later: a fresh visitor walks the four acts entirely
	// client-side and the account step comes LAST, framed as giving work they
	// already own a home. The trial is one skippable offer after it, never a gate.
	// The acts are the shared <OnboardingWizard>, which native's /welcome/profile
	// also mounts without an account step.
	const ACT_COUNT = 4;
	const GUEST_STEPS = [
		'Who you are',
		'What you do',
		'What you have',
		'A first look',
		'Save your days'
	];
	const MEMBER_STEPS = ['Who you are', 'What you do', 'What you have', 'A first look'];

	let accountDone = $state(false);
	let atAccount = $state(false);
	let showTrial = $state(false);
	// A guest's chat-fill tap detours through the account save and the trial, then
	// RESUMES the act they left — never the finishing save, since the acts aren't
	// done. In the draft, so the OAuth / verification round trip remembers why it
	// left.
	let chatIntent = $state(false);
	let autoChat = false;
	// The trial slot the flow itself runs: after every act AND the account, right
	// before the finishing save.
	let postAccountTrial = $state(false);
	// In the draft too, so a redirect never causes the trial to be asked twice.
	let trialSettled = $state(false);
	// Built, with an account: the flow may run its own post-setup trial and
	// finishing save. Sticky across reloads via the draft, so a failed save retries.
	let readyToSave = $state(false);
	let finalizing = $state(false);
	let resumeAct = $state(1);
	let currentAct = $state(1);
	let resumeSub = $state(1);
	let currentSub = $state(1);
	// Re-keys the wizard once the mount restore lands: `initialAct` is read exactly
	// once, and for a GUEST nothing else in the key changes, so without the remount
	// a mid-act reload strands them on act 1 and the draft writer stores it.
	let restored = $state(false);
	// Guards: no draft writes until the mount restore settled / after the save.
	let hydrated = $state(false);
	let finished = false;
	let chatOpen = $state(false);
	let profileSaved = $state(false);
	let enteringChat = $state(false);

	const initialData = {
		name: auth.user?.name ?? '',
		// No dob default: the first act collects it and derives the schema-required
		// age from it (PersonalFields).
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
		// Superforms SPA resets to the defaults otherwise, so a failed save would
		// snap the whole build back to the seed.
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

	// `onboardingComplete: true` is the only thing that opens the app gate, and the
	// consent goes back on failure so the retry isn't rejected consent-less.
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
		if (auth.isLoggedIn) accountDone = true;
		// Once a row exists — chat-fill saves early — the SERVER is the source of
		// truth, or a later manual finish overwrites what the chat already saved.
		if (auth.isLoggedIn) {
			try {
				const existing = await loadProfile();
				if (existing) {
					if (existing.onboardingComplete !== false) {
						clearOnboardingDraft();
						await goto(resolve('/'));
						return;
					}
					form.reset({ data: existing });
					resumeAct = 2;
					currentAct = 2;
					profileSaved = true;
					// A chat-fill early save implies the trial decision already ran.
					trialSettled = true;
					void subscription.hydrate();
					restored = true;
					hydrated = true;
					return;
				}
			} catch {
				/* no profile yet, or offline — fall through to the draft path */
			}
		}
		if (auth.isLoggedIn) void subscription.hydrate();
		// Peeked, not consumed: a browser Back to the return page and forward again
		// must still restore.
		const draft = peekOnboardingDraft();
		if (draft) {
			$formData = { ...$formData, ...(draft.data as Partial<typeof $formData>) };
			resumeSub = draft.sub ?? 1;
			trialSettled = draft.trialDone ?? false;
			// The chatIntent branches come FIRST: a draft can carry BOTH intents, and the
			// chat tap is the later-expressed one.
			if (auth.isLoggedIn && draft.chatIntent && hasPendingConsent()) {
				resumeAct = clampAct(draft.act ?? 2);
				if (trialSettled) autoChat = true;
				else {
					chatIntent = true;
					showTrial = true;
				}
			} else if (auth.isLoggedIn && draft.chatIntent) {
				// Chat intent but a plain log in, so no consent for THIS account: the
				// chat's early save would be rejected consent-less, and act 1's last
				// micro-step is where the inline consent lives.
				resumeAct = 1;
				resumeSub = 99;
			} else if (auth.isLoggedIn && draft.readyToSave && hasPendingConsent()) {
				// Built as a guest, then account CREATION took them away — the pending
				// consent stamped at the save step is the signup-in-progress marker, so
				// the flow finishes itself rather than re-asking anything.
				readyToSave = true;
				restored = true;
				hydrated = true;
				runEndTrial();
				return;
			} else if (auth.isLoggedIn && draft.readyToSave) {
				// A built draft, but a plain LOG IN: no consent was captured for THIS
				// account and a consent-less save is rejected, so they re-walk from the
				// consent micro-step. Also the honest path when the account is not the
				// person who built the draft — nothing commits sight-unseen.
				resumeAct = 1;
				resumeSub = 99; // clamped by the wizard to the last micro-step
			} else if (auth.isLoggedIn) {
				resumeAct = clampAct(draft.act ?? 1);
			} else if (draft.readyToSave && peekPendingVerification()) {
				// A reload while waiting on the verification link. Without this the guest
				// falls through to the account form and signs up again with the same
				// address, which by design returns a synthetic user and mints a DECOY
				// claim while clearing the good one — a live spinner against a claim that
				// can never resolve.
				resumeAct = clampAct(draft.act ?? 1);
				signupEmail = peekPendingVerification()?.email ?? '';
				awaitingVerification = true;
			} else {
				resumeAct = clampAct(draft.act ?? 1);
				if (draft.readyToSave) atAccount = true;
				else if (draft.chatIntent) {
					chatIntent = true;
					atAccount = true;
				}
			}
			// The wizard reports its act only after the remount, and while the SAVE
			// step is showing it is unmounted and reports nothing — so without this the
			// first debounce persists act 1 over the draft's real position.
			currentAct = resumeAct;
			currentSub = resumeSub;
		}
		restored = true;
		hydrated = true;
		// Re-read the entitlement: the checkout's webhook may have only just landed.
		if (autoChat) {
			autoChat = false;
			await subscription.hydrate();
			if (subscription.aiEntitled) void enterChatFill();
		}
	});

	// The restore above awaits the network with no timeout of its own, and a hung
	// request must degrade to a usable act 1 rather than an endless spinner.
	$effect(() => {
		const t = setTimeout(() => {
			if (!restored) {
				restored = true;
				hydrated = true;
			}
		}, 4000);
		return () => clearTimeout(t);
	});

	const clampAct = (a: number) => Math.min(Math.max(a, 1), ACT_COUNT);

	// The continuous draft, which is what survives a redirect or reload. It stops
	// once a chat-fill early save exists (`profileSaved`), because from then on the
	// SERVER is the source of truth and a reload reseeds from it.
	let draftTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const data = $formData;
		const meta = {
			act: currentAct,
			sub: currentSub,
			trialDone: trialSettled,
			chatIntent,
			// A chat-intent stop at the account step is NOT the end-of-flow save:
			// its return resumes the acts, never the finishing auto-save.
			readyToSave: (atAccount && !chatIntent) || readyToSave
		};
		if (!hydrated || finished || profileSaved) return;
		clearTimeout(draftTimer);
		draftTimer = setTimeout(() => {
			if (finished || profileSaved) return;
			saveOnboardingDraft(data, meta);
		}, 400);
		return () => clearTimeout(draftTimer);
	});

	function resumeAfterTrial() {
		showTrial = false;
		trialSettled = true;
		if (chatIntent) {
			chatIntent = false;
			if (subscription.aiEntitled) void enterChatFill();
		}
	}
	function saveDraftBeforeCheckout() {
		saveOnboardingDraft($formData, {
			act: currentAct,
			sub: currentSub,
			trialDone: true,
			chatIntent,
			readyToSave: (atAccount && !chatIntent) || readyToSave
		});
	}

	function goToAccount() {
		resumeAct = ACT_COUNT;
		atAccount = true;
		saveOnboardingDraft($formData, { act: ACT_COUNT, trialDone: trialSettled, readyToSave: true });
	}
	// A mid-flow DETOUR, not the end-of-flow save: the draft remembers the why, so
	// even an OAuth round trip comes back to the chat.
	function goToAccountForChat() {
		chatIntent = true;
		atAccount = true;
		saveOnboardingDraft($formData, {
			act: currentAct,
			sub: currentSub,
			trialDone: trialSettled,
			chatIntent: true
		});
	}
	function backToWizard() {
		atAccount = false;
		chatIntent = false;
	}
	function runEndTrial() {
		if (subscription.aiEntitled || trialSettled) {
			void finalize();
			return;
		}
		postAccountTrial = true;
	}
	function saveDraftBeforeEndCheckout() {
		saveOnboardingDraft($formData, {
			act: ACT_COUNT,
			sub: currentSub,
			trialDone: true,
			readyToSave: true
		});
	}
	async function finalize() {
		// A double Finish click, or a stray second onDone, must not run two
		// concurrent saves — the second would arrive consent-less.
		if (finalizing) return;
		postAccountTrial = false;
		trialSettled = true;
		chatIntent = false;
		finalizing = true;
		try {
			const result = await form.validateForm({ update: true });
			if (!result.valid) {
				// Not sticky: a reload mid-fix must resume in the acts where the field
				// errors show, not re-run this save.
				readyToSave = false;
				resumeAct = 1;
				currentAct = 1;
				resumeSub = 1;
				currentSub = 1;
				finalizing = false;
				toast.error('A detail needs another look before we can save.');
				return;
			}
			await persistProfile(result.data as OnboardingProfile);
		} catch {
			finalizing = false;
			resumeAct = ACT_COUNT;
			currentAct = ACT_COUNT;
			toast.error("Couldn't save your setup just now. Please try again.");
		}
	}

	const ONBOARDING_SUGGESTIONS = [
		'I work Monday to Friday, 9 to 5',
		'Add my Tuesday and Thursday class, 6 to 8pm',
		'I want to start running and read more',
		'I have a gym membership and a desk at home',
		'Help me make time for the guitar'
	];
	const ONBOARDING_HINT =
		"Tell me about your week and I'll fill it in as we go: your fixed commitments, the things you want to make time for, and what you have to work with. Tap a starter or just type.";

	// Runs on EVERY chat entry, since `saveProfile` upserts, so manual edits made
	// before opening it come along. The consent is consumed only AFTER the save
	// succeeds, so a failure is retryable.
	async function ensureProfileSaved() {
		const consent = profileSaved ? undefined : peekPendingConsent();
		// `false`, so this early row does not count as finished onboarding: only the
		// wizard's Finish flips the app gate open.
		await saveProfile({
			...(consent ? { ...$formData, consent } : $formData),
			onboardingComplete: false
		});
		if (consent) clearPendingConsent();
		profileSaved = true;
	}

	async function enterChatFill() {
		if (!auth.isLoggedIn) {
			goToAccountForChat();
			return;
		}
		if (!subscription.aiEntitled) {
			chatIntent = true;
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

	// Pull the final server state FIRST: otherwise the wizard's own Finish, or a
	// re-open through `ensureProfileSaved`, pushes a stale form back over the
	// chat's last writes.
	async function closeChatFill() {
		await reseedFromServer();
		chatOpen = false;
	}

	// While the pane is open the chat is the only mutator — onboarding has no
	// autosave — so its `lifeSignal` bump is safe to answer with a full re-pull.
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

	// Where verification is required, signup creates no session and the finishing
	// save cannot run yet. The verify screen polls the claim signup handed back
	// (verification-claim.ts), so opening the link on any device lands the session
	// here and finishes by itself, and the manual path stays on screen throughout.
	let awaitingVerification = $state(false);
	let signupEmail = $state('');
	let resending = $state(false);
	let resent = $state(false);
	// Copy only. 'off' — there was never a claim to poll — renders the pre-poll copy
	// verbatim: promising a wait and then reporting it ended would be a lie about
	// something that never happened.
	let verificationWait = $state<'waiting' | 'stopped' | 'off'>('waiting');
	// Bumping this re-runs the poll effect (Resend restarts a dead wait).
	let pollAttempt = $state(0);

	function onAccountEstablished() {
		accountDone = true;
		atAccount = false;
		if (chatIntent) {
			// The acts aren't done, so never the finishing save.
			showTrial = true;
		} else {
			readyToSave = true;
			runEndTrial();
		}
	}

	async function onAccount(req: SignupRequest) {
		// throws (e.g. email taken) → surfaced by AccountForm
		const signedIn = await auth.signup(req);
		if (signedIn) {
			onAccountEstablished();
		} else {
			signupEmail = req.email;
			verificationWait = 'waiting';
			awaitingVerification = true;
		}
	}

	$effect(() => {
		if (!awaitingVerification) return;
		void pollAttempt;
		const signal = { aborted: false };
		void (async () => {
			const outcome = await pollVerificationClaim({
				signal,
				redeem: (claim, sig) => auth.redeemVerificationClaim(claim, sig)
			});
			if (signal.aborted) return;
			if (outcome === 'verified') {
				awaitingVerification = false;
				onAccountEstablished();
			} else {
				// Nothing was ever waited on, so there is nothing to report: degrade
				// silently to the copy shown when no poll exists.
				verificationWait = outcome === 'no-claim' ? 'off' : 'stopped';
			}
		})();
		return () => {
			signal.aborted = true;
		};
	});

	// A tab that was asleep or offline can have burned its budget doing nothing.
	$effect(() => {
		if (!awaitingVerification || verificationWait !== 'stopped') return;
		const revive = () => {
			if (document.visibilityState === 'visible' && verificationWait === 'stopped') {
				verificationWait = 'waiting';
				pollAttempt += 1;
			}
		};
		window.addEventListener('online', revive);
		document.addEventListener('visibilitychange', revive);
		return () => {
			window.removeEventListener('online', revive);
			document.removeEventListener('visibilitychange', revive);
		};
	});

	async function resend() {
		resending = true;
		resent = false;
		try {
			await auth.resendVerification(signupEmail);
			resent = true;
			// Resend must never land in a state where nothing can happen. Restarting
			// costs no extra email — the redeem endpoint never sends one.
			if (verificationWait === 'stopped') {
				verificationWait = 'waiting';
				pollAttempt += 1;
			}
		} catch {
			toast.error("Couldn't send it just now. Please try again.");
		} finally {
			resending = false;
		}
	}

	// The way out for a signed-in account with no profile (OAuth, or a resumed
	// signup), which is otherwise trapped in the wizard.
	async function switchAccount() {
		await auth.logout();
		await goto(resolve('/login'));
	}
	async function goLogin() {
		await goto(resolve('/login'));
	}
</script>

<!-- While the chat pane is open the COLUMN NEVER MOVES: below 2xl the chat is a
     bottom sheet cleared by padding, and from 2xl it lives in the right gutter. -->
<main class="mx-auto max-w-2xl px-5 pt-12 {chatOpen ? 'pb-[62dvh] 2xl:pb-28' : 'pb-28'}">
	{#if awaitingVerification}
		<div class="space-y-3">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Check your inbox</h1>
			<!-- "An email", never "a verification link": an address that already has an
			     account gets a "you already have an account" notice instead
			     (duplicate-signup-notice.plugin.ts). The wording has to cover both
			     outcomes without telling this client which one happened, or signup
			     becomes an oracle for whether an address is registered. -->
			<p class="text-muted-foreground">
				We sent an email to <span class="font-medium text-foreground">{signupEmail}</span>.
				{#if verificationWait === 'off'}
					Open it to verify your email, then log in to finish saving your setup.
				{:else}
					Open it on any device and we'll pick things up from here.
				{/if}
			</p>
			<p class="text-sm text-muted-foreground">
				Signed up before? The email will say so, and you can log in with your existing account
				instead.
			</p>
			<!-- One live region for the whole wait, so a screen reader is told when it
			     ends and not only when it starts. -->
			<div role="status">
				{#if verificationWait === 'waiting'}
					<p class="flex items-center gap-2 text-sm text-muted-foreground">
						<Loader size="sm" />
						Waiting for that link. You can leave this page open.
					</p>
				{:else if verificationWait === 'stopped'}
					<!-- Covers BOTH "hasn't verified yet" and "verified while this tab
					     slept", because we cannot tell which. -->
					<p class="text-sm text-muted-foreground">
						Verified already? Log in and your setup will be waiting. Not yet? The link still works.
					</p>
				{/if}
			</div>
			<p class="text-sm text-muted-foreground">
				Everything you built is kept safe on this device either way.
			</p>
			<!-- The log-in button keeps ONE weight throughout: demoting it while waiting
			     buries the only working path for the person who already has an account,
			     whose decoy claim means their wait can never resolve. -->
			<div class="flex flex-wrap items-center gap-3 pt-2">
				<Button href={resolve('/login')}>Go to log in</Button>
				<Button variant="ghost" onclick={resend} disabled={resending}>
					{resending ? 'Sending…' : 'Resend email'}
				</Button>
			</div>
			{#if resent}
				<p class="text-sm text-muted-foreground">Sent. Check your inbox (and spam).</p>
			{/if}
			<p class="pt-1 text-sm text-muted-foreground">
				Already have an account? <button
					type="button"
					class="underline underline-offset-4 hover:text-foreground"
					onclick={goLogin}>Log in</button
				> and pick up where you left off.
			</p>
		</div>
	{:else if postAccountTrial}
		<OnboardingPayment onDone={finalize} onBeforeCheckout={saveDraftBeforeEndCheckout} />
	{:else if finalizing}
		<div
			role="status"
			class="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center"
		>
			<Loader size="md" />
			<p class="text-sm text-muted-foreground">Setting up your account…</p>
		</div>
	{:else if !restored}
		<!-- Paint nothing but a quiet beat until the restore decides where to resume:
		     a flash of act 1 is a flash of the wrong step. -->
		<div role="status" class="quiet-loader flex min-h-[50vh] items-center justify-center">
			<Loader size="md" />
			<span class="sr-only">Loading your setup</span>
		</div>
	{:else if atAccount && !accountDone}
		<!-- The save step, or a mid-flow DETOUR when the chat-fill banner sent them —
		     the progress bar then stays on their act. Consent (13+ / Terms) is
		     captured here, before the account exists. -->
		<header class="mb-8 space-y-4">
			<StepProgress
				steps={GUEST_STEPS}
				current={chatIntent ? currentAct : GUEST_STEPS.length}
				minFill={0.2}
				encouraging
			/>
			<div class="space-y-2">
				<h1 class="font-display text-3xl font-semibold tracking-tight">
					{chatIntent
						? 'First, a home for what you build together'
						: 'Save your setup so your days sync everywhere'}
				</h1>
				<p class="text-muted-foreground">
					{#if chatIntent}
						Pendi fills these forms with you in chat and keeps every answer as you go. Everything
						you've entered so far comes along.
					{:else}
						Your answers are kept, this just gives them a home. Pendi will build
						{$formData.name ? `${$formData.name}'s` : 'your'} first day the moment you're in.
					{/if}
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
			<!-- OAuth signups often never see the email their provider gave us, and it
			     is what support and receipts key on. ONCE, on the first screen — on
			     every micro-step it would give each "one question" page a second
			     topic. -->
			<p class="mb-5 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
				You're signed in as
				<span class="font-medium text-foreground">{auth.user.email}</span>. That's your Pendi
				account email, the one to mention if you ever need help.
			</p>
		{/if}
		{#if accountDone && showTrial}
			<OnboardingPayment onDone={resumeAfterTrial} onBeforeCheckout={saveDraftBeforeCheckout} />
		{:else}
			<!-- The key is what resets the wizard's internal act state; props alone do
			     not, so without `restored` a mid-act reload stays on act 1. -->
			{#key `${accountDone}-${restored}`}
				<OnboardingWizard
					{form}
					loggedIn={auth.isLoggedIn}
					stepLabels={accountDone ? MEMBER_STEPS : GUEST_STEPS}
					totalActs={ACT_COUNT}
					stepOffset={0}
					initialAct={resumeAct}
					initialSub={resumeSub}
					onExit={accountDone ? switchAccount : goLogin}
					exitLabel={accountDone ? 'Log in with a different account' : 'Have an account? Log in'}
					consentSettled={profileSaved}
					{chatFillBanner}
					onFinish={!accountDone ? goToAccount : runEndTrial}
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
	<!-- Non-modal on purpose: the user watches details land in the form behind it. -->
	<section
		class="fixed inset-x-0 bottom-0 z-50 mx-auto flex h-[58dvh] w-full flex-col overflow-hidden rounded-t-2xl border bg-background shadow-2xl sm:max-w-xl 2xl:right-4 2xl:bottom-4 2xl:mr-0 2xl:h-[70vh] 2xl:max-h-[640px] 2xl:w-[400px] 2xl:max-w-none 2xl:rounded-2xl 2xl:inset-x-auto"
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
	<!-- Sits atop acts 2-3, for GUESTS too — AI is an accelerator on the same
	     fields, never the only door. Held until entitlement is known so a just-paid
	     member never flashes the locked variant; a guest has none to wait on. -->
	{#if (subscription.loaded || !accountDone) && !chatOpen}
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
							: accountDone
								? 'Pendi AI can interview you and fill these in. It comes with the free trial.'
								: 'Pendi AI can interview you and fill these in with you.'}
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
						{:else if accountDone}
							Start the free trial
						{:else}
							Set it up with Pendi AI
						{/if}
					</Button>
					{#if !subscription.aiEntitled && !accountDone}
						<!-- Honest about the detour BEFORE the tap. -->
						<p class="mt-2 text-xs text-muted-foreground">
							Takes a free account and the AI trial. Your answers so far come along.
						</p>
					{/if}
				</div>
			</div>
		</div>
	{/if}
{/snippet}

<style>
	/* Reveals late, so the common instant restore never blinks a spinner at all.
	   Opacity-only, so reduced-motion is respected. */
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
