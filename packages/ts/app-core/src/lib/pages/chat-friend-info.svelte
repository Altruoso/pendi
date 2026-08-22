<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onLive } from '$lib/live.js';
	import { toast } from 'svelte-sonner';
	import { dmConversationId, type FriendEdge } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Dialog from '@pendi/ui/dialog';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Form from '@pendi/ui/form';
	import Loader from '@pendi/ui/loader';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import TimeField from '@pendi/ui/time-field';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { Separator } from '@pendi/ui/separator';
	import { CalendarHeart, MessageCircle, UserMinus, Flag, Ban } from '@lucide/svelte';
	import { parseDate } from '@internationalized/date';
	import DuoLineChart from '@pendi/ui/duo-line-chart';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { localDateStr } from '$lib/local-date.js';
	import { MeetupForm, meetupRequestOf } from './meetup-form.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import AvailabilityGantt from '$lib/components/circles/availability-gantt.svelte';
	import ComparisonsSection from '$lib/components/comparisons/comparisons-section.svelte';
	import WatchingTogetherSection from '$lib/components/media-comparisons/watching-together-section.svelte';
	import OpenHoursNote from '$lib/components/circles/open-hours-note.svelte';
	import BackButton from '$lib/components/back-button.svelte';
	import ReportDialog from '$lib/components/moderation/report-dialog.svelte';
	import { trackerState } from '$lib/tracker-state.svelte.js';

	let { id }: { id: string } = $props();

	// DERIVED (`dm:<sorted ids>`), so the ambient "messages with this person"
	// signals need no setup: they read the history the thread already holds.
	const convId = $derived(auth.user ? dmConversationId(auth.user.id, id) : null);

	// The `sent` and `received` metrics of one signal system, through the same
	// signal-keyed store cache the tracker widget reads.
	const CHART_DAYS = 30;
	const chartEnd = localDateStr();
	const chartFrom = parseDate(chartEnd)
		.subtract({ days: CHART_DAYS - 1 })
		.toString();
	const sentCounts = $derived(
		(convId
			? trackerState.signalSeries('messages', 'sent', convId, chartFrom, chartEnd)
			: undefined) ?? {}
	);
	const receivedCounts = $derived(
		(convId
			? trackerState.signalSeries('messages', 'received', convId, chartFrom, chartEnd)
			: undefined) ?? {}
	);

	let view = $state<'auth' | 'guest' | 'missing' | 'ready'>('auth');
	let friend = $state<FriendEdge | null>(null);

	const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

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

	// Every rule comes from `ProposeMeetupRequest`, which `meetup-form.ts` judges
	// the assembled invite against, so nothing here restates a bound the wire
	// carries. What that file adds is the WORDING: bound straight to the wire
	// schema, a cleared date is answered "Invalid ISO date". `friendUserId` comes
	// from the route, so it is seeded rather than shown.
	let planOpen = $state(false);

	const planSeed = () => ({
		friendUserId: id,
		date: localDateStr(),
		start: '17:00',
		durationMin: 90,
		title: friend ? `Catch up with ${firstName(friend.user.name)}` : ''
	});

	const planForm = superForm(defaults(planSeed(), zod4(MeetupForm)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(MeetupForm),
		async onUpdate({ form: f }) {
			if (!f.valid || !friend) return;
			// The wire shape gets the last word on the very object being sent, so
			// what was checked and what is posted cannot be two things. Nothing
			// reachable fails here, so a failure is a bug in this file and says so.
			const checked = meetupRequestOf(f.data);
			if (!checked.ok) {
				toast.error("Couldn't send the invite.", { description: checked.issues[0]?.message });
				return;
			}
			try {
				await api.proposeMeetup(checked.request);
				toast.success(`Invite sent to ${firstName(friend.user.name)}.`);
				planOpen = false;
			} catch (e) {
				toast.error(errorMessage(e, "Couldn't send the invite."));
			}
		}
	});
	const {
		form: planData,
		enhance: planEnhance,
		submitting: planSubmitting,
		reset: planReset
	} = planForm;

	function openPlan() {
		if (!friend) return;
		planReset({ data: planSeed() });
		planOpen = true;
	}

	let ganttVersion = $state(0);
	let removeOpen = $state(false);

	async function remove() {
		try {
			await api.removeFriend(id);
			toast.success('Removed.');
			// Replace, don't push: this page and the thread under it belong to a
			// friendship that no longer exists, so Back must not lead into them.
			void goto(resolve('/social'), { replaceState: true });
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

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
			void goto(resolve('/social'), { replaceState: true });
		} catch {
			toast.error("Couldn't block that person.");
		} finally {
			blocking = false;
		}
	}

	// Includes the other side toggling whether they share their free time with me,
	// so `iShare` and the graph stay current without a manual refresh.
	const liveUnsubs = [
		onLive('friends.changed', () => {
			if (!auth.isLoggedIn) return;
			void load();
			// Their sharing may have flipped — refetch the matrix's computed free.
			ganttVersion++;
		}),
		onLive('availability.changed', (ev) => {
			if (ev.userId !== id) return;
			ganttVersion++;
		})
	];
	onDestroy(() => liveUnsubs.forEach((u) => u()));
</script>

