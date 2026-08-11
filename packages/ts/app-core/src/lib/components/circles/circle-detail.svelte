<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { Circle, Hangout, MutualFreeWindow, Weekday } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import Loader from '@pendi/ui/loader';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import { Separator } from '@pendi/ui/separator';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import * as Tabs from '@pendi/ui/tabs';
	import { UserPlus, CalendarHeart, Clock, LogOut, Trash2, X, Upload } from '@lucide/svelte';
	import { getLocalTimeZone, parseDate } from '@internationalized/date';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { SOCIAL_FALLBACK } from '$lib/social-copy.js';
	import { onLive } from '$lib/live.js';
	import { localDateStr } from '$lib/local-date.js';
	import AvatarChip from './avatar-chip.svelte';
	import AvailabilityGantt from './availability-gantt.svelte';
	import OpenHoursNote from './open-hours-note.svelte';
	import CircleAvatar from './circle-avatar.svelte';
	import MemberPicker from './member-picker.svelte';
	import HangoutForm from './hangout-form.svelte';
	import HangoutRow from './hangout-row.svelte';
	import ComparisonsSection from '$lib/components/comparisons/comparisons-section.svelte';
	import WatchingTogetherSection from '$lib/components/media-comparisons/watching-together-section.svelte';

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
	let hangouts = $state<Hangout[]>([]);
	let showPlan = $state(false);
	let planSuggestion = $state<MutualFreeWindow | undefined>(undefined);

	// Destructive actions confirm before they run (they can't be undone).
	let confirmDeleteOpen = $state(false);
	let confirmLeaveOpen = $state(false);
	let confirmRemoveOpen = $state(false);
	let memberToRemove = $state<{ id: string; name: string } | null>(null);

	const isOwner = $derived(circle.role === 'owner');

	// The hand-drawn availability graph: me from the member list (a PublicUser),
	// bumped to refetch whenever a member redraws.
	const meUser = $derived(circle.members.find((m) => m.user.id === currentUserId)?.user ?? null);
	let ganttVersion = $state(0);
	// Don't suggest people who are already members or already invited.
	const alreadyHere = $derived([
		...circle.members.map((m) => m.user.email),
		...circle.pendingInvites.map((p) => p.email)
	]);
	const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;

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

	// Planned hangouts overlaid on the availability matrix, expanded to concrete
	// dates. Weekly rituals have no flat date, so each of their weekdays expands
	// over [today - 28 days, today + 56 days] — the matrix pages 3 days at a
	// time, so that window comfortably covers realistic browsing either way.
	const WEEKDAY_BY_GETDAY: Weekday[] = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
	/** startLocal + durationMin as HH:MM, capped at 23:59 (never wraps past midnight). */
	const endClock = (startLocal: string, durationMin: number) => {
		const [h, m] = startLocal.split(':').map(Number);
		const total = Math.min(h * 60 + m + durationMin, 23 * 60 + 59);
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
	};
	const hangoutEvents = $derived.by(() => {
		const events: { date: string; start: string; end: string; label: string }[] = [];
		const today = parseDate(localDateStr());
		const tz = getLocalTimeZone();
		for (const h of upcomingHangouts) {
			const end = endClock(h.startLocal, h.durationMin);
			if (h.recurrence.kind === 'once') {
				events.push({ date: h.recurrence.date, start: h.startLocal, end, label: h.title });
			} else {
				const days = new Set(h.recurrence.days);
				for (let offset = -28; offset <= 56; offset++) {
					const d = today.add({ days: offset });
					const date = d.toString();
					// The server only materializes the ritual from its anchor date on —
					// never paint it onto days before it existed.
					if (date < h.recurrence.anchorDate) continue;
					if (!days.has(WEEKDAY_BY_GETDAY[d.toDate(tz).getDay()])) continue;
					events.push({ date, start: h.startLocal, end, label: h.title });
				}
			}
		}
		return events;
	});

	// Live: when anything in THIS circle changes (a member joins/leaves, a
	// hangout, a sharing toggle), reload hangouts — the matrix overlay follows.
	// The parent refreshes the circle object (members/invites) via onChanged.
	const liveUnsubs = [
		onLive('circle.changed', (ev) => {
			if (ev.circleId !== circle.id) return;
			void loadHangouts();
			// A membership or sharing change: refresh the wire (badges + members)
			// and the matrix's computed free layer (who shares may have flipped).
			onChanged();
			ganttVersion++;
		}),
		// A member reorganized their open hours / schedule (or redrew a mark) —
		// refetch the matrix if they're in this circle.
		onLive('availability.changed', (ev) => {
			if (!circle.members.some((m) => m.user.id === ev.userId)) return;
			ganttVersion++;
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
			if (n('throttled')) parts.push(`${n('throttled')} emailed recently, try later`);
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
			// The API's own "Image must be 2 MB or smaller" is exactly the reason
			// worth reading here, and it survives; a 5xx or a presign route error
			// does not, and the sentence below takes its place.
			toast.error(errorMessage(err, SOCIAL_FALLBACK.circlePhoto));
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
							<Loader size="sm" />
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
						<p class="flex items-center gap-1.5 truncate text-sm font-medium">
							<span class="truncate">
								{m.user.name}{m.user.id === currentUserId ? ' (you)' : ''}
							</span>
							{#if m.sharesAvailability}
								<!-- The open-hours grant, worn in the open: this person's free
								     time is comparable, no guessing from an empty matrix. -->
								<span
									class="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
									title="Shares their free time with this circle"
								>
									<Clock class="size-2.5" />
									<span class="sr-only">Shares their free time with this circle</span>
									free time
								</span>
							{/if}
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
						<p class="text-xs text-muted-foreground">Invited, waiting on them</p>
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
	<section class="space-y-2">
		<div class="flex items-center gap-2">
			<Switch id="circle-share-{circle.id}" checked={share} onCheckedChange={toggleShare} />
			<Label for="circle-share-{circle.id}" class="text-sm"
				>Share my free time with this circle</Label
			>
		</div>
		{#if share}
			<OpenHoursNote class="pl-10" />
		{/if}
	</section>

	<Separator />

	{#if meUser}
		<!-- The hand-drawn availability graph: every member's manual marks. -->
		<section class="space-y-3">
			<h3 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				When people are free
			</h3>
			<AvailabilityGantt
				me={meUser}
				others={circle.members.map((m) => m.user)}
				version={ganttVersion}
				events={hangoutEvents}
				load={(from, days) => api.getAvailabilityMarks({ circle: circle.id }, from, days)}
				loadFree={(from, days) => api.getAvailabilityFree({ circle: circle.id }, from, days)}
				save={(m) => api.saveAvailabilityMark(m)}
				remove={(markId) => api.deleteAvailabilityMarkById(markId)}
				clear={(date) => api.deleteAvailabilityMark(date)}
			/>
		</section>

		<Separator />
	{/if}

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
							Nothing coming up. Plan a one-time meetup or a weekly ritual. It lands on every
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
							No past hangouts yet. Once a one-time hangout's date passes, it lands here.
						</p>
					{/if}
				</Tabs.Content>
			</Tabs.Root>
		{:else}
			<p class="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
				No hangouts yet. Plan a one-time meetup or a weekly ritual. It lands on every member's
				calendar when they're in.
			</p>
		{/if}
	</section>

	<Separator />

	<!-- Tracking together: metrics this circle agreed to follow side by side.
	     Every participant puts in ONE tracker of their own; a member can also be
	     invited to simply watch, which is a whole way to be in it and not a half
	     one. A member who hasn't answered yet is simply not in it yet. -->
	<section class="space-y-2">
		<h3 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
			Tracking together
		</h3>
		<ComparisonsSection
			scope="circle"
			audienceId={circle.id}
			audienceLabel={circle.name}
			{currentUserId}
		/>
	</section>

	<Separator />

	<!-- Watching together: ONE title the circle is following side by side. A
	     sibling of the section above, not a fold into it — that one compares a
	     metric each member picked for themselves, this one follows a single
	     title everybody has a copy of, and it covers a position past your own
	     until you ask to see it. -->
	<section class="space-y-2">
		<h3 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
			Watching together
		</h3>
		<WatchingTogetherSection
			scope="circle"
			audienceId={circle.id}
			audienceLabel={circle.name}
			{currentUserId}
		/>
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

<!-- Plan a hangout — a form, so it gets the platform-aware shell (AI.md). -->
<ResponsiveModal
	open={showPlan}
	onOpenChange={(v) => (showPlan = v)}
	title="Plan a hangout"
	description="When members are in, it lands on their calendars as connection time."
	class="sm:max-w-md"
>
	<!-- Mounted only while open so the form is always fresh on reopen. -->
	{#if showPlan}
		<HangoutForm circleId={circle.id} suggestion={planSuggestion} onCreated={onHangoutCreated} />
	{/if}
</ResponsiveModal>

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
