<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type {
		FriendEdge,
		Meetup,
		MutualFreeWindow,
		Circle as CircleType,
		IncomingInvite,
		AvailabilityWindow
	} from '@pendi/types';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Sheet from '@pendi/ui/sheet';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import {
		Users,
		UserPlus,
		Check,
		X,
		CalendarHeart,
		Clock,
		ChevronDown,
		ChevronUp,
		Plus,
		Eye
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { connectLive, disconnectLive, onLive } from '$lib/live.js';
	import { auth } from '$lib/auth.svelte.js';
	import { localDateStr } from '$lib/local-date.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import CircleCard from '$lib/components/circles/circle-card.svelte';
	import CreateCircleForm from '$lib/components/circles/create-circle-form.svelte';
	import EmailChipsInput from '$lib/components/circles/email-chips-input.svelte';
	import AvailabilityWindowsEditor from '$lib/components/circles/availability-windows-editor.svelte';
	import VisibilityManager from '$lib/components/circles/visibility-manager.svelte';
	import CircleDetail from '$lib/components/circles/circle-detail.svelte';

	let view = $state<'auth' | 'guest' | 'ready'>('auth');
	let friends = $state<FriendEdge[]>([]);
	let meetups = $state<Meetup[]>([]);
	let circles = $state<CircleType[]>([]);
	let invites = $state<IncomingInvite[]>([]);
	let openHours = $state<AvailabilityWindow[]>([]);

	let friendEmails = $state<string[]>([]);
	let inviting = $state(false);

	let showCreate = $state(false);
	let hoursOpen = $state(false);
	let visibilityOpen = $state(false);
	let selectedCircle = $state<CircleType | null>(null);

	// Per-friend 1:1 availability ("Free together").
	let expanded = $state<string | null>(null);
	let friendWindows = $state<MutualFreeWindow[]>([]);
	let friendWindowsLoading = $state(false);
	let friendWindowsError = $state<string | null>(null);

	// 1:1 meetup proposal dialog.
	let planFor = $state<FriendEdge | null>(null);
	let planDate = $state('');
	let planStart = $state('17:00');
	let planDuration = $state(90);
	let planTitle = $state('');
	let planning = $state(false);

	const currentUserId = $derived(auth.user?.id ?? '');
	const accepted = $derived(friends.filter((f) => f.status === 'accepted'));
	const pendingIn = $derived(friends.filter((f) => f.status === 'pending-in'));
	const pendingMeetups = $derived(meetups.filter((m) => m.status === 'pending'));
	const upcomingMeetups = $derived(
		meetups
			.filter((m) => m.status === 'accepted' && m.date >= localDateStr())
			.sort((a, b) => a.date.localeCompare(b.date))
	);

	const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
	const dayLabel = (date: string) => {
		const today = localDateStr();
		if (date === today) return 'Today';
		return new Date(`${date}T00:00:00`).toLocaleDateString('en', {
			weekday: 'short',
			month: 'short',
			day: 'numeric'
		});
	};

	async function load() {
		try {
			[friends, meetups, circles, invites, openHours] = await Promise.all([
				api.getFriends(),
				api.getMeetups(),
				api.getCircles(),
				api.getInvites(),
				api.getAvailabilityWindows()
			]);
		} catch {
			toast.error("Couldn't load your circle.");
		}
	}

	/** Reload the social graph after a mutation; keep the open sheet fresh. */
	async function refresh() {
		try {
			[circles, invites, friends] = await Promise.all([
				api.getCircles(),
				api.getInvites(),
				api.getFriends()
			]);
			if (selectedCircle) {
				selectedCircle = circles.find((c) => c.id === selectedCircle?.id) ?? null;
			}
		} catch {
			/* a transient reload failure is fine — the next action retries */
		}
	}

	// ── Live updates ────────────────────────────────────────────────────────
	// One aggregate SSE stream pushes every change made by people I share state
	// with (circle members joining/leaving, hangouts, invites, friend/meetup
	// updates). Each event just triggers a debounced refetch of the social graph
	// — coarse, but it keeps the page live without per-event state surgery.
	let liveUnsubs: (() => void)[] = [];
	let liveTimer: ReturnType<typeof setTimeout> | null = null;

	async function refreshAll() {
		try {
			[friends, meetups, circles, invites] = await Promise.all([
				api.getFriends(),
				api.getMeetups(),
				api.getCircles(),
				api.getInvites()
			]);
			if (selectedCircle) {
				selectedCircle = circles.find((c) => c.id === selectedCircle?.id) ?? null;
			}
		} catch {
			/* transient — the next event or action retries */
		}
	}

	/** Coalesce a burst of events into a single refetch. */
	function liveRefresh() {
		if (liveTimer) clearTimeout(liveTimer);
		liveTimer = setTimeout(() => {
			liveTimer = null;
			void refreshAll();
		}, 150);
	}

	async function inviteFriends() {
		if (!friendEmails.length) return;
		inviting = true;
		try {
			const { results } = await api.inviteFriends(friendEmails);
			const n = (s: string) => results.filter((r) => r.status === s).length;
			const parts: string[] = [];
			if (n('invited')) parts.push(`${n('invited')} invited`);
			if (n('throttled')) parts.push(`${n('throttled')} emailed recently — try later`);
			toast.success(parts.join(' · ') || 'Invites sent');
			friendEmails = [];
			await refresh();
		} catch {
			toast.error("Couldn't send those invites.");
		} finally {
			inviting = false;
		}
	}

	async function respondInvite(inv: IncomingInvite, accept: boolean) {
		try {
			await api.respondInvite(inv.id, accept);
			toast.success(accept ? "You're connected 🧡" : 'Declined gently.');
			await refresh();
		} catch {
			toast.error("Couldn't respond just now.");
		}
	}

	async function onCircleCreated(c: CircleType) {
		showCreate = false;
		await refresh();
		selectedCircle = circles.find((x) => x.id === c.id) ?? c;
	}

	// ── Friends (1:1) ─────────────────────────────────────────────────────────

	async function acceptFriend(f: FriendEdge) {
		try {
			await api.acceptFriend(f.user.id);
			toast.success(`You and ${firstName(f.user.name)} are connected.`);
			await refresh();
		} catch {
			toast.error("Couldn't accept just now.");
		}
	}

	async function removeFriend(f: FriendEdge) {
		try {
			await api.removeFriend(f.user.id);
			await refresh();
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	async function setSharing(f: FriendEdge, share: boolean) {
		friends = friends.map((x) => (x.user.id === f.user.id ? { ...x, iShare: share } : x));
		try {
			await api.setFriendSharing(f.user.id, share);
		} catch {
			toast.error("Couldn't change sharing.");
			await refresh();
		}
	}

	async function toggleFriendWindows(f: FriendEdge) {
		if (expanded === f.user.id) {
			expanded = null;
			return;
		}
		expanded = f.user.id;
		friendWindows = [];
		friendWindowsError = null;
		friendWindowsLoading = true;
		try {
			friendWindows = await api.getMutualAvailability(f.user.id);
			if (!friendWindows.length) {
				friendWindowsError = 'No overlapping free time this week — next week might be kinder.';
			}
		} catch {
			friendWindowsError = f.theyShare
				? "Couldn't compute shared free time (you both need a profile)."
				: `${firstName(f.user.name)} has sharing paused right now.`;
		} finally {
			friendWindowsLoading = false;
		}
	}

	function openPlan(f: FriendEdge, w?: MutualFreeWindow) {
		planFor = f;
		planDate = w?.date ?? localDateStr();
		planStart = w?.start ?? '17:00';
		planDuration = 90;
		planTitle = `Catch up with ${firstName(f.user.name)}`;
	}

	async function propose() {
		if (!planFor || !planDate || !planTitle.trim()) return;
		planning = true;
		try {
			await api.proposeMeetup({
				friendUserId: planFor.user.id,
				date: planDate,
				start: planStart,
				durationMin: planDuration,
				title: planTitle.trim()
			});
			toast.success(`Invite sent to ${firstName(planFor.user.name)}.`);
			planFor = null;
			meetups = await api.getMeetups();
		} catch {
			toast.error("Couldn't send the invite.");
		} finally {
			planning = false;
		}
	}

	async function respondMeetup(m: Meetup, acceptIt: boolean) {
		try {
			await api.respondMeetup(m.id, acceptIt);
			toast.success(
				acceptIt ? "Locked in — it's on both your calendars now. 🧡" : 'Declined gently.'
			);
			meetups = await api.getMeetups();
		} catch {
			toast.error("Couldn't respond just now.");
		}
	}

	function onHoursSaved(w: AvailabilityWindow[]) {
		openHours = w;
		toast.success('Open hours saved.');
	}

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		view = 'ready';
		await load();
		// Go live: every relevant change streams in and refetches the graph.
		connectLive();
		liveUnsubs = [
			onLive('circle.changed', liveRefresh),
			onLive('circle.removed', liveRefresh),
			onLive('invites.changed', liveRefresh),
			onLive('friends.changed', liveRefresh),
			onLive('meetups.changed', liveRefresh)
		];
	});

	onDestroy(() => {
		for (const unsub of liveUnsubs) unsub();
		if (liveTimer) clearTimeout(liveTimer);
		disconnectLive();
	});
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	{#if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<Users class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your circle</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				Build circles of friends, see when you're all actually free, and make it a plan.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'ready'}
		<header class="mb-6 space-y-1">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Circle</h1>
			<p class="text-sm text-muted-foreground">
				Circles of friends share <strong>free/busy only</strong> — never what you're doing.
			</p>
		</header>

		<!-- Open hours -->
		<Collapsible.Root bind:open={hoursOpen} class="mb-6 rounded-xl border">
			<Collapsible.Trigger class="flex w-full items-center gap-3 p-4 text-left">
				<Clock class="size-5 shrink-0 text-primary" />
				<div class="min-w-0 flex-1">
					<p class="text-sm font-medium">When I'm open to hang out</p>
					<p class="text-xs text-muted-foreground">
						{openHours.length
							? `${openHours.length} window${openHours.length === 1 ? '' : 's'} set`
							: 'Open all waking hours — tap to set windows'}
					</p>
				</div>
				{#if hoursOpen}<ChevronUp class="size-4" />{:else}<ChevronDown class="size-4" />{/if}
			</Collapsible.Trigger>
			<Collapsible.Content class="border-t p-4">
				<AvailabilityWindowsEditor windows={openHours} {circles} onSaved={onHoursSaved} />
			</Collapsible.Content>
		</Collapsible.Root>

		<!-- Who can see my free time -->
		<Collapsible.Root bind:open={visibilityOpen} class="mb-6 rounded-xl border">
			<Collapsible.Trigger class="flex w-full items-center gap-3 p-4 text-left">
				<Eye class="size-5 shrink-0 text-primary" />
				<div class="min-w-0 flex-1">
					<p class="text-sm font-medium">Who can see my free time</p>
					<p class="text-xs text-muted-foreground">
						Everyone, a circle, or specific people — always or until a date.
					</p>
				</div>
				{#if visibilityOpen}<ChevronUp class="size-4" />{:else}<ChevronDown class="size-4" />{/if}
			</Collapsible.Trigger>
			<Collapsible.Content class="border-t p-4">
				<VisibilityManager friends={accepted.map((f) => f.user)} onChanged={refresh} />
			</Collapsible.Content>
		</Collapsible.Root>

		<!-- Circles -->
		<section class="mb-6 space-y-2">
			<div class="flex items-center justify-between">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Circles</h2>
				<Button size="sm" variant="outline" class="gap-1.5" onclick={() => (showCreate = true)}>
					<Plus class="size-4" /> New circle
				</Button>
			</div>
			{#if circles.length}
				<div class="space-y-2">
					{#each circles as c (c.id)}
						<CircleCard circle={c} onclick={() => (selectedCircle = c)} />
					{/each}
				</div>
			{:else}
				<div class="rounded-xl border border-dashed p-6 text-center">
					<p class="text-sm font-medium">No circles yet</p>
					<p class="mt-1 text-xs text-muted-foreground">
						Make a circle — your climbing crew, your family, your study group — and plan hangouts
						together.
					</p>
				</div>
			{/if}
		</section>

		<!-- Invites waiting on me -->
		{#if invites.length}
			<section class="mb-6 space-y-2">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Invites</h2>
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
			</section>
		{/if}

		<!-- Plans waiting on me (1:1 meetups) -->
		{#if pendingMeetups.length}
			<section class="mb-6 space-y-2">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Plans waiting on you
				</h2>
				{#each pendingMeetups as m (m.id)}
					<div class="flex items-center gap-3 rounded-xl border p-3">
						<CalendarHeart class="size-5 shrink-0 text-primary" />
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-medium">{m.title}</p>
							<p class="text-xs text-muted-foreground">
								{m.direction === 'in' ? `${firstName(m.with.name)} proposed` : 'You proposed'} ·
								{dayLabel(m.date)} · {m.startLocal} · {m.durationMin} min
							</p>
						</div>
						{#if m.direction === 'in'}
							<Button size="sm" class="gap-1" onclick={() => respondMeetup(m, true)}>
								<Check class="size-3.5" /> Accept
							</Button>
							<Button size="sm" variant="ghost" onclick={() => respondMeetup(m, false)}>
								<X class="size-3.5" />
							</Button>
						{:else}
							<span class="text-xs text-muted-foreground">waiting…</span>
						{/if}
					</div>
				{/each}
			</section>
		{/if}

		<!-- Friends -->
		<section class="space-y-2">
			<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Friends</h2>

			<!-- Invite by email (many at once) -->
			<div class="space-y-2 rounded-xl border p-3">
				<div class="flex items-center gap-2 text-sm font-medium">
					<UserPlus class="size-4" /> Invite friends
				</div>
				<EmailChipsInput bind:value={friendEmails} />
				<div class="flex items-center justify-between">
					<p class="text-xs text-muted-foreground">
						We'll email anyone — even if they're not on Pendi yet.
					</p>
					<Button size="sm" disabled={inviting || !friendEmails.length} onclick={inviteFriends}>
						Send
					</Button>
				</div>
			</div>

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
					<Button size="sm" variant="ghost" aria-label="Decline" onclick={() => removeFriend(f)}>
						<X class="size-3.5" />
					</Button>
				</div>
			{/each}

			{#if accepted.length}
				{#each accepted as f (f.user.id)}
					<div class="rounded-xl border">
						<div class="flex items-center gap-3 p-3">
							<AvatarChip user={f.user} class="size-9" />
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">{f.user.name}</p>
								<div class="flex items-center gap-1.5">
									<Switch
										id="share-{f.user.id}"
										checked={f.iShare}
										onCheckedChange={(v) => setSharing(f, v)}
									/>
									<Label for="share-{f.user.id}" class="text-xs text-muted-foreground">
										Share my free time
									</Label>
								</div>
							</div>
							<Button
								size="sm"
								variant="outline"
								class="gap-1"
								onclick={() => toggleFriendWindows(f)}
								disabled={!f.theyShare}
								title={!f.theyShare
									? `${firstName(f.user.name)} isn't sharing their free time with you`
									: undefined}
							>
								<Clock class="size-3.5" /> Free together
								{#if expanded === f.user.id}<ChevronUp class="size-3.5" />{:else}<ChevronDown
										class="size-3.5"
									/>{/if}
							</Button>
						</div>
						{#if expanded === f.user.id}
							<div class="space-y-1.5 border-t px-3 py-2.5">
								{#if friendWindowsLoading}
									<p class="text-xs text-muted-foreground">Comparing calendars…</p>
								{:else if friendWindowsError}
									<p class="text-xs text-muted-foreground">{friendWindowsError}</p>
								{:else}
									{#each friendWindows.slice(0, 6) as w (w.date + w.start)}
										<div class="flex items-center gap-2 text-sm">
											<span class="w-24 shrink-0 text-xs text-muted-foreground"
												>{dayLabel(w.date)}</span
											>
											<span class="flex-1 tabular-nums">{w.start}–{w.end}</span>
											<Button
												size="sm"
												variant="ghost"
												class="h-7 gap-1 px-2 text-xs"
												onclick={() => openPlan(f, w)}
											>
												<CalendarHeart class="size-3.5" /> Plan it
											</Button>
										</div>
									{/each}
								{/if}
							</div>
						{/if}
					</div>
				{/each}
			{:else}
				<div class="rounded-xl border border-dashed p-6 text-center">
					<p class="text-sm font-medium">No friends on Pendi yet</p>
					<p class="mt-1 text-xs text-muted-foreground">
						Invite someone above — when you're both on Pendi, it spots the windows where you're both
						actually free.
					</p>
				</div>
			{/if}
		</section>

		<!-- Upcoming accepted 1:1 plans -->
		{#if upcomingMeetups.length}
			<section class="mt-6 space-y-2">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					On the calendar
				</h2>
				{#each upcomingMeetups as m (m.id)}
					<div class="flex items-center gap-3 rounded-xl border p-3">
						<CalendarHeart class="size-5 shrink-0 text-kind-connection" />
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-medium">{m.title}</p>
							<p class="text-xs text-muted-foreground">
								with {firstName(m.with.name)} · {dayLabel(m.date)} · {m.startLocal}
							</p>
						</div>
					</div>
				{/each}
			</section>
		{/if}
	{/if}
</main>

<!-- Create circle -->
<Dialog.Root open={showCreate} onOpenChange={(v) => (showCreate = v)}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>New circle</Dialog.Title>
			<Dialog.Description
				>A shared group — everyone in it can see each other and plan together.</Dialog.Description
			>
		</Dialog.Header>
		<!-- Mounted only while open so the form is always fresh on reopen. -->
		{#if showCreate}
			<CreateCircleForm onCreated={onCircleCreated} />
		{/if}
	</Dialog.Content>
</Dialog.Root>

<!-- Circle detail -->
<Sheet.Root open={selectedCircle !== null} onOpenChange={(v) => !v && (selectedCircle = null)}>
	<Sheet.Content side="right" class="w-full overflow-y-auto sm:max-w-md">
		{#if selectedCircle}
			<Sheet.Header>
				<Sheet.Title class="flex items-center gap-2">
					<span class="text-xl">{selectedCircle.emoji || '👥'}</span>
					{selectedCircle.name}
				</Sheet.Title>
			</Sheet.Header>
			<div class="px-4 pb-8">
				<CircleDetail
					circle={selectedCircle}
					{currentUserId}
					onChanged={refresh}
					onClose={() => (selectedCircle = null)}
				/>
			</div>
		{/if}
	</Sheet.Content>
</Sheet.Root>

<!-- Propose 1:1 meetup -->
<Dialog.Root open={planFor !== null} onOpenChange={(v) => !v && (planFor = null)}>
	<Dialog.Content class="sm:max-w-md">
		{#if planFor}
			<Dialog.Header>
				<Dialog.Title>Plan time with {firstName(planFor.user.name)}</Dialog.Title>
				<Dialog.Description>
					If they accept, it lands on both your calendars as connection time.
				</Dialog.Description>
			</Dialog.Header>
			<div class="space-y-3">
				<div class="space-y-1">
					<Label for="plan-title" class="text-xs">What</Label>
					<Input id="plan-title" bind:value={planTitle} placeholder="Coffee, a walk, dinner…" />
				</div>
				<div class="grid grid-cols-3 gap-2">
					<div class="space-y-1">
						<Label for="plan-date" class="text-xs">Date</Label>
						<Input id="plan-date" type="date" bind:value={planDate} />
					</div>
					<div class="space-y-1">
						<Label for="plan-start" class="text-xs">Start</Label>
						<Input id="plan-start" type="time" bind:value={planStart} />
					</div>
					<div class="space-y-1">
						<Label for="plan-dur" class="text-xs">Minutes</Label>
						<Input
							id="plan-dur"
							type="number"
							min="15"
							max="720"
							step="15"
							bind:value={planDuration}
						/>
					</div>
				</div>
				<div class="flex justify-end gap-2">
					<Button type="button" variant="ghost" onclick={() => (planFor = null)}>Cancel</Button>
					<Button type="button" disabled={planning || !planTitle.trim()} onclick={propose}>
						{planning ? 'Sending…' : 'Send invite'}
					</Button>
				</div>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