<!-- Links to dynamic /social/f/[friendUserId] routes — this route-less package
     can't type-resolve route params, so opt the markup out of the rule. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<main class="mx-auto max-w-2xl px-5 pt-6 pb-28">
	<header class="mb-4 flex items-center gap-2">
		<!-- Info always steps back to its conversation, whatever the history. -->
		<BackButton
			fallback={`/social/f/${id}`}
			label="Back to conversation"
			hierarchical
			class="size-9 min-h-9 min-w-9"
		/>
		<h1 class="font-display text-lg font-semibold tracking-tight">Contact info</h1>
	</header>

	{#if view === 'auth'}
		<div class="flex min-h-[40vh] items-center justify-center">
			<Loader />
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
			<!-- Ambient social signal: both directions of the thread per day — what
			     you sent (area) with what they sent layered over it (dashed).
			     Derived from the existing message history; no tracker to set up. -->
			<section class="mt-5 rounded-xl border p-3">
				<p class="mb-1.5 text-xs font-medium text-muted-foreground">
					Messages · last {CHART_DAYS} days
				</p>
				<DuoLineChart
					primary={{ label: 'You', color: 'var(--kind-connection-mark)', counts: sentCounts }}
					overlay={{
						label: firstName(friend.user.name),
						color: 'var(--primary-mark)',
						counts: receivedCounts
					}}
					end={chartEnd}
					windowDays={CHART_DAYS}
					unit="messages"
				/>
			</section>
		{/if}

		<Separator class="my-6" />

		<!-- Sharing -->
		<section class="space-y-2">
			<div class="flex items-center gap-2">
				<Switch id="share-{id}" checked={friend.iShare} onCheckedChange={(v) => setSharing(v)} />
				<Label for="share-{id}" class="text-sm"
					>Share my free time with {firstName(friend.user.name)}</Label
				>
			</div>
			{#if friend.iShare}
				<OpenHoursNote class="pl-10" />
			{/if}
		</section>

		{#if auth.user}
			<Separator class="my-6" />

			<!-- The hand-drawn availability graph: purely manual marks, both of you. -->
			<section class="space-y-3">
				<h2 class="text-sm font-medium">When you're free</h2>
				<AvailabilityGantt
					me={auth.user}
					others={[friend.user]}
					version={ganttVersion}
					load={(from, days) => api.getAvailabilityMarks({ friend: id }, from, days)}
					loadFree={(from, days) => api.getAvailabilityFree({ friend: id }, from, days)}
					save={(m) => api.saveAvailabilityMark(m)}
					remove={(markId) => api.deleteAvailabilityMarkById(markId)}
					clear={(date) => api.deleteAvailabilityMark(date)}
				/>
				<Button size="sm" variant="outline" class="gap-1.5" onclick={openPlan}>
					<CalendarHeart class="size-4" /> Plan time together
				</Button>
			</section>

			<Separator class="my-6" />

			<!-- Each PARTICIPANT puts in ONE tracker of their own, and one of you can
			     watch instead, so nothing else of either list is visible here.
			     "Track" is the arrangement, "watch" the role that puts nothing in;
			     one word for both is what makes the heading ambiguous. -->
			<section class="space-y-3">
				<h2 class="text-sm font-medium">Tracking together</h2>
				<ComparisonsSection
					scope="friend"
					audienceId={id}
					audienceLabel={firstName(friend.user.name)}
					currentUserId={auth.user.id}
				/>
			</section>

			<Separator class="my-6" />

			<!-- A sibling of the section above, deliberately not folded into it: that
			     one compares a METRIC each of you picked, this one follows ONE title
			     you both have. It is also where the spoiler courtesy lives — a
			     position past yours stays covered until you ask — which means nothing
			     for a number of glasses of water. -->
			<section class="space-y-3">
				<h2 class="text-sm font-medium">Watching together</h2>
				<WatchingTogetherSection
					scope="friend"
					audienceId={id}
					audienceLabel={firstName(friend.user.name)}
					currentUserId={auth.user.id}
				/>
			</section>
		{/if}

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

<!-- Propose 1:1 meetup. A ResponsiveModal rather than a bare Dialog: this is an
     input surface, and those get the platform-aware shell (bottom sheet on a
     phone, centered dialog on a desktop) per AI.md. The bare Dialog above it
     stays one, because a block confirmation asks for no input. -->
{#if friend}
	<ResponsiveModal
		bind:open={planOpen}
		title="Plan time with {firstName(friend.user.name)}"
		description="If they accept, it lands on both your calendars as connection time."
		class="sm:max-w-md"
	>
		<form method="POST" use:planEnhance class="space-y-3">
			<Form.Field form={planForm} name="title">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs">What</Form.Label>
						<Input {...props} bind:value={$planData.title} placeholder="Coffee, a walk, dinner…" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<div class="grid grid-cols-3 gap-2">
				<Form.Field form={planForm} name="date">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="text-xs">Date</Form.Label>
							<Input {...props} type="date" bind:value={$planData.date} />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Form.Field form={planForm} name="start">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="text-xs">Start</Form.Label>
							<TimeField {...props} bind:value={$planData.start} />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Form.Field form={planForm} name="durationMin">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="text-xs">Minutes</Form.Label>
							<Input
								{...props}
								type="number"
								min="15"
								max="720"
								step="15"
								bind:value={$planData.durationMin}
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			</div>
			<div class="flex justify-end gap-2">
				<Button type="button" variant="ghost" onclick={() => (planOpen = false)}>Cancel</Button>
				<Form.Button disabled={$planSubmitting}>
					{$planSubmitting ? 'Sending…' : 'Send invite'}
				</Form.Button>
			</div>
		</form>
	</ResponsiveModal>
{/if}
