<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { Circle, CircleAvailability, Hangout, MutualFreeWindow } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import { Separator } from '@pendi/ui/separator';
	import Slider from '@pendi/ui/slider';
	import * as Dialog from '@pendi/ui/dialog';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import * as Tabs from '@pendi/ui/tabs';
	import {
		UserPlus,
		Clock,
		CalendarHeart,
		LogOut,
		Trash2,
		X,
		Upload,
		LoaderCircle
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { onLive } from '$lib/live.js';
	import { localDateStr } from '$lib/local-date.js';
	import { formatClock } from '$lib/time-format.js';
	import AvatarChip from './avatar-chip.svelte';
	import CircleAvatar from './circle-avatar.svelte';
	import MemberPicker from './member-picker.svelte';
	import HangoutForm from './hangout-form.svelte';
	import HangoutRow from './hangout-row.svelte';

	let {
		circle,
		currentUserId,
		onChanged,
		onClose
	}: {
		circle: Circle;
		currentUserId: string;
		onChanged: () => void;
		onClose: () => void;
	} = $props();

	let inviteEmails = $state<string[]>([]);
	let inviting = $state(false);
	let share = $state(circle.shareAvailability);
	let avail = $state<CircleAvailability | null>(null);
	let windowsLoaded = $state(false);
	let windowsLoading = $state(false);
	/** Slider: show windows where at least this many members are free. */
	let minFree = $state(2);
	let hangouts = $state<Hangout[]>([]);
	let showPlan = $state(false);
	let planSuggestion = $state<MutualFreeWindow | undefined>(undefined);

	// Destructive actions confirm before they run (they can't be undone).
	let confirmDeleteOpen = $state(false);
	let confirmLeaveOpen = $state(false);
	let confirmRemoveOpen = $state(false);
	let memberToRemove = $state<{ id: string; name: string } | null>(null);

	const isOwner = $derived(circle.role === 'owner');
	// Free-time helpers: who shares, the max overlap achievable, and the windows
	// passing the slider threshold (with the member objects for their avatars).
	const memberById = $derived(new Map(circle.members.map((m) => [m.user.id, m.user])));
	const sharers = $derived(avail ? avail.members.filter((m) => m.shares) : []);
	const nonSharers = $derived(avail ? avail.members.filter((m) => !m.shares) : []);
	const iAmNotSharing = $derived(nonSharers.some((m) => m.userId === currentUserId));
	// Everyone whose free/busy feeds the computation (sharers + me — I always see
	// my own); the slider tops out here ("a time when everyone's free").
	const contributorCount = $derived(
		avail ? avail.members.filter((m) => m.shares || m.userId === currentUserId).length : 0
	);
	const shownWindows = $derived(
		(avail?.windows ?? []).filter((w) => w.userIds.length >= minFree).slice(0, 12)
	);
	// Don't suggest people who are already members or already invited.
	const alreadyHere = $derived([
		...circle.members.map((m) => m.user.email),
		...circle.pendingInvites.map((p) => p.email)
	]);
	const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;
	const dayLabel = (date: string) => {
		if (date === localDateStr()) return 'Today';
		return new Date(`${date}T00:00:00`).toLocaleDateString('en', {
			weekday: 'short',
			month: 'short',
			day: 'numeric'
		});
	};

	async function loadHangouts() {
		hangouts = await api.getHangouts(circle.id).catch(() => []);
	}
	onMount(loadHangouts);

	// Archival is automatic and purely date-derived: a one-time hangout whose date
	// has passed moves to "Archived". Weekly rituals recur, so they always count as
	// upcoming. (The rows themselves are never auto-deleted — only re-grouped.)
	const isElapsed = (h: Hangout) =>
		h.recurrence.kind === 'once' && h.recurrence.date < localDateStr();
	const onceDate = (h: Hangout) => (h.recurrence.kind === 'once' ? h.recurrence.date : '');
	const upcomingHangouts = $derived(
		hangouts
			.filter((h) => !isElapsed(h))
			.sort((a, b) => {
				const aWeekly = a.recurrence.kind === 'weekly';
				const bWeekly = b.recurrence.kind === 'weekly';
				// Recurring rituals first, then one-offs soonest-first.
				if (aWeekly !== bWeekly) return aWeekly ? -1 : 1;
				return onceDate(a).localeCompare(onceDate(b));
			})
	);
	// All archived are one-time by definition; most-recently-past first.
	const archivedHangouts = $derived(
		hangouts.filter(isElapsed).sort((a, b) => onceDate(b).localeCompare(onceDate(a)))
	);

	// Live: when anything in THIS circle changes (a member joins/leaves, a
	// hangout, a sharing toggle), reload hangouts. If the free-time panel is open,
	// recompute it in place so who's sharing + the windows update live (keeping the
	// slider where it is); otherwise drop the cache so the next open recomputes.
	// The parent refreshes the circle object (members/invites) via onChanged.
	const liveUnsubs = [
		onLive('circle.changed', (ev) => {
			if (ev.circleId !== circle.id) return;
			void loadHangouts();
			if (windowsLoaded) void findTimes(false);
			else avail = null;
		}),
		// A member reorganized their open hours / schedule — recompute who's free in
		// place (slider preserved) if the panel is open and they're in this circle.
		onLive('availability.changed', (ev) => {
			if (!windowsLoaded) return;
			if (circle.members.some((m) => m.user.id === ev.userId)) void findTimes(false);
		})
	];
	onDestroy(() => liveUnsubs.forEach((u) => u()));

	async function invite() {
		if (!inviteEmails.length) return;
		inviting = true;
		try {
			const { results } = await api.inviteToCircle(circle.id, inviteEmails);
			const n = (s: string) => results.filter((r) => r.status === s).length;
			const parts: string[] = [];
			if (n('invited')) parts.push(`${n('invited')} invited`);
			if (n('throttled')) parts.push(`${n('throttled')} emailed recently — try later`);
			if (n('already-member')) parts.push(`${n('already-member')} already in`);
			toast.success(parts.join(' · ') || 'Done');
			inviteEmails = [];
			onChanged();
		} catch {
			toast.error("Couldn't send those invites.");
		} finally {
			inviting = false;
		}
	}

	async function toggleShare(v: boolean) {
		share = v;
		try {
			await api.setCircleSharing(circle.id, v);
			onChanged();
		} catch {
			toast.error("Couldn't change sharing.");
			share = !v;
		}
	}

	async function findTimes(resetSlider = true) {
		windowsLoading = true;
		windowsLoaded = true;
		try {
			avail = await api.getCircleAvailability(circle.id);
			const max = Math.max(
				2,
				avail.members.filter((m) => m.shares || m.userId === currentUserId).length
			);
			// Manual "find" defaults the slider to "everyone" (strictest); a live
			// refresh keeps the user's position, just clamped into the new range.
			minFree = resetSlider ? max : Math.min(Math.max(2, minFree), max);
		} catch {
			avail = { members: [], windows: [] };
			toast.error("Couldn't compute shared free time.");
		} finally {
			windowsLoading = false;
		}
	}

	async function removeMember(userId: string) {
		try {
			await api.removeCircleMember(circle.id, userId);
			onChanged();
		} catch {
			toast.error("Couldn't remove that member.");
		}
	}

	async function respond(h: Hangout, status: 'going' | 'declined') {
		try {
			await api.respondHangout(h.id, status);
			await loadHangouts();
		} catch {
			toast.error("Couldn't update your RSVP.");
		}
	}

	async function deleteHangout(h: Hangout) {
		try {
			await api.deleteHangout(h.id);
			await loadHangouts();
		} catch {
			toast.error("Couldn't delete that hangout.");
		}
	}

	async function leave() {
		try {
			await api.leaveCircle(circle.id);
			onClose();
			onChanged();
		} catch {
			toast.error("Couldn't leave the circle.");
		}
	}

	async function deleteCircle() {
		try {
			await api.deleteCircle(circle.id);
			onClose();
			onChanged();
		} catch {
			toast.error("Couldn't delete the circle.");
		}
	}

	function onHangoutCreated() {
		showPlan = false;
		planSuggestion = undefined;
		loadHangouts();
	}

	// ── Circle photo (owner only) ──────────────────────────────────────────────
	let iconInput = $state<HTMLInputElement | null>(null);
	let iconBusy = $state(false);

	async function onIconSelected(e: Event) {
		const file = (e.target as HTMLInputElement).files?.[0];
		if (!file) return;
		iconBusy = true;
		try {
			await api.uploadCircleIcon(circle.id, file);
			onChanged();
			toast.success('Circle photo updated');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Upload failed');
		} finally {
			iconBusy = false;
			if (iconInput) iconInput.value = '';
		}
	}

	async function removeIcon() {
		iconBusy = true;
		try {
			await api.deleteCircleIcon(circle.id);
			onChanged();
			toast.success('Circle photo removed');
		} catch {
			toast.error('Could not remove the photo');
		} finally {
			iconBusy = false;
		}
	}
</script>

<div class="space-y-6">
	{#if isOwner}
		<!-- Circle photo (owner) — the uploaded image overrides the emoji/color tile -->
		<section class="flex items-center gap-4">
			<CircleAvatar
				iconUrl={circle.iconUrl}
				emoji={circle.emoji}
				color={circle.color}
				name={circle.name}
				class="size-16"
				fallbackClass="text-2xl"
			/>
			<div class="space-y-1.5">
				<input
					bind:this={iconInput}
					type="file"
					accept="image/png,image/jpeg,image/webp,image/gif"
					class="hidden"
					onchange={onIconSelected}
				/>
				<div class="flex gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={iconBusy}
						onclick={() => iconInput?.click()}
					>
						{#if iconBusy}
							<LoaderCircle class="size-4 animate-spin" />
						{:else}
							<Upload class="size-4" />
						{/if}
						{circle.iconUrl ? 'Change photo' : 'Add photo'}
					</Button>
					{#if circle.iconUrl}
						<Button
							type="button"
							variant="ghost"
							size="sm"
							class="text-destructive"
							disabled={iconBusy}
							onclick={removeIcon}
						>
							<Trash2 class="size-4" /> Remove
						</Button>
					{/if}
				</div>
				<p class="text-xs text-muted-foreground">PNG, JPG, WebP or GIF · up to 2 MB.</p>
			</div>
		</section>
	{/if}

	<!-- Members -->
	<section class="space-y-2">
		<h3 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
			Members · {circle.members.length}
		</h3>
		<div class="space-y-1.5">
			{#each circle.members as m (m.user.id)}
				<div class="flex items-center gap-3 rounded-lg border p-2">
					<AvatarChip user={m.user} class="size-8" />
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm font-medium">
							{m.user.name}{m.user.id === currentUserId ? ' (you)' : ''}
						</p>
						{#if m.role === 'owner'}<p class="text-xs text-muted-foreground">Owner</p>{/if}
					</div>
					{#if isOwner && m.role !== 'owner' && m.user.id !== currentUserId}
						<Button
							size="icon"
							variant="ghost"
							class="size-7 text-muted-foreground"
							aria-label="Remove {firstName(m.user.name)}"
							onclick={() => {
								memberToRemove = { id: m.user.id, name: m.user.name };
								confirmRemoveOpen = true;
							}}
						>
							<X class="size-3.5" />
						</Button>
					{/if}
				</div>
			{/each}
			{#each circle.pendingInvites as p (p.id)}
				<div class="flex items-center gap-3 rounded-lg border border-dashed p-2 opacity-70">
					<div class="flex size-8 items-center justify-center rounded-full bg-muted text-xs">
						✉️
					</div>
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm">{p.email}</p>
						<p class="text-xs text-muted-foreground">Invited — waiting on them</p>
					</div>
				</div>
			{/each}
		</div>
	</section>

	<!-- Invite more -->
	<section class="space-y-2">
		<h3 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Invite people</h3>
		<MemberPicker bind:value={inviteEmails} exclude={alreadyHere} />
		<Button size="sm" class="gap-1.5" disabled={inviting || !inviteEmails.length} onclick={invite}>
			<UserPlus class="size-4" /> Send invites
		</Button>
	</section>

	<Separator />

	<!-- Sharing + availability -->
	<section class="space-y-3">
		<div class="flex items-center gap-2">
			<Switch id="circle-share-{circle.id}" checked={share} onCheckedChange={toggleShare} />
			<Label for="circle-share-{circle.id}" class="text-sm"
				>Share my open hours with this circle</Label
			>
		</div>
		<Button size="sm" variant="outline" class="gap-1.5" onclick={() => findTimes()}>
			<Clock class="size-4" /> Find a time we're all free
		</Button>
		{#if windowsLoaded}
			<div class="space-y-3 rounded-xl border p-3">
				{#if windowsLoading}
					<p class="text-xs text-muted-foreground">Comparing calendars…</p>
				{:else if avail}
					<!-- Who has / hasn't shared their free time with the circle -->
					<div class="space-y-1.5">
						{#if sharers.length}
							<div class="flex flex-wrap items-center gap-1.5">
								<span class="text-xs text-muted-foreground">Sharing free time:</span>
								{#each sharers as s (s.userId)}
									{@const u = memberById.get(s.userId)}
									{#if u}
										<AvatarChip user={u} class="size-6" />
									{/if}
								{/each}
							</div>
						{/if}
						{#if nonSharers.length}
							<p class="text-xs text-muted-foreground">
								Not sharing yet: {nonSharers
									.map((m) => firstName(memberById.get(m.userId)?.name ?? '…'))
									.join(', ')}.
								{#if iAmNotSharing}
									Flip your switch above so the circle can plan around you.
								{:else}
									They won't appear below until they share.
								{/if}
							</p>
						{/if}
					</div>

					{#if contributorCount < 2}
						<p class="text-xs text-muted-foreground">
							At least two people need to share their free time before there's anything to compare.
						</p>
					{:else}
						<!-- Subset slider: default "everyone", drag left for a smaller group -->
						<div class="space-y-1">
							<div class="flex items-center justify-between text-xs">
								<span class="text-muted-foreground">Find a time when</span>
								<span class="font-medium">
									{minFree >= contributorCount
										? 'everyone'
										: `at least ${minFree} of ${contributorCount}`}
									{minFree >= contributorCount ? '' : 'are'} free
								</span>
							</div>
							<Slider
								min={2}
								max={contributorCount}
								bind:value={minFree}
								aria-label="Minimum people free"
							/>
						</div>

						{#if shownWindows.length === 0}
							<p class="text-xs text-muted-foreground">
								{minFree >= contributorCount
									? "No window where everyone's free this week — drag the slider left to find when most are free."
									: 'No window matches that this week — try a smaller group or widen your open hours.'}
							</p>
						{:else}
							{#each shownWindows as w (w.date + w.start + w.userIds.join())}
								<div class="flex items-center gap-2 text-sm">
									<span class="w-16 shrink-0 text-xs text-muted-foreground">{dayLabel(w.date)}</span
									>
									<span class="w-24 shrink-0 tabular-nums"
										>{formatClock(w.start)}–{formatClock(w.end)}</span
									>
									<div class="flex flex-1 -space-x-1.5">
										{#each w.userIds as uid (uid)}
											{@const u = memberById.get(uid)}
											{#if u}
												<AvatarChip user={u} class="size-6 ring-2 ring-background" />
											{/if}
										{/each}
									</div>
									<Button
										size="sm"
										variant="ghost"
										class="h-7 gap-1 px-2 text-xs"
										onclick={() => {
											planSuggestion = w;
											showPlan = true;
										}}
									>
										<CalendarHeart class="size-3.5" /> Plan it
									</Button>
								</div>
							{/each}
						{/if}
					{/if}
				{/if}
			</div>
		{/if}
	</section>

	<Separator />

	<!-- Hangouts -->
	<section class="space-y-2">
		<div class="flex items-center justify-between">
			<h3 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Hangouts</h3>
			<Button
				size="sm"
				variant="outline"
				class="gap-1.5"
				onclick={() => {
					planSuggestion = undefined;
					showPlan = true;
				}}
			>
				<CalendarHeart class="size-4" /> Plan
			</Button>
		</div>
		{#if hangouts.length}
			<Tabs.Root value="upcoming" class="w-full">
				<Tabs.List class="grid w-full grid-cols-2">
					<Tabs.Trigger value="upcoming">
						Upcoming{upcomingHangouts.length ? ` · ${upcomingHangouts.length}` : ''}
					</Tabs.Trigger>
					<Tabs.Trigger value="archived">
						Archived{archivedHangouts.length ? ` · ${archivedHangouts.length}` : ''}
					</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Content value="upcoming" class="mt-2 space-y-1.5">
					{#if upcomingHangouts.length}
						{#each upcomingHangouts as h (h.id)}
							<HangoutRow
								hangout={h}
								{currentUserId}
								{isOwner}
								onRespond={(s) => respond(h, s)}
								onDelete={() => deleteHangout(h)}
							/>
						{/each}
					{:else}
						<p
							class="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground"
						>
							Nothing coming up. Plan a one-time meetup or a weekly ritual — it lands on every
							member's calendar when they're in.
						</p>
					{/if}
				</Tabs.Content>
				<Tabs.Content value="archived" class="mt-2 space-y-1.5">
					{#if archivedHangouts.length}
						{#each archivedHangouts as h (h.id)}
							<HangoutRow
								hangout={h}
								{currentUserId}
								{isOwner}
								archived
								onRespond={(s) => respond(h, s)}
								onDelete={() => deleteHangout(h)}
							/>
						{/each}
					{:else}
						<p
							class="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground"
						>
							No past hangouts yet — once a one-time hangout's date passes, it lands here.
						</p>
					{/if}
				</Tabs.Content>
			</Tabs.Root>
		{:else}
			<p class="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
				No hangouts yet. Plan a one-time meetup or a weekly ritual — it lands on every member's
				calendar when they're in.
			</p>
		{/if}
	</section>

	<Separator />

	<!-- Danger zone -->
	<section>
		{#if isOwner}
			<Button
				variant="ghost"
				class="gap-1.5 text-destructive"
				onclick={() => (confirmDeleteOpen = true)}
			>
				<Trash2 class="size-4" /> Delete circle
			</Button>
		{:else}
			<Button
				variant="ghost"
				class="gap-1.5 text-muted-foreground"
				onclick={() => (confirmLeaveOpen = true)}
			>
				<LogOut class="size-4" /> Leave circle
			</Button>
		{/if}
	</section>
</div>

<!-- Plan a hangout -->
<Dialog.Root open={showPlan} onOpenChange={(v) => (showPlan = v)}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Plan a hangout</Dialog.Title>
			<Dialog.Description>
				When members are in, it lands on their calendars as connection time.
			</Dialog.Description>
		</Dialog.Header>
		<!-- Mounted only while open so the form is always fresh on reopen. -->
		{#if showPlan}
			<HangoutForm circleId={circle.id} suggestion={planSuggestion} onCreated={onHangoutCreated} />
		{/if}
	</Dialog.Content>
</Dialog.Root>

<!-- Destructive confirms -->
<ConfirmDialog
	bind:open={confirmDeleteOpen}
	destructive
	title="Delete this circle for everyone?"
	description={`This removes ${circle.name}, its chat, and its hangouts for every member. There's no undo.`}
	confirmLabel="Delete circle"
	cancelLabel="Keep it"
	onConfirm={() => void deleteCircle()}
/>

<ConfirmDialog
	bind:open={confirmLeaveOpen}
	destructive
	title={`Leave ${circle.name}?`}
	description="You'll stop seeing its chat and hangouts. A member can invite you back any time."
	confirmLabel="Leave circle"
	cancelLabel="Stay"
	onConfirm={() => void leave()}
/>

{#if memberToRemove}
	{@const removalTarget = memberToRemove}
	<ConfirmDialog
		bind:open={confirmRemoveOpen}
		destructive
		title={`Remove ${firstName(removalTarget.name)} from ${circle.name}?`}
		description="They'll lose access to this circle's chat and hangouts. You can invite them back any time."
		confirmLabel={`Remove ${firstName(removalTarget.name)}`}
		cancelLabel="Keep them"
		onConfirm={() => void removeMember(removalTarget.id)}
	/>
{/if}
