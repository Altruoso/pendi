<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { FriendEdge, Meetup, MutualFreeWindow } from '@pendi/types';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import * as Avatar from '@pendi/ui/avatar';
	import {
		Users,
		UserPlus,
		Check,
		X,
		CalendarHeart,
		ChevronDown,
		ChevronUp,
		Clock
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';

	let view = $state<'auth' | 'guest' | 'ready'>('auth');
	let friends = $state<FriendEdge[]>([]);
	let meetups = $state<Meetup[]>([]);
	let inviteEmail = $state('');
	let inviting = $state(false);

	// Per-friend availability expansion.
	let expanded = $state<string | null>(null);
	let windows = $state<MutualFreeWindow[]>([]);
	let windowsLoading = $state(false);
	let windowsError = $state<string | null>(null);

	// Meetup proposal dialog.
	let planFor = $state<FriendEdge | null>(null);
	let planDate = $state('');
	let planStart = $state('17:00');
	let planDuration = $state(90);
	let planTitle = $state('');
	let planning = $state(false);

	const accepted = $derived(friends.filter((f) => f.status === 'accepted'));
	const pendingIn = $derived(friends.filter((f) => f.status === 'pending-in'));
	const pendingOut = $derived(friends.filter((f) => f.status === 'pending-out'));
	const pendingMeetups = $derived(meetups.filter((m) => m.status === 'pending'));
	const upcomingMeetups = $derived(
		meetups
			.filter((m) => m.status === 'accepted' && m.date >= new Date().toISOString().slice(0, 10))
			.sort((a, b) => a.date.localeCompare(b.date))
	);

	const initialsOf = (name: string) =>
		name
			.trim()
			.split(/\s+/)
			.map((s) => s[0])
			.filter(Boolean)
			.slice(0, 2)
			.join('')
			.toUpperCase() || '🙂';
	const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
	const dayLabel = (date: string) => {
		const today = new Date().toISOString().slice(0, 10);
		if (date === today) return 'Today';
		const d = new Date(date + 'T00:00:00');
		return d.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
	};

	async function load() {
		try {
			[friends, meetups] = await Promise.all([api.getFriends(), api.getMeetups()]);
		} catch {
			toast.error("Couldn't load your circle.");
		}
	}

	async function invite() {
		const email = inviteEmail.trim();
		if (!email) return;
		inviting = true;
		try {
			await api.sendFriendRequest(email);
			inviteEmail = '';
			toast.success("Invite sent — they'll see it next time they open Pendi.");
			await load();
		} catch {
			toast.error("Couldn't send that invite.");
		} finally {
			inviting = false;
		}
	}

	async function accept(f: FriendEdge) {
		try {
			await api.acceptFriend(f.user.id);
			toast.success(`You and ${firstName(f.user.name)} are connected.`);
			await load();
		} catch {
			toast.error("Couldn't accept just now.");
		}
	}

	async function remove(f: FriendEdge) {
		try {
			await api.removeFriend(f.user.id);
			await load();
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
			await load();
		}
	}

	async function toggleWindows(f: FriendEdge) {
		if (expanded === f.user.id) {
			expanded = null;
			return;
		}
		expanded = f.user.id;
		windows = [];
		windowsError = null;
		windowsLoading = true;
		try {
			windows = await api.getMutualAvailability(f.user.id);
			if (!windows.length) {
				windowsError = 'No overlapping free time this week — next week might be kinder.';
			}
		} catch {
			windowsError = f.theyShare
				? "Couldn't compute shared free time (you both need a profile)."
				: `${firstName(f.user.name)} has sharing paused right now.`;
		} finally {
			windowsLoading = false;
		}
	}

	function openPlan(f: FriendEdge, w?: MutualFreeWindow) {
		planFor = f;
		planDate = w?.date ?? new Date().toISOString().slice(0, 10);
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
			await load();
		} catch {
			toast.error("Couldn't send the invite.");
		} finally {
			planning = false;
		}
	}

	async function respond(m: Meetup, acceptIt: boolean) {
		try {
			await api.respondMeetup(m.id, acceptIt);
			toast.success(
				acceptIt ? `Locked in — it's on both your calendars now. 🧡` : 'Declined gently.'
			);
			await load();
		} catch {
			toast.error("Couldn't respond just now.");
		}
	}

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		view = 'ready';
		await load();
	});
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	{#if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<Users class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your circle</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				See when you and your people are actually both free — and make it a plan.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'ready'}
		<header class="mb-6 space-y-1">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Circle</h1>
			<p class="text-sm text-muted-foreground">
				Friends share <strong>free/busy only</strong> — never what you're doing. Pause sharing per-friend
				anytime.
			</p>
		</header>

		<!-- Invite -->
		<div class="mb-6 flex gap-2">
			<Input
				type="email"
				bind:value={inviteEmail}
				placeholder="friend@email.com"
				onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), invite())}
			/>
			<Button class="shrink-0 gap-1.5" disabled={inviting} onclick={invite}>
				<UserPlus class="size-4" /> Invite
			</Button>
		</div>

		<!-- Meetup invites for me -->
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
								{m.direction === 'in' ? `${firstName(m.with.name)} proposed` : `You proposed`} ·
								{dayLabel(m.date)} · {m.startLocal} · {m.durationMin} min
							</p>
						</div>
						{#if m.direction === 'in'}
							<Button size="sm" class="gap-1" onclick={() => respond(m, true)}>
								<Check class="size-3.5" /> Accept
							</Button>
							<Button size="sm" variant="ghost" onclick={() => respond(m, false)}>
								<X class="size-3.5" />
							</Button>
						{:else}
							<span class="text-xs text-muted-foreground">waiting…</span>
						{/if}
					</div>
				{/each}
			</section>
		{/if}

		<!-- Friend requests -->
		{#if pendingIn.length || pendingOut.length}
			<section class="mb-6 space-y-2">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Requests</h2>
				{#each pendingIn as f (f.user.id)}
					<div class="flex items-center gap-3 rounded-xl border p-3">
						<Avatar.Root class="size-9">
							<Avatar.Fallback class="text-xs">{initialsOf(f.user.name)}</Avatar.Fallback>
						</Avatar.Root>
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-medium">{f.user.name}</p>
							<p class="truncate text-xs text-muted-foreground">{f.user.email}</p>
						</div>
						<Button size="sm" class="gap-1" onclick={() => accept(f)}>
							<Check class="size-3.5" /> Accept
						</Button>
						<Button size="sm" variant="ghost" aria-label="Decline" onclick={() => remove(f)}>
							<X class="size-3.5" />
						</Button>
					</div>
				{/each}
				{#each pendingOut as f (f.user.id)}
					<div class="flex items-center gap-3 rounded-xl border border-dashed p-3">
						<Avatar.Root class="size-9">
							<Avatar.Fallback class="text-xs">{initialsOf(f.user.name)}</Avatar.Fallback>
						</Avatar.Root>
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-medium">{f.user.name}</p>
							<p class="text-xs text-muted-foreground">Invited — waiting on them</p>
						</div>
						<Button size="sm" variant="ghost" aria-label="Cancel invite" onclick={() => remove(f)}>
							<X class="size-3.5" />
						</Button>
					</div>
				{/each}
			</section>
		{/if}

		<!-- Friends -->
		<section class="space-y-2">
			<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Friends</h2>
			{#if accepted.length}
				{#each accepted as f (f.user.id)}
					<div class="rounded-xl border">
						<div class="flex items-center gap-3 p-3">
							<Avatar.Root class="size-9">
								<Avatar.Fallback class="text-xs">{initialsOf(f.user.name)}</Avatar.Fallback>
							</Avatar.Root>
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
								onclick={() => toggleWindows(f)}
								disabled={!f.iShare || !f.theyShare}
								title={!f.iShare || !f.theyShare ? 'Sharing is paused on one side' : undefined}
							>
								<Clock class="size-3.5" /> Free together
								{#if expanded === f.user.id}<ChevronUp class="size-3.5" />{:else}<ChevronDown
										class="size-3.5"
									/>{/if}
							</Button>
						</div>
						{#if expanded === f.user.id}
							<div class="space-y-1.5 border-t px-3 py-2.5">
								{#if windowsLoading}
									<p class="text-xs text-muted-foreground">Comparing calendars…</p>
								{:else if windowsError}
									<p class="text-xs text-muted-foreground">{windowsError}</p>
								{:else}
									{#each windows.slice(0, 6) as w (w.date + w.start)}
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
						Invite someone — when you're both on Pendi, it spots the windows where you're both
						actually free.
					</p>
				</div>
			{/if}
		</section>

		<!-- Upcoming accepted plans -->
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

<!-- Propose meetup -->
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
