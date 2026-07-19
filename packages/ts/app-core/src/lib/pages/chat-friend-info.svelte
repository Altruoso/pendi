<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onLive } from '$lib/live.js';
	import { toast } from 'svelte-sonner';
	import { dmConversationId, type FriendEdge, type MutualFreeWindow } from '@pendi/types';
	import * as Dialog from '@pendi/ui/dialog';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import TimeField from '@pendi/ui/time-field';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { Separator } from '@pendi/ui/separator';
	import {
		ChevronLeft,
		Clock,
		CalendarHeart,
		MessageCircle,
		UserMinus,
		Flag,
		Ban
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { localDateStr } from '$lib/local-date.js';
	import { formatClock } from '$lib/time-format.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import ReportDialog from '$lib/components/moderation/report-dialog.svelte';
	import TrackerMiniView from '$lib/components/tracker-mini-view.svelte';

	let { id }: { id: string } = $props();

	// The DM conversation id is DERIVED (dm:<sorted ids>), so the ambient "messages
	// sent to this person" signal needs no setup — it reads the same message history
	// the thread already holds.
	const convId = $derived(auth.user ? dmConversationId(auth.user.id, id) : null);

	let view = $state<'auth' | 'guest' | 'missing' | 'ready'>('auth');
	let friend = $state<FriendEdge | null>(null);

	// Mutual free windows ("Free together").
	let windows = $state<MutualFreeWindow[]>([]);
	let windowsLoaded = $state(false);
	let windowsLoading = $state(false);
	let windowsError = $state<string | null>(null);

	// Propose-a-meetup dialog.
	let planOpen = $state(false);
	let planDate = $state('');
	let planStart = $state('17:00');
	let planDuration = $state(90);
	let planTitle = $state('');
	let planning = $state(false);

	const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
	const dayLabel = (date: string) => {
		if (date === localDateStr()) return 'Today';
		return new Date(`${date}T00:00:00`).toLocaleDateString('en', {
			weekday: 'short',
			month: 'short',
			day: 'numeric'
		});
	};

	async function load() {
		const edge = (await api.getFriends().catch(() => [])).find((f) => f.user.id === id);
		if (!edge) {
			view = 'missing';
			return;
		}
		friend = edge;
		view = 'ready';
	}

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		await load();
	});

	async function setSharing(share: boolean) {
		if (!friend) return;
		friend = { ...friend, iShare: share };
		try {
			await api.setFriendSharing(id, share);
		} catch {
			toast.error("Couldn't change sharing.");
			await load();
		}
	}

	async function findTimes() {
		if (!friend) return;
		windowsLoaded = true;
		windowsLoading = true;
		windowsError = null;
		windows = [];
		try {
			windows = await api.getMutualAvailability(id);
			if (!windows.length) {
				windowsError = 'No overlapping free time this week — next week might be kinder.';
			}
		} catch {
			windowsError = friend.theyShare
				? "Couldn't compute shared free time (you both need a profile)."
				: `${firstName(friend.user.name)} has sharing paused right now.`;
		} finally {
			windowsLoading = false;
		}
	}

	function openPlan(w?: MutualFreeWindow) {
		if (!friend) return;
		planDate = w?.date ?? localDateStr();
		planStart = w?.start ?? '17:00';
		planDuration = 90;
		planTitle = `Catch up with ${firstName(friend.user.name)}`;
		planOpen = true;
	}

	async function propose() {
		if (!friend || !planDate || !planTitle.trim()) return;
		planning = true;
		try {
			await api.proposeMeetup({
				friendUserId: id,
				date: planDate,
				start: planStart,
				durationMin: planDuration,
				title: planTitle.trim()
			});
			toast.success(`Invite sent to ${firstName(friend.user.name)}.`);
			planOpen = false;
		} catch {
			toast.error("Couldn't send the invite.");
		} finally {
			planning = false;
		}
	}

	// Removing a friend is one tap from irreversible — confirm it first.
	let removeOpen = $state(false);

	async function remove() {
		try {
			await api.removeFriend(id);
			toast.success('Removed.');
			void goto(resolve('/social'));
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	// ── Safety: report & block ─────────────────────────────────────────────────
	let reportOpen = $state(false);
	let blockOpen = $state(false);
	let blocking = $state(false);

	async function doBlock() {
		if (!friend) return;
		blocking = true;
		try {
			await api.blockUser(id);
			blockOpen = false;
			toast.success('Blocked. You can manage blocked accounts in Settings.');
			void goto(resolve('/social'));
		} catch {
			toast.error("Couldn't block that person.");
		} finally {
			blocking = false;
		}
	}

	// Live: if this friendship changes — including the other side toggling whether
	// they share their free time with me — refetch so theyShare/iShare, the "find a
	// time" button, and its reason update without a manual refresh.
	const liveUnsubs = [
		onLive('friends.changed', () => {
			if (!auth.isLoggedIn) return;
			void load();
			windowsLoaded = false;
			windows = [];
		}),
		// The friend I'm viewing moved their open hours / schedule — recompute the
		// shared free-time in place if it's currently shown.
		onLive('availability.changed', (ev) => {
			if (ev.userId === id && windowsLoaded) void findTimes();
		})
	];
	onDestroy(() => liveUnsubs.forEach((u) => u()));
</script>

<!-- Links to dynamic /social/f/[friendUserId] routes — this route-less package
     can't type-resolve route params, so opt the markup out of the rule. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<main class="mx-auto max-w-2xl px-5 pt-6 pb-28">
	<header class="mb-4 flex items-center gap-2">
		<a
			href={`/social/f/${id}`}
			aria-label="Back to conversation"
			class="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted"
		>
			<ChevronLeft class="size-5" />
		</a>
		<h1 class="font-display text-lg font-semibold tracking-tight">Contact info</h1>
	</header>

	{#if view === 'auth'}
		<div class="flex min-h-[40vh] items-center justify-center">
			<div class="size-8 animate-pulse rounded-full bg-muted"></div>
		</div>
	{:else if view === 'guest'}
		<div class="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
			<p class="text-sm text-muted-foreground">Log in to see this.</p>
			<Button href="/login">Log in</Button>
		</div>
	{:else if view === 'missing'}
		<div class="flex min-h-[40vh] flex-col items-center justify-center gap-2 text-center">
			<p class="text-sm font-medium">Not in your friends</p>
			<p class="text-xs text-muted-foreground">This person isn't connected with you (yet).</p>
			<Button class="mt-2" variant="outline" href="/social">Back to chats</Button>
		</div>
	{:else if friend}
		<section class="flex flex-col items-center gap-3 text-center">
			<AvatarChip user={friend.user} class="size-20" />
			<div>
				<p class="text-lg font-semibold">{friend.user.name}</p>
				<p class="text-xs text-muted-foreground">{friend.user.email}</p>
			</div>
			<Button href={`/social/f/${id}`} class="gap-1.5">
				<MessageCircle class="size-4" /> Message
			</Button>
		</section>

		{#if convId}
			<!-- Ambient social signal: messages you've sent to this person, per day.
			     Derived from the existing thread — no tracker to set up. -->
			<section class="mt-5 rounded-xl border p-3">
				<p class="mb-1.5 text-xs font-medium text-muted-foreground">
					Messages you've sent · last 30 days
				</p>
				<TrackerMiniView
					system="messages"
					metric="sent"
					signalRef={convId}
					colorKey="connection"
					unit="messages"
					windowDays={30}
				/>
			</section>
		{/if}

		<Separator class="my-6" />

		<!-- Sharing + free together -->
		<section class="space-y-3">
			<div class="flex items-center gap-2">
				<Switch id="share-{id}" checked={friend.iShare} onCheckedChange={(v) => setSharing(v)} />
				<Label for="share-{id}" class="text-sm"
					>Share my free time with {firstName(friend.user.name)}</Label
				>
			</div>
			<Button
				size="sm"
				variant="outline"
				class="gap-1.5"
				onclick={findTimes}
				disabled={!friend.theyShare}
			>
				<Clock class="size-4" /> Find a time you're both free
			</Button>
			{#if !friend.theyShare}
				<p class="text-xs text-muted-foreground">
					{firstName(friend.user.name)} hasn't shared their free time with you, so there's nothing to
					compare yet — they'd need to turn on sharing with you from their side.
				</p>
			{:else if !friend.iShare}
				<p class="text-xs text-muted-foreground">
					You can compare times. Turn on sharing above so {firstName(friend.user.name)} can plan around
					you too.
				</p>
			{/if}
			{#if windowsLoaded}
				<div class="space-y-1.5 rounded-xl border p-3">
					{#if windowsLoading}
						<p class="text-xs text-muted-foreground">Comparing calendars…</p>
					{:else if windowsError}
						<p class="text-xs text-muted-foreground">{windowsError}</p>
					{:else}
						{#each windows.slice(0, 8) as w (w.date + w.start)}
							<div class="flex items-center gap-2 text-sm">
								<span class="w-24 shrink-0 text-xs text-muted-foreground">{dayLabel(w.date)}</span>
								<span class="flex-1 tabular-nums">{formatClock(w.start)}–{formatClock(w.end)}</span>
								<Button
									size="sm"
									variant="ghost"
									class="h-7 gap-1 px-2 text-xs"
									onclick={() => openPlan(w)}
								>
									<CalendarHeart class="size-3.5" /> Plan it
								</Button>
							</div>
						{/each}
					{/if}
				</div>
			{/if}
		</section>

		<Separator class="my-6" />

		<section class="flex flex-col items-start gap-1">
			<Button variant="ghost" class="gap-1.5" onclick={() => (removeOpen = true)}>
				<UserMinus class="size-4" /> Remove friend
			</Button>
			<Button variant="ghost" class="gap-1.5" onclick={() => (reportOpen = true)}>
				<Flag class="size-4" /> Report {firstName(friend.user.name)}
			</Button>
			<Button variant="ghost" class="gap-1.5 text-destructive" onclick={() => (blockOpen = true)}>
				<Ban class="size-4" /> Block {firstName(friend.user.name)}
			</Button>
		</section>
	{/if}
</main>

{#if friend}
	<ReportDialog
		bind:open={reportOpen}
		kind="user"
		targetId={id}
		title="Report {firstName(friend.user.name)}"
	/>

	<!-- Remove-friend confirmation -->
	<ConfirmDialog
		bind:open={removeOpen}
		destructive
		title={`Remove ${firstName(friend.user.name)} as a friend?`}
		description="You'll be disconnected and won't see each other's free time. You can add each other again any time."
		confirmLabel="Remove friend"
		cancelLabel="Keep them"
		onConfirm={() => void remove()}
	/>
{/if}

<!-- Block confirmation -->
<Dialog.Root open={blockOpen} onOpenChange={(v) => (blockOpen = v)}>
	<Dialog.Content class="sm:max-w-md">
		{#if friend}
			<Dialog.Header>
				<Dialog.Title>Block {firstName(friend.user.name)}?</Dialog.Title>
				<Dialog.Description>
					They'll be removed as a friend and can no longer message you. You can manage blocked
					accounts in Settings.
				</Dialog.Description>
			</Dialog.Header>
			<div class="flex justify-end gap-2">
				<Button variant="ghost" onclick={() => (blockOpen = false)} disabled={blocking}>
					Cancel
				</Button>
				<Button variant="destructive" onclick={doBlock} disabled={blocking}>
					{blocking ? 'Blocking…' : `Block ${firstName(friend.user.name)}`}
				</Button>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<!-- Propose 1:1 meetup -->
<Dialog.Root open={planOpen} onOpenChange={(v) => (planOpen = v)}>
	<Dialog.Content class="sm:max-w-md">
		{#if friend}
			<Dialog.Header>
				<Dialog.Title>Plan time with {firstName(friend.user.name)}</Dialog.Title>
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
						<TimeField id="plan-start" bind:value={planStart} />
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
					<Button type="button" variant="ghost" onclick={() => (planOpen = false)}>Cancel</Button>
					<Button type="button" disabled={planning || !planTitle.trim()} onclick={propose}>
						{planning ? 'Sending…' : 'Send invite'}
					</Button>
				</div>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
