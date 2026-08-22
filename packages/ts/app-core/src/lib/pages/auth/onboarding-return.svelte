<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { withSearch } from '$lib/resolve.js';
	import { Sparkles, TriangleAlert, Copy, Check, PartyPopper } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { auth } from '$lib/auth.svelte.js';
	import { subscription, startCheckout } from '$lib/subscription.svelte.js';
	import { celebrate } from '$lib/confetti.js';
	import { api } from '$lib/api.js';

	// Return landing from hosted checkout. On SUCCESS it pulls the fresh entitlement
	// (the webhook reconciles the rest over the `subscription.changed` SSE) and
	// continues into the app; a FAILED or cancelled checkout gets a tracking
	// reference (a server `eventId`, greppable in the API log) rather than a silent
	// drop home. It changes no entitlement — it only reads and reports.

	// The provider appends a status (and sometimes an error) to the return URL, but
	// the exact param names are not contractually documented — so scan several and
	// treat any non-success status, or an error message, as a failure. An
	// already-entitled user is ALWAYS success: a fast webhook can beat us back here.
	const SUCCESS = new Set([
		'succeeded',
		'success',
		'active',
		'paid',
		'complete',
		'completed',
		'trialing',
		'processing'
	]);

	let phase = $state<'working' | 'celebrating' | 'error'>('working');
	let reference = $state('');
	let reason = $state('');
	let rawParams = $state('');
	let copied = $state(false);
	let retrying = $state(false);

	function collectParams(): Record<string, string> {
		const out: Record<string, string> = {};
		if (typeof window === 'undefined') return out;
		for (const [k, v] of new URLSearchParams(window.location.search)) out[k] = v;
		return out;
	}

	// Where checkout began (set by `startCheckout`, survives the round-trip).
	function readCheckoutOrigin(): string {
		try {
			return typeof sessionStorage !== 'undefined'
				? (sessionStorage.getItem('pendi_checkout_origin') ?? '')
				: '';
		} catch {
			return '';
		}
	}
	function clearCheckoutOrigin(): void {
		try {
			sessionStorage.removeItem('pendi_checkout_origin');
		} catch {
			/* ignore */
		}
	}

	onMount(async () => {
		await auth.restore();
		const params = collectParams();
		const status = (
			params.status ??
			params.payment_status ??
			params.subscription_status ??
			params.redirect_status ??
			''
		).toLowerCase();
		const errMsg =
			params.error_message ?? params.error_description ?? params.error ?? params.message ?? '';

		try {
			await subscription.hydrate();
		} catch {
			// A hydrate blip is not a checkout failure — don't decide on it.
		}

		const explicitFail = (!!status && !SUCCESS.has(status)) || !!errMsg;
		const explicitOk = !!status && SUCCESS.has(status);

		// Where checkout began decides the celebration: a re-subscription routes to
		// the Pendi tab and lets it throw the confetti, so the user lands on what
		// they unlocked; onboarding celebrates here and continues. An unknown origin
		// takes the onboarding branch, which never yanks a first-timer out of the
		// wizard.
		const celebrateSuccess = async () => {
			const origin = readCheckoutOrigin();
			clearCheckoutOrigin();
			if (origin === 'resub') {
				try {
					sessionStorage.setItem('pendi_celebrate_ai', '1');
				} catch {
					// The tab still lands; it just won't confetti.
				}
				await goto(withSearch(resolve('/life'), '?tab=pendi'));
				return;
			}
			phase = 'celebrating';
			celebrate();
			await new Promise((r) => setTimeout(r, 2200));
			// Onboarding is not finished — re-enter it. Its mount restores the saved
			// draft and resumes where the user was, with AI now on.
			await goto(resolve('/onboarding'));
		};

		// SUCCESS requires a POSITIVE signal: entitlement already landed, or an
		// explicit success status came back. No signal at all is not success — that
		// would celebrate a user who never actually paid.
		if (subscription.aiEntitled || explicitOk) {
			await celebrateSuccess();
			return;
		}

		if (!explicitFail) {
			// No positive signal AND no explicit failure: usually a webhook still in
			// flight, since the redirect can beat it back. Poll the entitlement
			// briefly rather than flash an error at someone who really did pay.
			for (let i = 0; i < 4 && !subscription.aiEntitled; i++) {
				await new Promise((r) => setTimeout(r, 1500));
				try {
					await subscription.hydrate();
				} catch {
					// keep polling; a blip isn't a verdict
				}
			}
			if (subscription.aiEntitled) {
				await celebrateSuccess();
				return;
			}
			// Still nothing: the charge may only be lagging, so neither declare a hard
			// failure nor falsely celebrate — send them in with no confetti, and
			// `subscription.changed` flips them live if the webhook lands.
			const origin = readCheckoutOrigin();
			clearCheckoutOrigin();
			await goto(
				origin === 'resub' ? withSearch(resolve('/life'), '?tab=pendi') : resolve('/onboarding')
			);
			return;
		}

		reason =
			errMsg ||
			(status ? `Dodo reported the checkout as "${status}".` : 'The payment did not complete.');
		rawParams = JSON.stringify(params, null, 2);
		const localRef = `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
		const outcome = status === 'cancelled' || status === 'canceled' ? 'cancelled' : 'failed';
		try {
			const res = await api.reportCheckoutOutcome({ outcome, status, reason, params });
			reference = res?.eventId || params.subscription_id || params.payment_id || localRef;
		} catch {
			reference = params.subscription_id || params.payment_id || localRef;
		}
		phase = 'error';
	});

	async function tryAgain() {
		retrying = true;
		try {
			// The same origin, so a retry celebrates the way the first attempt would.
			const origin = readCheckoutOrigin() === 'onboarding' ? 'onboarding' : 'resub';
			// Navigates the tab away on success; it only returns here — and resets the
			// button — if nothing opened.
			await startCheckout('pendi', origin);
		} catch {
			retrying = false;
		}
	}

	async function copyReference() {
		try {
			await navigator.clipboard.writeText(reference);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			// Clipboard denied — the id is on screen regardless.
		}
	}
</script>

{#if phase === 'working'}
	<main class="flex min-h-[60vh] flex-col items-center justify-center px-5 text-center">
		<div class="flex size-12 items-center justify-center rounded-full bg-primary/10">
			<Sparkles class="size-6 animate-pulse text-primary" />
		</div>
		<h1 class="mt-4 font-display text-2xl font-semibold tracking-tight">Finishing up…</h1>
		<p class="mt-2 max-w-sm text-sm text-muted-foreground">
			Setting up Pendi AI for you. This only takes a moment.
		</p>
	</main>
{:else if phase === 'celebrating'}
	<main class="flex min-h-[60vh] flex-col items-center justify-center px-5 text-center">
		<div class="flex size-12 items-center justify-center rounded-full bg-primary/10">
			<PartyPopper class="size-6 text-primary" />
		</div>
		<h1 class="mt-4 font-display text-2xl font-semibold tracking-tight">
			You're in. Pendi AI is on.
		</h1>
		<p class="mt-2 max-w-sm text-sm text-muted-foreground">
			Here's to investing in your time. Let's build days actually worth living.
		</p>
	</main>
{:else}
	<main
		class="mx-auto flex min-h-[60vh] w-full max-w-md flex-col items-center justify-center px-5 text-center"
	>
		<div class="flex size-12 items-center justify-center rounded-full bg-destructive/10">
			<TriangleAlert class="size-6 text-destructive" />
		</div>
		<h1 class="mt-4 font-display text-2xl font-semibold tracking-tight">
			Payment didn't go through
		</h1>
		<p class="mt-2 text-sm text-muted-foreground">
			{reason} Your account is unchanged and you can try again. The rest of Pendi works either way.
		</p>

		<div class="mt-5 w-full rounded-xl border bg-muted/30 p-3 text-left">
			<p class="text-xs text-muted-foreground">Reference</p>
			<div class="mt-1 flex items-center justify-between gap-2">
				<code class="truncate font-mono text-sm">{reference}</code>
				<Button variant="ghost" size="sm" class="h-7 shrink-0 gap-1.5" onclick={copyReference}>
					{#if copied}<Check class="size-3.5" /> Copied{:else}<Copy class="size-3.5" /> Copy{/if}
				</Button>
			</div>
			<p class="mt-1.5 text-xs text-muted-foreground">
				Share this if you reach out — it maps to exactly what happened in our logs.
			</p>
		</div>

		{#if rawParams}
			<Collapsible.Root class="mt-3 w-full text-left">
				<Collapsible.Trigger
					class="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
				>
					Technical details
				</Collapsible.Trigger>
				<Collapsible.Content>
					<pre
						class="mt-2 max-h-40 overflow-auto rounded-lg border bg-muted/30 p-3 text-xs">{rawParams}</pre>
				</Collapsible.Content>
			</Collapsible.Root>
		{/if}

		<div class="mt-6 flex w-full flex-col gap-2">
			<Button class="w-full" onclick={tryAgain} disabled={retrying}>
				{retrying ? 'Opening checkout…' : 'Try again'}
			</Button>
			<Button
				variant="ghost"
				class="w-full"
				onclick={() =>
					goto(readCheckoutOrigin() === 'onboarding' ? resolve('/onboarding') : resolve('/'))}
			>
				Continue on Free
			</Button>
		</div>
	</main>
{/if}
