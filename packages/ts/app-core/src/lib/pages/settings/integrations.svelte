<script lang="ts">
	// Settings › Integrations — the two things a person needs over a bot that can
	// act in their name: seeing every door that is open, and closing one.
	//
	// It is also where a link is APPROVED. A bot hands out a URL; opening it lands
	// here with `?approve=<code>`, and the page reads the code (naming what is
	// asking) before it draws a button. Nothing is approved by arriving — the
	// click is the consent, which is the whole reason the flow comes through a
	// browser the person is signed into instead of through the bot. The decisions
	// live in `integrations-view.ts`; this file is their markup.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import type { IntegrationLink } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Label } from '@pendi/ui/label';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { MessagesSquare, Link2, ShieldCheck } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { onLive } from '$lib/live.js';
	import { runtime } from '$lib/runtime.js';
	import {
		CHAT_NUDGE_CONSENT,
		linkSubtitle,
		linkTitle,
		peekApproval,
		platformName,
		submitApproval,
		type ApprovalView
	} from '$lib/integrations-view.js';

	// A bot exists so something OUTSIDE your device can act for you, which a
	// standalone profile has nothing to be (docs/BOT.md). The hub hides this row
	// there; this guard is what makes the page honest if it's reached directly.
	const serverBacked = runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted';

	let links = $state<IntegrationLink[] | undefined>(undefined);
	// Whether the last read FAILED, kept apart from `links` on purpose. "I asked
	// and the answer was none" and "I could not ask" are different facts, and on
	// the one page whose job is auditing what can act as you, collapsing them into
	// an empty state is a false all-clear.
	let listFailed = $state(false);
	let approval = $state<ApprovalView>({ kind: 'none' });
	// The code the person said "not me" to. Cleared from the URL, but the URL
	// updates a navigation later — so without remembering it here the peek effect
	// re-reads the same code and puts the consent card straight back.
	let declinedCode = $state<string | null>(null);
	let confirming = $state<IntegrationLink | null>(null);
	// The second consent on the card, and it starts as a NO every time. Nothing
	// about approving a link implies an answer to it, so there is no state worth
	// carrying over from a previous card — and a box that remembered a tick would
	// re-grant the channel to a different account on somebody's behalf.
	let chatNudges = $state(false);
	let busy = $state(false);
	// The instant the "ago" labels are measured against, re-stamped whenever the
	// list is re-read. It does not tick: a settings page nobody is looking at has
	// no reason to re-render every minute, and any change worth seeing arrives as
	// an `integrations.changed` refresh anyway.
	let now = $state(Date.now());

	const code = $derived(page.url.searchParams.get('approve'));
	/** A decision is on the table — the moment the security note is worth most. */
	const deciding = $derived(approval.kind === 'asking' || approval.kind === 'approving');
	const hasLinks = $derived((links?.length ?? 0) > 0);

	async function refresh() {
		if (!serverBacked) return;
		try {
			links = await api.listIntegrations();
			listFailed = false;
			now = Date.now();
		} catch {
			// Leave `links` as it was: a stale list is still a truer answer than an
			// empty one, and the note below says the reading is out of date.
			listFailed = true;
		}
	}

	onMount(() => {
		void refresh();
		// Payload-less nudge: a link approved on another device, or a session minted
		// by the bot just now, both mean this list is out of date.
		return onLive('integrations.changed', () => void refresh());
	});

	// The peek runs once per code, before any button exists.
	$effect(() => {
		const c = code;
		if (!c || !serverBacked) return;
		if (c === declinedCode) return;
		if (approval.kind !== 'none') return;
		approval = { kind: 'loading' };
		// A fresh card is a fresh question. Cleared here rather than only on
		// dismiss, so a second code arriving in the same session cannot inherit a
		// tick that was given for a different account.
		chatNudges = false;
		void peekApproval(api, c).then((v) => (approval = v));
	});

	async function approve() {
		if (!code || approval.kind !== 'asking') return;
		const asking = { platform: approval.platform, label: approval.label };
		approval = { kind: 'approving', ...asking };
		approval = await submitApproval(api, code, asking, { chatNudges });
		if (approval.kind === 'approved') {
			clearCode();
			await refresh();
		}
	}

	/** "Not me" — drop the code from the URL without spending it. Declining is a
	 *  non-event by design: nothing is told, nothing is recorded, and the code
	 *  simply lapses on its own ten-minute timer. */
	function dismiss() {
		// Remembered BEFORE the state is cleared: `clearCode` navigates, and until
		// that lands `code` still reads the declined one.
		declinedCode = code;
		approval = { kind: 'none' };
		clearCode();
	}

	function clearCode() {
		const u = new URL(page.url);
		u.searchParams.delete('approve');
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- same-page query-string nav, no route to resolve()
		void goto(`${u.pathname}${u.search}`, { keepFocus: true, noScroll: true, replaceState: true });
	}

	async function revoke() {
		const link = confirming;
		if (!link) return;
		busy = true;
		try {
			await api.deleteIntegrationLink(link.id);
			links = (links ?? []).filter((l) => l.id !== link.id);
			toast.success(`${linkTitle(link)} disconnected.`);
			confirming = null;
		} catch {
			toast.error("Couldn't disconnect that just now. Try again in a moment.");
		} finally {
			busy = false;
		}
	}
