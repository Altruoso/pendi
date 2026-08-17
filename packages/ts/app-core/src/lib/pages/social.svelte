<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import {
		type Circle,
		type FriendEdge,
		type IncomingInvite,
		type Meetup,
		type TrackerComparison
	} from '@pendi/types';
	import Loader from '@pendi/ui/loader';
	import * as Popover from '@pendi/ui/popover';
	import { Button } from '@pendi/ui/button';
	import ListRow from '@pendi/ui/list-row';
	import EmptyState from '@pendi/ui/empty-state';
	import {
		Plus,
		UserPlus,
		Users,
		Check,
		X,
		CalendarHeart,
		Clock,
		Share,
		BarChart3
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import { conversations } from '$lib/conversations.svelte.js';
	import { isGone } from '$lib/api-errors.js';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { invitedAs, NOT_HERE_ANYMORE, pendingFor, withWhomLabel } from '$lib/comparison-view.js';
	import { errorMessage } from '$lib/error-message.js';
	import { onLive } from '$lib/live.js';
	import { localDateStr } from '$lib/local-date.js';
	import ConversationRow from '$lib/components/chat/conversation-row.svelte';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import StoryRings from '$lib/components/stories/story-rings.svelte';
	import { forgetMissingAvatars } from '$lib/avatar.js';
	import CreateCircleForm from '$lib/components/circles/create-circle-form.svelte';
	import EmailChipsInput from '$lib/components/circles/email-chips-input.svelte';
	import PlanHangoutFlow from '$lib/components/circles/plan-hangout-flow.svelte';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import BindTrackerModal from '$lib/components/comparisons/bind-tracker-modal.svelte';

	let view = $state<'auth' | 'guest' | 'ready'>('auth');

	// Requests inbox sources (kept here; summaries live in the store).
	let invites = $state<IncomingInvite[]>([]);
	let friends = $state<FriendEdge[]>([]);
	let meetups = $state<Meetup[]>([]);

	// Compose.
	let composeOpen = $state(false);
	let showCreate = $state(false);
	let showInvite = $state(false);
	let showPlan = $state(false);
	let friendEmails = $state<string[]>([]);
	let inviting = $state(false);
	// Whether the browser exposes the Web Share API (phones in a normal browser). Set
	// in onMount so SSR + first client render agree (false), then it updates — no
	// hydration mismatch on the share button below.
	let webShareAvailable = $state(false);

	// "Mobile" by viewport (mirrors ResponsiveModal's own breakpoint). Drives whether the
	// web-share fallback is offered, so a desktop browser that happens to support
	// navigator.share still stays email-only.
	const isMobileViewport = new MediaQuery('(max-width: 639px)');
	// Offer the "not on Pendi yet" share affordance when EITHER the native sharekit
	// bridge exists (native app) OR we're on a phone-sized browser with Web Share.
	const canInviteByShare = $derived(
		!!runtime.share() || (isMobileViewport.current && webShareAvailable)
	);

	const serverBacked = () => runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted';

	// Defensive filter: older self-hosted servers may still emit the pinned AI
	// summary — drop it so the Social tab stays people-only (the AI lives in the
	// Life tab now).
	const threads = $derived(conversations.summaries.filter((s) => s.kind !== 'ai'));

	const pendingIn = $derived(friends.filter((f) => f.status === 'pending-in'));
	const pendingMeetups = $derived(
		meetups.filter((m) => m.status === 'pending' && m.direction === 'in')
	);
	// Comparison offers live in the same inbox as every other "someone is asking
	// you something": the store owns their loading and their live refresh, so
	// there is nothing to add to loadRequests().
	const pendingComparisons = $derived(
		serverBacked() && auth.user ? pendingFor(comparisons.list() ?? [], auth.user.id) : []
	);
	const hasRequests = $derived(
		invites.length + pendingIn.length + pendingMeetups.length + pendingComparisons.length > 0
	);

	const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
	const dayLabel = (date: string) => {
		if (date === localDateStr()) return 'Today';
		return new Date(`${date}T00:00:00`).toLocaleDateString('en', {
			weekday: 'short',
			month: 'short',
			day: 'numeric'
		});
	};

	async function loadRequests() {
		if (!serverBacked()) return;
		try {
			[invites, friends, meetups] = await Promise.all([
				api.getInvites(),
				api.getFriends(),
				api.getMeetups()
			]);
		} catch {
			/* transient — the next event or action retries */
		}
	}

	let liveUnsubs: (() => void)[] = [];
	let reqTimer: ReturnType<typeof setTimeout> | null = null;
	function scheduleRequests() {
		if (reqTimer) clearTimeout(reqTimer);
		reqTimer = setTimeout(() => {
			reqTimer = null;
			void loadRequests();
		}, 150);
	}

	onMount(async () => {
		webShareAvailable = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
		await auth.restore();
		// On-device has no account; friend/circle rows are serverBacked()-gated
		// below, so it just sees the on-device note. Only a signed-out remote
		// session falls to the guest "Log in" state.
		if (!isLoggedInOrLocal()) {
			view = 'guest';
			return;
		}
		view = 'ready';
		if (serverBacked()) {
			conversations.start();
			comparisons.start();
			void conversations.refreshSummaries();
			void loadRequests();
			liveUnsubs = [
				onLive('invites.changed', scheduleRequests),
				// A newly-accepted friend may have been a 403 (cached blank) while
				// pending — forget those misses so their photo re-fetches now.
				onLive('friends.changed', () => {
					forgetMissingAvatars();
					scheduleRequests();
				}),
				onLive('meetups.changed', scheduleRequests)
			];
		}
	});

	onDestroy(() => {
		for (const u of liveUnsubs) u();
		if (reqTimer) clearTimeout(reqTimer);
	});

	// ── Requests inbox actions (lifted from the old Circle tab) ─────────────────

	async function respondInvite(inv: IncomingInvite, accept: boolean) {
		try {
			await api.respondInvite(inv.id, accept);
			toast.success(accept ? "You're connected 🧡" : 'Declined gently.');
			await loadRequests();
			void conversations.refreshSummaries();
		} catch {
			toast.error("Couldn't respond just now.");
		}
	}

	async function acceptFriend(f: FriendEdge) {
		try {
			await api.acceptFriend(f.user.id);
			toast.success(`You and ${firstName(f.user.name)} are connected.`);
			await loadRequests();
			void conversations.refreshSummaries();
		} catch {
			toast.error("Couldn't accept just now.");
		}
	}

	async function declineFriend(f: FriendEdge) {
		try {
			await api.removeFriend(f.user.id);
			await loadRequests();
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	async function respondMeetup(m: Meetup, accept: boolean) {
		try {
			await api.respondMeetup(m.id, accept);
			toast.success(
				accept ? "Locked in — it's on both your calendars now. 🧡" : 'Declined gently.'
			);
			await loadRequests();
		} catch {
			toast.error("Couldn't respond just now.");
		}
	}

	// How a comparison offer is answered depends on what it OFFERED, and the row
	// has to know that before it renders a control. Invited to take part, the
	// choice of which of your trackers goes in IS the consent, so accepting opens
	// the picker rather than being a bare yes. Invited to WATCH, there is nothing
	// of yours to name and saying yes to receiving somebody's days is the whole of
	// it — so the button itself is the answer. Declining needs nothing either way,
	// and asks nothing.
	let acceptTarget = $state<TrackerComparison | null>(null);
	let acceptOpen = $state(false);
	let acceptBusy = $state(false);
	/** Ids being answered right now, so one row's button can settle without
	 *  disabling every other offer in the inbox. */
	let watchBusy = $state<string[]>([]);

	async function acceptComparison(trackerId: string) {
		if (!acceptTarget) return;
		acceptBusy = true;
		try {
			await comparisons.accept(acceptTarget.id, { trackerId });
			toast.success("You're in 🧡");
			acceptOpen = false;
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't respond just now."));
		} finally {
			acceptBusy = false;
		}
	}

	async function watchComparison(c: TrackerComparison) {
		watchBusy = [...watchBusy, c.id];
		try {
			// No tracker: `AcceptComparisonRequest` says an absent one means joining
			// as a watcher, which is exactly what this offer was.
			await comparisons.accept(c.id, {});
			toast.success("You're watching along 🧡");
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't respond just now."));
		} finally {
			watchBusy = watchBusy.filter((x) => x !== c.id);
		}
	}

	async function declineComparison(c: TrackerComparison) {
		try {
			await comparisons.decline(c.id);
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't respond just now."));
		}
	}

	// ── Compose ─────────────────────────────────────────────────────────────────

	async function onCircleCreated(c: Circle) {
		showCreate = false;
		await conversations.refreshSummaries();
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		void goto(`/social/c/${c.id}`);
	}

	async function onHangoutPlanned(circleId: string) {
		showPlan = false;
		await conversations.refreshSummaries();
		toast.success('Hangout planned — it lands on calendars as people RSVP.');
		// Land in the circle it belongs to (freshly created or chosen).
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		void goto(`/social/c/${circleId}`);
	}

	// The "not on Pendi yet" path inside the invite sheet: hand a warm invite link to a
	// share sheet so the user picks a contact/app. Two providers, in order: the native
	// sharekit bridge (native app), then the browser's Web Share API (phone browsers).
	// Desktop surfaces neither (PC users email instead), so the button stays hidden there.
	// No contacts permission — the OS surfaces contacts itself.
	async function inviteToPendi() {
		const who = auth.user?.name?.trim();
		const msg = who
			? `${who} invited you to Pendi, the AI day-planning companion that builds a day worth living. Join me: https://pendi.io`
			: `Join me on Pendi, the AI day-planning companion that builds a day worth living: https://pendi.io`;
		const bridge = runtime.share();
		try {
			if (bridge) {
				await bridge.shareText(msg);
			} else if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
				await navigator.share({ text: msg });
			}
		} catch (e) {
			// Dismissing the OS share sheet rejects with AbortError — a normal cancel,
			// not a failure, so stay quiet; surface anything else.
			if (e instanceof DOMException && e.name === 'AbortError') return;
			toast.error("Couldn't open the share sheet.");
		}
	}

	async function inviteFriends() {
		if (!friendEmails.length) return;
		inviting = true;
		try {
			const { results } = await api.inviteFriends(friendEmails);
			const n = (s: string) => results.filter((r) => r.status === s).length;
			const parts: string[] = [];
			// People already on Pendi get an in-app friend request; the rest get an email.
			if (n('requested'))
				parts.push(
					`${n('requested')} friend ${n('requested') === 1 ? 'request' : 'requests'} sent`
				);
			if (n('invited')) parts.push(`${n('invited')} invited by email`);
			if (n('already-friend')) parts.push(`${n('already-friend')} already friends`);
			if (n('already-pending')) parts.push(`${n('already-pending')} already pending`);
			if (n('throttled')) parts.push(`${n('throttled')} emailed recently — try later`);
			toast.success(parts.join(' · ') || 'Done');
			friendEmails = [];
			showInvite = false;
			await loadRequests();
		} catch {
			toast.error("Couldn't send those invites.");
		} finally {
			inviting = false;
		}
	}
</script>

<main class="mx-auto max-w-2xl px-4 pt-8 pb-28">
	{#if view === 'auth'}
		<div class="flex min-h-[60vh] items-center justify-center">
			<Loader />
		</div>
	{:else if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<Users class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Social</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				Your friends and circles — chat, find time together, and share your day.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else}
		<header class="mb-4 flex items-center justify-between px-1">
			<h1 class="font-display text-2xl font-semibold tracking-tight">Social</h1>
			{#if serverBacked()}
				<Popover.Root bind:open={composeOpen}>
					<Popover.Trigger
						aria-label="New chat"
						class="flex size-9 items-center justify-center rounded-full border bg-card transition-colors hover:bg-muted"
					>
						<Plus class="size-5" />
					</Popover.Trigger>
					<Popover.Content align="end" class="w-52 p-1.5">
						<button
							type="button"
							onclick={() => {
								composeOpen = false;
								showPlan = true;
							}}
							class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
						>
							<CalendarHeart class="size-4 text-muted-foreground" /> Plan a hangout
						</button>
						<button
							type="button"
							onclick={() => {
								composeOpen = false;
								showInvite = true;
							}}
							class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
						>
							<UserPlus class="size-4 text-muted-foreground" /> Invite a friend
						</button>
						<button
							type="button"
							onclick={() => {
								composeOpen = false;
								showCreate = true;
							}}
							class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
						>
							<Users class="size-4 text-muted-foreground" /> New circle
						</button>
					</Popover.Content>
				</Popover.Root>
			{/if}
		</header>

		<!-- Story rings (hosted only) -->
		{#if serverBacked()}
			<StoryRings />
		{/if}

		{#if !serverBacked()}
			<p class="mt-6 rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">
				Friends &amp; circles live on a Pendi server — on-device, Pendi is with you in the Life tab.
			</p>
		{:else}
			<!-- Requests inbox -->
			{#if hasRequests}
				<section class="mt-5 space-y-2">
					<h2 class="px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
						Requests
					</h2>
					{#each invites as inv (inv.id)}
						<div class="flex items-center gap-3 rounded-xl border p-3">
							<AvatarChip user={inv.from} class="size-9" />
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">
									{inv.kind === 'circle' && inv.circle
										? `${firstName(inv.from.name)} invited you to ${inv.circle.emoji ?? ''} ${inv.circle.name}`
										: `${firstName(inv.from.name)} wants to connect`}
								</p>
								<p class="truncate text-xs text-muted-foreground">{inv.from.email}</p>
							</div>
							<Button size="sm" class="gap-1" onclick={() => respondInvite(inv, true)}>
								<Check class="size-3.5" /> Accept
							</Button>
							<Button
								size="sm"
								variant="ghost"
								aria-label="Decline"
								onclick={() => respondInvite(inv, false)}
							>
								<X class="size-3.5" />
							</Button>
						</div>
					{/each}

					{#each pendingIn as f (f.user.id)}
						<div class="flex items-center gap-3 rounded-xl border p-3">
							<AvatarChip user={f.user} class="size-9" />
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">{f.user.name}</p>
								<p class="truncate text-xs text-muted-foreground">wants to connect</p>
							</div>
							<Button size="sm" class="gap-1" onclick={() => acceptFriend(f)}>
								<Check class="size-3.5" /> Accept
							</Button>
							<Button
								size="sm"
								variant="ghost"
								aria-label="Decline"
								onclick={() => declineFriend(f)}
							>
								<X class="size-3.5" />
							</Button>
						</div>
					{/each}

					{#each pendingMeetups as m (m.id)}
						<div class="flex items-center gap-3 rounded-xl border p-3">
							<CalendarHeart class="size-5 shrink-0 text-primary" />
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">{m.title}</p>
								<p class="text-xs text-muted-foreground">
									{firstName(m.with.name)} proposed · {dayLabel(m.date)} · {m.startLocal} ·
									{m.durationMin} min
								</p>
							</div>
							<Button size="sm" class="gap-1" onclick={() => respondMeetup(m, true)}>
								<Check class="size-3.5" /> Accept
							</Button>
							<Button
								size="sm"
								variant="ghost"
								aria-label="Decline"
								onclick={() => respondMeetup(m, false)}
							>
								<X class="size-3.5" />
							</Button>
						</div>
					{/each}

					{#each pendingComparisons as c (c.id)}
						<!-- Named from the ACCEPTED members, never from `owner`: `owner` is
						     the historical creator and is never reassigned, so "X invited
						     you" off that field can credit someone who has already left.
						     Who you'd be tracking with is what this row actually needs to
						     say — it answers "who will see my numbers", which is the
						     question being consented to — and membership is where that
						     truthfully lives. The leading glyph is an icon rather than a
						     face for the same reason (and matches the meetup row above,
						     which is also not about one person). -->
						{@const withWhom = withWhomLabel(c, auth.user?.id ?? '')}
						{@const asWatcher = invitedAs(c, auth.user?.id ?? '') === 'watcher'}
						<div class="flex items-center gap-3 rounded-xl border p-3">
							<BarChart3 class="size-5 shrink-0 text-primary" />
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">
									{c.emoji ? `${c.emoji} ` : ''}{c.name}
								</p>
								<p class="truncate text-xs text-muted-foreground">
									{#if asWatcher}
										<!-- Verb-free around the label on purpose. `withWhomLabel`
										     returns a LIST for a circle ("Ada and Sam", "Ada, Sam and
										     2 others"), so any sentence that conjugates against it
										     reads "Ada and Sam is doing" the moment a circle
										     comparison has two accepted members. "how it's going for"
										     agrees with one name and with five. -->
										{withWhom
											? `Follow along with how it's going for ${withWhom}`
											: 'An invitation to follow along'}
									{:else}
										{withWhom
											? `Track this together with ${withWhom}`
											: 'An invitation to track this together'}
									{/if}
								</p>
							</div>
							{#if asWatcher}
								<Button
									size="sm"
									class="gap-1 whitespace-nowrap"
									disabled={watchBusy.includes(c.id)}
									onclick={() => void watchComparison(c)}
								>
									<Check class="size-3.5" /> Start watching
								</Button>
							{:else}
								<Button
									size="sm"
									class="gap-1 whitespace-nowrap"
									onclick={() => {
										acceptTarget = c;
										acceptOpen = true;
									}}
								>
									<Check class="size-3.5" /> Pick a tracker
								</Button>
							{/if}
							<Button
								size="sm"
								variant="ghost"
								aria-label="Decline"
								onclick={() => declineComparison(c)}
							>
								<X class="size-3.5" />
							</Button>
						</div>
					{/each}
				</section>
			{/if}

			<!-- Conversations -->
			<section class="mt-5 space-y-0.5">
				{#if threads.length}
					{#each threads as s (s.conversationId)}
						<ConversationRow summary={s} />
					{/each}
				{:else if !conversations.attempted}
					<!-- First load still pending — skeleton rows (shaped like ConversationRow)
					     so the list settles in place instead of flashing blank. Once the
					     fetch settles (even on failure) `attempted` flips and this stops. -->
					{#each [0, 1, 2, 3, 4] as i (i)}
						<div class="flex items-center gap-3 rounded-xl p-2.5" aria-hidden="true">
							<div class="size-11 shrink-0 animate-pulse rounded-full bg-muted"></div>
							<div class="min-w-0 flex-1 space-y-2">
								<div
									class="h-3.5 animate-pulse rounded bg-muted"
									style="width: {['40%', '55%', '35%', '50%', '45%'][i]}"
								></div>
								<div
									class="h-3 animate-pulse rounded bg-muted/60"
									style="width: {['70%', '60%', '80%', '55%', '65%'][i]}"
								></div>
							</div>
						</div>
					{/each}
				{:else if conversations.loaded}
					<EmptyState
						title="No conversations yet"
						description="Invite a friend or start a circle, then find time you're all actually free."
					>
						<Button class="gap-1.5" size="sm" onclick={() => (showInvite = true)}>
							<UserPlus class="size-4" /> Invite a friend
						</Button>
					</EmptyState>
				{/if}
			</section>

			<!-- My availability -->
			<ListRow
				href={resolve('/social/availability')}
				title="My availability"
				subtitle="When I'm open, and who can see my free time."
				wrap
				class="mt-5"
			>
				{#snippet leading()}
					<Clock class="size-5 text-primary" />
				{/snippet}
			</ListRow>
		{/if}
	{/if}
</main>

<!-- Plan a hangout (pick a circle, or some people → an existing/new circle).
     Both of these wrap a form, so both take the platform-aware shell (AI.md). -->
<ResponsiveModal
	open={showPlan}
	onOpenChange={(v) => (showPlan = v)}
	title="Plan a hangout"
	description="Pick a circle or some people — it lands on everyone's calendar when they're in."
	class="sm:max-w-md"
>
	{#if showPlan}
		<PlanHangoutFlow onPlanned={onHangoutPlanned} />
	{/if}
</ResponsiveModal>

<!-- New circle -->
<ResponsiveModal
	open={showCreate}
	onOpenChange={(v) => (showCreate = v)}
	title="New circle"
	description="A shared group — everyone in it can see each other and plan together."
	class="sm:max-w-md"
>
	{#if showCreate}
		<CreateCircleForm onCreated={onCircleCreated} />
	{/if}
</ResponsiveModal>

<!-- Answering a comparison offer: the picker IS the acceptance, so there is no
     separate yes to press — which makes it a consent surface, and the picker
     says what saying yes shares (its daily numbers, its unit and its goal, never
     its name) under the list itself, on every door into contributing. -->
{#if acceptTarget}
	<BindTrackerModal
		bind:open={acceptOpen}
		title={`Join “${acceptTarget.name}”`}
		description="You can change it later, or step out any time."
		confirmLabel="I'm in"
		busy={acceptBusy}
		onPick={acceptComparison}
	/>
{/if}

<!-- Invite a friend — one surface that merges the email invite (desktop + anyone you
     have an address for) with the native share sheet for people not on Pendi yet.
     A ResponsiveModal: a centered dialog on desktop, a bottom sheet on phone/native. -->
<ResponsiveModal
	bind:open={showInvite}
	title="Add friends"
	description="We'll send a friend request to anyone already on Pendi, and email an invite to anyone who isn't yet."
	headed
	class="sm:max-w-md"
>
	<div class="space-y-3">
		<EmailChipsInput bind:value={friendEmails} />
		<div class="flex justify-end">
			<Button disabled={inviting || !friendEmails.length} onclick={inviteFriends}>
				{inviting ? 'Sending…' : 'Send'}
			</Button>
		</div>

		{#if canInviteByShare}
			<!-- When you already know they're not on Pendi, skip the email field and hand a
			     warm invite to the OS share sheet (Messages, WhatsApp, etc.) — via the
			     native sharekit bridge in the app, or the Web Share API on phone browsers.
			     Hidden on desktop, where non-users are emailed instead. -->
			<div class="border-t pt-3">
				<ListRow
					onclick={inviteToPendi}
					title="Not on Pendi yet?"
					subtitle="Send them an invite through your apps."
					wrap
					class="rounded-lg bg-card hover:bg-muted"
				>
					{#snippet leading()}
						<span
							class="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary"
						>
							<Share class="size-4" />
						</span>
					{/snippet}
				</ListRow>
			</div>
		{/if}
	</div>
</ResponsiveModal>
