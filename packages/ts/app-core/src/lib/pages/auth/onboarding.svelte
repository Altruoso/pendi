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

	// Build first, save later. A fresh visitor walks the narrative acts (who you
	// are → what you do → what you have → a first look at a REAL generated day)
	// with everything held client-side; the account step is the LAST step, framed
	// as saving work they already own — never a wall in front of it. Once the
	// account exists (email signup, or the OAuth / verified-email round trip),
	// the flow runs the ONE post-setup trial screen — after the timeline and the
	// account, never before the work and never mid-wizard — then finishes under
	// a "setting up" beat into the app. The trial is an offer, not a gate:
	// skippable, and it self-skips when billing is off or the user is already
	// entitled. A signed-in arrival (logged in before onboarding) walks the same
	// acts and meets the same single end-of-flow trial at Finish. The acts
	// themselves are the shared <OnboardingWizard> (also mounted by native's
	// /welcome/profile, which has no account step).
	const ACT_COUNT = 4;
	// Fresh visitors: the four acts, then the account save.
	const GUEST_STEPS = [
		'Who you are',
		'What you do',
		'What you have',
		'A first look',
		'Save your days'
	];
	// Signed-in arrivals: the same acts, no save step.
	const MEMBER_STEPS = ['Who you are', 'What you do', 'What you have', 'A first look'];

	// True once an account exists (signed up or already signed in).
	let accountDone = $state(false);
	// The guest reached the save step (all acts done, account form on screen).
	let atAccount = $state(false);
	// The trial screen opened by the user's own tap on the chat-fill banner.
	let showTrial = $state(false);
	// The chat-fill banner is where this journey began: a GUEST's tap detours
	// through the account save (chat needs somewhere to write) and the trial,
	// then RESUMES the act they left and opens the chat — never the finishing
	// save; the acts aren't done. Persisted in the draft so the OAuth /
	// verification round trip remembers why it left.
	let chatIntent = $state(false);
	// Open the chat right after the mount restore (a chat-intent return whose
	// trial was already decided on the way, e.g. the checkout round trip).
	let autoChat = false;
	// The POST-SETUP trial slot: after every act and the account, right before
	// the finishing save — the one place the flow itself offers the trial
	// (skippable; self-skips when billing is off or the user is entitled).
	let postAccountTrial = $state(false);
	// A trial decision was made somewhere (started, redeemed, or skipped) —
	// remembered across redirects via the draft so it's never asked twice.
	let trialSettled = $state(false);
	// Everything was built and the account exists — the flow may run its
	// post-setup trial + finishing save on its own (the OAuth / verification
	// return, or right after email signup). Sticky across reloads via the
	// draft, so a failed save retries.
	let readyToSave = $state(false);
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
		// Entitlement powers the chat-fill banner's variant; hydrate it whenever
		// a session exists (it no-ops for guests).
		if (auth.isLoggedIn) void subscription.hydrate();
		// A draft survives every full-page departure: the guest's own reload, the
		// OAuth signup hand-off, the email-verification round trip, and the Dodo
		// checkout redirect. Peeked, not consumed — a browser Back to the return
		// page and forward again still restores; it's cleared only when onboarding
		// finishes (and on logout).
		const draft = peekOnboardingDraft();
		if (draft) {
			$formData = { ...$formData, ...(draft.data as Partial<typeof $formData>) };
			resumeSub = draft.sub ?? 1;
			trialSettled = draft.trialDone ?? false;
			// The chatIntent branches come FIRST: a draft can carry BOTH intents
			// (a failed finish, then a banner tap kept readyToSave in memory), and
			// the chat tap is the later-expressed one — resume their act with the
			// chat journey; Finish is still one act away, nothing is lost.
			if (auth.isLoggedIn && draft.chatIntent && hasPendingConsent()) {
				// The account hop began at the chat-fill banner mid-acts: resume the
				// act they left and pick the journey back up — the trial screen if
				// it wasn't decided on the way, else straight to opening the chat
				// (entitlement permitting) once the restore settles.
				resumeAct = clampAct(draft.act ?? 2);
				if (trialSettled) autoChat = true;
				else {
					chatIntent = true;
					showTrial = true;
				}
			} else if (auth.isLoggedIn && draft.chatIntent) {
				// Chat intent but a plain log in (no consent for THIS account): the
				// consent micro-step first — the chat's early save would be
				// rejected consent-less. The banner is one tap away after.
				resumeAct = 1;
				resumeSub = 99;
			} else if (auth.isLoggedIn && draft.readyToSave && hasPendingConsent()) {
				// They built everything as a guest, then account CREATION took them
				// away (OAuth hand-off, or the email-verification round trip) — the
				// pending consent stamped at the save step is the signup-in-progress
				// marker. The work is done and the account exists: run the ONE
				// post-setup trial screen (skippable; self-skips when already
				// decided, entitled, or billing-off), then finish under a "setting
				// up" beat into the app. No re-asked questions, no timeline
				// parking, no extra Continue.
				readyToSave = true;
				restored = true;
				hydrated = true;
				runEndTrial();
				return;
			} else if (auth.isLoggedIn && draft.readyToSave) {
				// A built draft, but a plain LOG IN (the "Already have an account?"
				// path) — no consent was ever captured for THIS account, and a
				// consent-less save would be rejected anyway. Resume at act 1's
				// LAST micro-step, where the inline consent checkboxes live; from
				// there they re-walk (and review) the built acts to Finish. Also
				// the honest path when the account isn't the person who built the
				// draft: nothing commits sight-unseen.
				resumeAct = 1;
				resumeSub = 99; // clamped by the wizard to the last micro-step
			} else if (auth.isLoggedIn) {
				resumeAct = clampAct(draft.act ?? 1);
			} else if (draft.readyToSave && peekPendingVerification()) {
				// A reload while waiting on the verification link. WITHOUT this the
				// guest falls through to the account form and signs up again with
				// the same address — which, by design, returns a synthetic user and
				// mints a DECOY claim, while clearing the good one. They would then
				// watch a live spinner against a claim that can never resolve. So
				// restore the wait instead and let the poll below pick it up.
				resumeAct = clampAct(draft.act ?? 1);
				signupEmail = peekPendingVerification()?.email ?? '';
				awaitingVerification = true;
			} else {
				resumeAct = clampAct(draft.act ?? 1);
				if (draft.readyToSave) atAccount = true;
				else if (draft.chatIntent) {
					// A reload at the chat-detour account step: keep the detour, same
					// as the end-of-flow save step keeps its.
					chatIntent = true;
					atAccount = true;
				}
			}
			// Keep the writer honest from the first debounce: the wizard reports
			// its act only after the remount, and while the SAVE step is showing
			// (wizard unmounted) nothing reports at all — without this a reload
			// there would persist act 1 over the draft's real position.
			currentAct = resumeAct;
			currentSub = resumeSub;
		}
		restored = true;
		hydrated = true;
		// A chat-intent return whose trial was decided on the way: re-read the
		// entitlement (the checkout's webhook may have just landed) and open the
		// chat they left to get. Not entitled (they skipped) → the resumed act's
		// banner carries on; nothing is owed.
		if (autoChat) {
			autoChat = false;
			await subscription.hydrate();
			if (subscription.aiEntitled) void enterChatFill();
		}
	});

	// The restore above awaits network (session, profile) with no timeout of its
	// own — a hung request must degrade to a usable act 1, never an endless
	// spinner. The real restore still wins whenever it lands first.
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

	// ── The trial screen from the chat-fill banner (mid-wizard, by choice) ───
	// On a decision without a redirect (skip / code) the wizard re-mounts where
	// the user was (`resumeAct`/`resumeSub` stay fresh via onActChange); the
	// decision settles the trial so the end-of-flow slot never asks again. A
	// chat-intent decision that ends ENTITLED opens the chat the tap asked for.
	function resumeAfterTrial() {
		showTrial = false;
		trialSettled = true;
		if (chatIntent) {
			chatIntent = false;
			if (subscription.aiEntitled) void enterChatFill();
		}
	}
	// Persist the in-progress form before the checkout redirect wipes the page.
	function saveDraftBeforeCheckout() {
		saveOnboardingDraft($formData, {
			act: currentAct,
			sub: currentSub,
			trialDone: true,
			chatIntent,
			readyToSave: (atAccount && !chatIntent) || readyToSave
		});
	}

	// ── Guest flow: acts first, account last ─────────────────────────────────
	function goToAccount() {
		resumeAct = ACT_COUNT;
		atAccount = true;
		saveOnboardingDraft($formData, { act: ACT_COUNT, trialDone: trialSettled, readyToSave: true });
	}
	// A guest's chat-fill tap: the chat needs an account to write to, so stop at
	// the account step FIRST — framed as a mid-flow detour (the progress bar
	// stays on their act), never the end-of-flow save. The draft remembers the
	// act and the why, so even an OAuth round trip comes back to the chat.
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
		// In-memory answers live in the shell's superForm — nothing is lost.
		atAccount = false;
		chatIntent = false;
	}
	// ── The post-setup trial, then the one finishing save ────────────────────
	// Runs the moment the built setup and the account coexist: right after email
	// signup, on the OAuth / verification return, and at a signed-in member's
	// Finish. The trial sits HERE — after the timeline act and the account,
	// never before the work — as a skippable offer (OnboardingPayment self-skips
	// when billing is off or the user is already entitled, so it never traps).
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
	// The finishing save. Shows the "setting up" beat, then lands in the app.
	// Failure paths drop back into the wizard: field errors at the start, a
	// transient save error at the first-look act with one Finish to retry.
	async function finalize() {
		// Re-entrancy: a double Finish click, or a stray second onDone, must not
		// run two concurrent saves (the second would arrive consent-less).
		if (finalizing) return;
		postAccountTrial = false;
		trialSettled = true;
		// Finishing supersedes any in-flight chat detour.
		chatIntent = false;
		finalizing = true;
		try {
			const result = await form.validateForm({ update: true });
			if (!result.valid) {
				// Back into the wizard, where the field errors show. Not sticky —
				// a reload mid-fix must resume in the acts, not re-run this save.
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

	// Open the docked chat. A GUEST detours through the account save first (the
	// chat needs somewhere to write); a Free member is routed to the trial
	// screen — both without losing anything ($formData is untouched), and both
	// come back HERE once entitled. An entitled member gets the floating chat
	// the moment their profile row exists.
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
	// draft keeps everything built either way.
	//
	// That screen used to be the end of the road: verify, come back, log in, and
	// only then finish — three context switches and a re-auth at the moment
	// someone has just built their whole setup. So while it's up we quietly poll
	// the claim the signup handed back (see verification-claim.ts). The moment
	// the link is opened, on this device or their phone, the session lands here
	// and the finishing save runs itself. Nothing is retyped.
	//
	// The manual path is untouched and always visible: verifying and logging in
	// resumes at the finish exactly as before. If polling times out or can't
	// reach the server we say so plainly and hand it back.
	let awaitingVerification = $state(false);
	let signupEmail = $state('');
	let resending = $state(false);
	let resent = $state(false);
	// How the wait is going, for copy only — the manual path is on screen in
	// every one of these states.
	//  - 'waiting' : polling.
	//  - 'stopped' : the budget ran out or the claim lapsed. Say so.
	//  - 'off'     : there was never a claim to poll (an API too old to issue
	//                one, a proxy stripping the header, unreadable storage).
	//                Renders the ORIGINAL pre-poll copy verbatim: promising a
	//                wait and then reporting it ended would be a lie about
	//                something that never happened.
	let verificationWait = $state<'waiting' | 'stopped' | 'off'>('waiting');
	// Bumping this re-runs the poll effect (Resend restarts a dead wait).
	let pollAttempt = $state(0);

	// The account now exists and a session is in hand — from a signup that signed
	// us straight in, or from the verification poll landing. Same continuation
	// either way, so both callers share it.
	function onAccountEstablished() {
		accountDone = true;
		atAccount = false;
		if (chatIntent) {
			// A chat-fill detour: the trial next (chat rides the entitlement),
			// then back to the act they left — the acts aren't done, so never
			// the finishing save.
			showTrial = true;
		} else {
			readyToSave = true;
			// Account made → the post-setup trial slot (skippable,
			// self-skipping), then the finishing save and the app.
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

	// Wait for the verification click. Cancelled on unmount (or if the screen is
	// left any other way) so a departed page never keeps polling. Re-runs when
	// pollAttempt is bumped, which is how Resend revives a stopped wait.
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
				// 'no-claim' means we never had anything to wait on, so there is
				// nothing to tell the user about — degrade silently to the copy
				// they would have seen before any of this existed.
				verificationWait = outcome === 'no-claim' ? 'off' : 'stopped';
			}
		})();
		return () => {
			signal.aborted = true;
		};
	});

	// A tab that was asleep or offline can have burned its budget doing nothing.
	// Coming back to it is the clearest possible "I am still here", so treat it
	// as a reason to look again rather than making the user find a button.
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
			// Tapping Resend is the strongest statement of intent in this flow, so
			// it must not land in a state where nothing can happen. Restart the
			// wait. If the claim is genuinely dead the restarted poll learns that
			// within seconds and returns here, and it costs no extra email: the
			// redeem endpoint never sends one.
			if (verificationWait === 'stopped') {
				verificationWait = 'waiting';
				pollAttempt += 1;
			}
		} catch {
			// Visible failure: with the original email lost, this button is the
			// user's one sure path to a fresh link.
			toast.error("Couldn't send it just now. Please try again.");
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

<!-- While the chat pane is open the COLUMN NEVER MOVES: below 2xl the chat
     is a bottom sheet (cleared by padding), and from 2xl the side pane lives
     entirely in the right gutter beside the centered column - the one width
     range where it truly fits without occluding or displacing anything. -->
<main class="mx-auto max-w-2xl px-5 pt-12 {chatOpen ? 'pb-[62dvh] 2xl:pb-28' : 'pb-28'}">
	{#if awaitingVerification}
		<div class="space-y-3">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Check your inbox</h1>
			<!-- "We sent an email", not "we sent a verification link": if this address
			     already has an account, no verification link exists to send and the
			     API mails a "you already have an account" notice instead (see
			     duplicate-signup-notice.plugin.ts). The old copy promised a link that
			     for that person never arrives, and the wait below can never resolve.
			     The wording covers BOTH outcomes without telling this client which
			     one happened — saying so would make signup an oracle for whether an
			     address is registered. Whoever opens the inbox learns the truth from
			     the email itself, which is the one place it is safe to say. -->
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
			<!-- One live region for the whole wait, so a screen reader is told when
			     it ends and not only when it starts. -->
			<div role="status">
				{#if verificationWait === 'waiting'}
					<p class="flex items-center gap-2 text-sm text-muted-foreground">
						<Loader size="sm" />
						Waiting for that link. You can leave this page open.
					</p>
				{:else if verificationWait === 'stopped'}
					<!-- Covers BOTH "hasn't verified yet" and "verified while this tab
					     slept", because we cannot tell which, and guessing wrong reads
					     as the app not knowing what happened. -->
					<p class="text-sm text-muted-foreground">
						Verified already? Log in and your setup will be waiting. Not yet? The link still works.
					</p>
				{/if}
			</div>
			<p class="text-sm text-muted-foreground">
				Everything you built is kept safe on this device either way.
			</p>
			<!-- The log-in button keeps ONE weight throughout. Demoting it while
			     waiting would quietly bury the only working path for the person who
			     already has an account: their signup returned a decoy claim by
			     design, so their wait can never resolve and we cannot detect that. -->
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
		<!-- The post-setup trial: every act done, the account exists — the one
		     place the flow offers Pendi AI. Skippable ("Maybe later"), self-skips
		     when billing is off or the user is entitled. Deciding leads into the
		     one finishing save below. -->
		<OnboardingPayment onDone={finalize} onBeforeCheckout={saveDraftBeforeEndCheckout} />
	{:else if finalizing}
		<!-- The "setting up" beat: the built profile is being saved to the fresh
		     account (also shown for the OAuth / verified-email return, which runs
		     this the moment it lands). Ends in the app. -->
		<div
			role="status"
			class="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center"
		>
			<Loader size="md" />
			<p class="text-sm text-muted-foreground">Setting up your account…</p>
		</div>
	{:else if !restored}
		<!-- Until the mount restore decides where to resume, paint nothing but a
		     quiet beat — never a flash of act 1 (or of the wrong step). The beat
		     itself fades in late, so the common instant path shows nothing. -->
		<div role="status" class="quiet-loader flex min-h-[50vh] items-center justify-center">
			<Loader size="md" />
			<span class="sr-only">Loading your setup</span>
		</div>
	{:else if atAccount && !accountDone}
		<!-- The save step. Normally the LAST step (the user has built everything;
		     this just gives it a home) — or a mid-flow DETOUR when the chat-fill
		     banner sent them (chat needs an account to write to): the progress
		     bar then stays on their act, and the return goes back into it.
		     Consent (13+ / Terms) is captured here, before the account exists. -->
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
			<!-- The trial screen, reached ONLY by the user's own tap on the
			     chat-fill banner. Skippable and self-skips when billing is off;
			     deciding returns to the act they were on. -->
			<OnboardingPayment onDone={resumeAfterTrial} onBeforeCheckout={saveDraftBeforeCheckout} />
		{:else}
			<!-- `restored` re-keys the wizard once the mount restore lands, and
			     `accountDone` re-keys it when the account state flips (props alone
			     wouldn't reset the internal act state — without `restored` a
			     mid-act reload would stay on act 1). The chat-fill runs as a
			     floating pane OVER this form (below), so the user always sees
			     what's recorded. -->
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
	<!-- The chat docks WITHOUT ever moving the layout: a bottom sheet by
	     default (full-width on phones, a centered width-capped dock on wider
	     screens), and a true side pane only from 2xl - the width where the
	     right gutter beside the centered column can hold it whole, occluding
	     nothing. Non-modal on purpose: the user watches details land. -->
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
	<!-- Sits atop acts 2-3, for GUESTS too. Entitled → open the chat; guest /
	     Free → a locked teaser that routes through the account save and the
	     trial, then comes back to this act with the chat open (manual progress
	     is never lost). AI is an accelerator on the same fields, never the only
	     door. For members it's held until entitlement is known, so a just-paid
	     user never flashes the locked variant; a guest has no entitlement to
	     wait on. Hidden while the chat pane is open (the offer is taken). -->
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
						<!-- Honest about the detour BEFORE the tap: the guest path runs
						     through account creation and the AI trial offer. -->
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
	/* The pre-restore beat reveals late: the common instant restore never shows
	   a spinner blink at all. Opacity-only, so reduced-motion is respected. */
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