</script>

<!-- What approving really grants and what disconnecting really takes back.
     Rendered next to whichever surface is asking something of the reader: the
     consent card while a decision is open, the list once there is one. Never
     under an empty state or a skeleton, where it would explain nothing. -->
{#snippet explainer()}
	<p class="rounded-lg bg-muted/50 px-3 py-2.5 text-sm leading-relaxed text-muted-foreground">
		A connected app acts as you, and only after you approved it from this page. Disconnecting stops
		it getting back in straight away; a session it already holds runs out on its own within about
		fifteen minutes.
	</p>
{/snippet}

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Integrations</h1>
	<p class="text-sm text-muted-foreground">
		Pendi in the chat apps you already use. Link one and you can log a tracker, start a timer or ask
		what's left today without opening the app.
	</p>
</header>

{#if !serverBacked}
	<section class="rounded-xl border border-dashed p-6 text-center">
		<p class="font-medium">Chat apps need an account on a server.</p>
		<p class="mt-1 text-sm text-muted-foreground">
			This profile keeps everything on your device, so there's nothing for a bot elsewhere to act
			on.
		</p>
	</section>
{:else}
	<div class="space-y-6">
		{#if approval.kind === 'loading'}
			<section class="space-y-2 rounded-xl border p-4">
				<div class="h-5 w-2/3 animate-pulse rounded bg-muted"></div>
				<div class="h-4 w-1/2 animate-pulse rounded bg-muted"></div>
			</section>
		{:else if approval.kind === 'asking' || approval.kind === 'approving'}
			<!-- The consent card. It names what is asking BEFORE it offers a button,
			     because a person cannot agree to something they cannot see. -->
			<section class="space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
				<div class="flex items-start gap-3">
					<Link2 class="mt-0.5 size-5 shrink-0 text-primary" />
					<div class="space-y-1">
						<p class="font-medium">
							{approval.label
								? `${approval.label} on ${platformName(approval.platform)}`
								: platformName(approval.platform)} wants to connect to your Pendi account
						</p>
						<p class="text-sm text-muted-foreground">
							Approving lets it act as you on {platformName(approval.platform)} — seeing your day and
							when you're free, logging trackers, starting timers, adding to-dos. You can disconnect it
							here whenever you like.
						</p>
					</div>
				</div>

				<!-- The second consent, and it gets a second control.
				     "This may act as me" and "and it may speak first" are different
				     grants: the first is what the person came here for, the second is
				     Pendi starting a conversation nobody asked for. Folding it into the
				     Approve button as fine print would collect a permission by making
				     it the price of the one on screen — so it is its own block, with
				     its own verb, above the buttons rather than beneath them.

				     Unticked every time, and it only ever GRANTS. `chatNudges` is one
				     account-wide switch while this page is about one link, so the API
				     writes `true` and never `false`: leaving this alone cannot revoke a
				     yes given earlier from somewhere else. That is exactly why the copy
				     sends the reader to Settings for the off switch instead of letting
				     this box look like one. -->
				<div
					class="flex items-start gap-2.5 rounded-lg border border-primary/25 bg-background/60 p-3"
				>
					<Checkbox
						bind:checked={chatNudges}
						id="approve-chat-nudges"
						disabled={approval.kind === 'approving'}
						class="mt-0.5"
					/>
					<div class="min-w-0 space-y-1">
						<Label for="approve-chat-nudges" class="font-medium">
							{CHAT_NUDGE_CONSENT.label(approval.platform)}
						</Label>
						<p class="text-sm leading-relaxed text-muted-foreground">
							{CHAT_NUDGE_CONSENT.body}
						</p>
					</div>
				</div>

				<div class="flex flex-wrap justify-end gap-2">
					<Button variant="ghost" disabled={approval.kind === 'approving'} onclick={dismiss}>
						Not me
					</Button>
					<Button disabled={approval.kind === 'approving'} onclick={approve}>
						{approval.kind === 'approving' ? 'Connecting…' : 'Approve'}
					</Button>
				</div>
			</section>
			{@render explainer()}
		{:else if approval.kind === 'approved'}
			<section class="flex items-start gap-3 rounded-xl border p-4">
				<ShieldCheck class="mt-0.5 size-5 shrink-0 text-primary" />
				<div class="space-y-0.5">
					<p class="font-medium">Connected.</p>
					<p class="text-sm text-muted-foreground">
						Head back to {platformName(approval.platform)} and carry on — it can act for you now.
					</p>
				</div>
			</section>
		{:else if approval.kind === 'expired'}
			<section class="flex items-start gap-3 rounded-xl border border-dashed p-4">
				<Link2 class="mt-0.5 size-5 shrink-0 text-muted-foreground" />
				<div class="space-y-0.5">
					<p class="font-medium">That link request has expired.</p>
					<p class="text-sm text-muted-foreground">
						Ask the bot for a fresh one — link requests only last a few minutes, and each one works
						once.
					</p>
				</div>
			</section>
		{:else if approval.kind === 'failed'}
			<section class="flex items-start gap-3 rounded-xl border border-dashed p-4">
				<Link2 class="mt-0.5 size-5 shrink-0 text-muted-foreground" />
				<div class="space-y-0.5">
					<p class="font-medium">That didn't go through.</p>
					<p class="text-sm text-muted-foreground">
						Ask the bot for a fresh link and give it another go.
					</p>
				</div>
			</section>
		{/if}

		<section class="space-y-3">
			<h2 class="text-sm font-medium text-muted-foreground">Connected accounts</h2>
			{#if listFailed && !hasLinks}
				<!-- NOT the empty state. "Nothing is connected" is a claim this page is
				     in no position to make when it couldn't read the list at all. -->
				<div class="space-y-3 rounded-xl border border-dashed p-6 text-center">
					<div class="space-y-1">
						<p class="font-medium">Couldn't check right now.</p>
						<p class="text-sm text-muted-foreground">
							This isn't a list of what's connected — it's what we couldn't reach. Have another go
							in a moment.
						</p>
					</div>
					<Button variant="outline" class="h-9" onclick={() => void refresh()}>Try again</Button>
				</div>
			{:else if links === undefined}
				<div class="space-y-2">
					<div class="h-16 animate-pulse rounded-xl bg-muted"></div>
				</div>
			{:else if links.length === 0}
				<div class="rounded-xl border border-dashed p-6 text-center">
					<p class="font-medium">Nothing connected yet.</p>
					<p class="mt-1 text-sm text-muted-foreground">
						Link Pendi from your chat apps and it shows up here.
					</p>
				</div>
			{:else}
				<ul class="divide-y overflow-hidden rounded-xl border">
					{#each links as link (link.id)}
						<li class="flex items-center gap-3.5 p-3.5">
							<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
								<MessagesSquare class="size-[18px]" />
							</span>
							<div class="min-w-0 flex-1">
								<p class="truncate font-medium">{linkTitle(link)}</p>
								<p class="truncate text-sm text-muted-foreground">{linkSubtitle(link, now)}</p>
							</div>
							<Button variant="ghost" class="h-9 shrink-0" onclick={() => (confirming = link)}>
								Disconnect
							</Button>
						</li>
					{/each}
				</ul>
			{/if}
			<!-- Beside the list only when there IS one. Explaining how to disconnect
			     a thing under "Nothing connected yet" is chrome for an empty room,
			     and the approval card carries its own copy of this above. -->
			{#if !deciding && hasLinks}
				{@render explainer()}
			{/if}
		</section>

		{#if listFailed && hasLinks}
			<p class="text-sm text-muted-foreground">
				Couldn't refresh this list just now, so it may be out of date.
			</p>
		{/if}
	</div>
{/if}

<!-- Two-step, because it takes something away. Same shape as the other
     destructive confirms: Cancel is the plain default, the weight is on the
     action, and nothing here is an input surface. -->
<ResponsiveModal
	bind:open={() => confirming !== null, (v) => !v && (confirming = null)}
	headed
	title={confirming ? `Disconnect ${linkTitle(confirming)}?` : 'Disconnect?'}
	description="It can't get back in after this, and anything it's already holding runs out within about fifteen minutes. You can link it again from the chat app any time."
	class="sm:max-w-md"
>
	<div class="flex justify-end gap-2 px-2 pt-3">
		<Button type="button" variant="outline" disabled={busy} onclick={() => (confirming = null)}>
			Cancel
		</Button>
		<Button type="button" variant="destructive" disabled={busy} onclick={revoke}>
			{busy ? 'Disconnecting…' : 'Disconnect'}
		</Button>
	</div>
</ResponsiveModal>
