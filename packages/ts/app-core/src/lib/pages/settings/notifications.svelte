<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import {
		BellRing,
		Bookmark,
		CalendarCheck,
		CreditCard,
		MessagesSquare,
		Moon,
		Sparkles,
		Sunrise,
		Users,
		type Icon as LucideIcon
	} from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import TimeField from '@pendi/ui/time-field';
	import { toast } from 'svelte-sonner';
	import type { NotificationPrefs, NotificationQuietHoursState } from '@pendi/types';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { notifications } from '$lib/notifications.svelte.js';
	import { prefs as appPrefs } from '$lib/prefs.svelte.js';
	import { isHour12 } from '$lib/time-format.js';
	import { CHAT_NUDGE_COPY, chatNudgeSection } from './chat-nudges.js';

	type Row = { key: keyof NotificationPrefs; title: string; desc: string };
	type Group = { title: string; icon: typeof LucideIcon; rows: Row[] };

	// Grouped rather than a flat list of eleven switches: the groups are the four
	// reasons Pendi ever reaches for you, so someone hunting for one toggle scans
	// four headings instead of eleven near-identical lines. Every description says
	// what actually fires and roughly how often, because "Stories: on" tells you
	// nothing about whether you want it.
	const GROUPS: Group[] = [
		{
			title: 'People',
			icon: Users,
			rows: [
				{
					key: 'messages',
					title: 'Direct messages',
					desc: 'Each time a friend messages you directly.'
				},
				{
					key: 'circleMessages',
					title: 'Circle messages',
					desc: 'Messages in circles you belong to. In a lively circle this is the busiest thing Pendi sends.'
				},
				{
					key: 'friendRequests',
					title: 'Friend requests',
					desc: 'When someone asks to connect, and when someone accepts you. Rare.'
				},
				{
					key: 'circleInvites',
					title: 'Circle invites',
					desc: "When you're invited into a circle. Rare."
				},
				{
					key: 'comparisons',
					title: 'Shared trackers',
					// Covers BOTH kinds of offer — to put a tracker in, and to follow
					// along without one — and this row has no invitation in hand to tell
					// them apart. So it names neither: "watch" would be wrong for the
					// participant offers that are most of them, "track" wrong for the
					// watcher offers. The row's own title is the honest word.
					desc: 'When someone invites you into a shared tracker, and when someone answers. Rare.'
				},
				{
					key: 'stories',
					title: 'Stories',
					desc: 'When a friend posts a story. A few a day at most.'
				}
			]
		},
		{
			title: 'Plans and projects',
			icon: CalendarCheck,
			rows: [
				{
					key: 'planTogether',
					title: 'Plans made together',
					desc: 'A meetup proposed, an answer to one of yours, or an RSVP landing. Only when someone acts on a plan you share.'
				},
				{
					key: 'projects',
					title: 'Shared projects',
					desc: 'An invite, a handoff answered, or a step finished by someone else.'
				}
			]
		},
		{
			title: 'Your day',
			icon: Sunrise,
			rows: [
				{
					key: 'reminders',
					title: 'Your reminders',
					desc: 'The reminders you set, at the moment you asked for them. Quiet hours never hold these back.'
				},
				{
					key: 'planBlocks',
					title: 'Block start times',
					desc: "A nudge as a block on today's plan begins. Also needs turning on for the block itself, so nothing nags by default. Quiet hours never hold these back, since you picked the block and the lead time."
				},
				{
					key: 'dayBrief',
					title: 'Morning brief',
					desc: 'One note each morning, once your day has taken shape.'
				}
			]
		},
		{
			title: 'Things you follow',
			icon: Bookmark,
			rows: [
				{
					key: 'mediaReleases',
					title: 'New releases',
					desc: 'A single daily roll-up when titles you track have something new. Never more than one a day.'
				}
			]
		}
	];

	let prefs = $state<NotificationPrefs>({
		messages: true,
		circleMessages: true,
		friendRequests: true,
		circleInvites: true,
		stories: true,
		projects: true,
		planTogether: true,
		reminders: true,
		planBlocks: false,
		dayBrief: false,
		mediaReleases: false,
		comparisons: true,
		// A channel switch rather than a category, so it gets its own section
		// rather than a row among the groups below — seeded at the schema default,
		// which is OFF because linking a chat account is not consent to be spoken
		// to first.
		chatNudges: false
	});
	let quiet = $state<NotificationQuietHoursState>({
		enabled: false,
		from: '22:00',
		to: '07:00',
		zone: null
	});
	// The last window the server confirmed. Rollback restores THIS rather than a
	// value captured at click time, because the time fields debounce: by the time
	// a save fails, "the previous value" from three wheel clicks ago is not where
	// the user should land.
	let quietSaved = $state<NotificationQuietHoursState>({
		enabled: false,
		from: '22:00',
		to: '07:00',
		zone: null
	});
	let loaded = $state(false);
	let vapidAvailable = $state(false);
	let webBusy = $state(false);
	let nativeBusy = $state(false);
	// Whether the stored choices came back. Kept apart from `loaded` because the
	// two say different things: `loaded` is "the page settled", this is "what you
	// are looking at is really yours". On a screen whose job is showing what may
	// reach you — and, since `chatNudges`, where a granted permission is
	// withdrawn — thirteen switches sitting at their factory positions is not a
	// neutral fallback, it is a confident wrong answer.
	let prefsFailed = $state(false);
	// How many chat accounts can actually receive a nudge, and whether we managed
	// to ask at all. `undefined` = the read has not landed; the failure is
	// tracked separately for the reason `integrations.svelte` tracks its own —
	// "none" and "couldn't check" are different facts.
	let chatLinks = $state<number | undefined>(undefined);
	let chatLinksFailed = $state(false);

	const serverBacked = () => {
		const m = runtime.mode();
		return m === 'hosted' || m === 'self-hosted';
	};
	const onDevice = runtime.mode() === 'on-device';
	const isNative = !!runtime.notifications();
	const canWebPush = $derived(!isNative && notifications.webPushSupported() && vapidAvailable);
	const hour12 = $derived(isHour12());

	// Whether anything can actually reach the user ON THIS DEVICE. Category
	// choices below are account-wide, so this being off doesn't make them
	// pointless — it makes them silent here, which is what the note says.
	const deliveryOn = $derived(
		isNative ? notifications.nativeEnabled : canWebPush ? notifications.webEnabled : false
	);

	// A window whose ends match holds nothing. The switch still reads "on", so
	// without saying this the screen would claim to be guarding a night it is
	// letting straight through.
	const windowEmpty = $derived(quiet.enabled && quiet.from === quiet.to);

	/** Which face the chat-app section wears — see `chat-nudges.ts`. */
	const chatSection = $derived(chatNudgeSection(chatLinks, chatLinksFailed));

	async function loadPrefs() {
		try {
			prefs = await api.getNotificationPrefs();
			prefsFailed = false;
		} catch {
			// Deliberately NOT "keep defaults and carry on". The seed is a guess,
			// and a guess shown as fact is how somebody concludes they are opted
			// out of something they opted into.
			prefsFailed = true;
		}
	}

	async function loadChatLinks() {
		try {
			chatLinks = (await api.listIntegrations()).length;
			chatLinksFailed = false;
		} catch {
			chatLinksFailed = true;
		}
	}

	onMount(async () => {
		if (!serverBacked()) {
			loaded = true;
			return;
		}
		await loadPrefs();
		void loadChatLinks();
		try {
			quiet = await api.getQuietHours();
			quietSaved = quiet;
		} catch {
			/* keep defaults */
		}
		try {
			vapidAvailable = !!(await api.getVapidKey());
		} catch {
			/* web push stays hidden */
		}
		await notifications.refreshWebState().catch(() => {});
		loaded = true;
	});

	// Writes still go through one chain, because the quiet-hours field debounces
	// and two of those in flight at once would land out of order.
	let saves: Promise<unknown> = Promise.resolve();
	function enqueue(task: () => Promise<void>): void {
		saves = saves.then(task, task);
	}

	function toggle(key: keyof NotificationPrefs, value: boolean) {
		const prev = prefs[key];
		prefs = { ...prefs, [key]: value };
		enqueue(async () => {
			try {
				// ONE key, not the whole blob. `setNotificationPrefs` is a patch in a
				// PUT's clothing — it merges what it receives and leaves the rest
				// stored — so sending only what moved is both correct and the fix for
				// a real way to lose data: when the initial GET fails, `prefs` is the
				// factory seed, and a whole-blob save would write those thirteen
				// guesses over thirteen real answers on the strength of one click.
				// `chatNudges` is the sharpest case, since silently rewriting it to
				// false revokes a permission the person granted and never told them.
				//
				// Sending the click's OWN key and value (rather than the state as it
				// stands when the turn comes) is what the delta makes safe: two flips
				// of different keys are now independent patches that cannot overwrite
				// each other, and two flips of the same key still land in click order.
				await api.setNotificationPrefs({ [key]: value });
			} catch {
				// Put the switch back where it really is — a failed save must not
				// leave the flipped state on screen.
				prefs = { ...prefs, [key]: prev };
				toast.error("Couldn't save that. Try again.");
			}
		});
	}

	/** Same optimistic-with-rollback contract as the category switches, rolling
	 *  back to the last CONFIRMED window rather than the pre-click value. */
	function commitQuiet() {
		enqueue(async () => {
			const sent = $state.snapshot(quiet);
			try {
				quiet = await api.setQuietHours(sent);
				quietSaved = quiet;
			} catch {
				quiet = quietSaved;
				toast.error("Couldn't save that. Try again.");
			}
		});
	}

	/** The switch commits at once; nobody flips a toggle twice a second. */
	function setQuietEnabled(enabled: boolean) {
		quiet = { ...quiet, enabled };
		commitQuiet();
	}

	// A time wheel fires on every click, so the fields debounce: one save for a
	// scroll from 22:00 to 23:30, not eighteen.
	let quietTimer: ReturnType<typeof setTimeout> | undefined;
	function setQuietTime(field: 'from' | 'to', value: string) {
		quiet = { ...quiet, [field]: value };
		clearTimeout(quietTimer);
		quietTimer = setTimeout(commitQuiet, 500);
	}

	async function toggleWeb(value: boolean) {
		webBusy = true;
		try {
			if (value) {
				const ok = await notifications.enableWebPush();
				if (!ok) toast.error('Could not enable notifications in this browser.');
			} else {
				await notifications.disableWebPush();
			}
		} catch {
			toast.error('Could not update notifications.');
		} finally {
			webBusy = false;
		}
	}

	// The OS declined the last attempt (denied prompt, or turned off in system
	// settings) — drives the quiet guidance line under the switch.
	let nativeDenied = $state(false);

	async function toggleNative(value: boolean) {
		nativeBusy = true;
		try {
			if (value) {
				const outcome = await notifications.enableNativePush();
				if (outcome === 'registered') {
					nativeDenied = false;
					toast.success('Notifications are on for this device.');
				} else if (outcome === 'denied') {
					nativeDenied = true;
				} else {
					toast.error("Couldn't turn on notifications right now. Try again.");
				}
			} else {
				await notifications.disableNativePush();
				nativeDenied = false;
			}
		} finally {
			nativeBusy = false;
		}
	}
</script>

{#snippet groupHeading(title: string, Icon: typeof LucideIcon)}
	<h2
		class="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase"
	>
		<Icon class="size-4 text-primary" />
		{title}
	</h2>
{/snippet}

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Notifications</h1>
	<p class="text-sm text-muted-foreground">
		{onDevice
			? 'The gentle reminders and nudges Pendi keeps for you, right on this device.'
			: 'Everything Pendi might send you, and when it stays quiet.'}
	</p>
</header>

{#if !serverBacked()}
	<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
		Push notifications need a Pendi server. In on-device mode, Pendi stays quietly with you and your
		nudges live right here.
	</p>
{:else}
	<!-- This device first: it's the master tap. A category switch below can only
	     matter once something is allowed through here. -->
	<section class="mb-8 space-y-3">
		{@render groupHeading('This device', BellRing)}
		{#if isNative}
			<label
				class="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
			>
				<div class="min-w-0">
					<p class="font-medium">Push notifications</p>
					<p class="text-sm text-muted-foreground">
						Get notified on this device even when Pendi is closed.
					</p>
					{#if nativeDenied}
						<p class="mt-1 text-sm text-muted-foreground">
							Notifications are turned off in your device's system settings. Turn them on there,
							then try again here.
						</p>
					{/if}
				</div>
				<Switch
					checked={notifications.nativeEnabled}
					disabled={nativeBusy}
					onCheckedChange={(v) => toggleNative(v === true)}
				/>
			</label>
		{:else if canWebPush}
			<label
				class="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
			>
				<div class="min-w-0">
					<p class="font-medium">Notifications in this browser</p>
					<p class="text-sm text-muted-foreground">
						Show notifications even when this tab isn't focused.
					</p>
				</div>
				<Switch
					checked={notifications.webEnabled}
					disabled={webBusy}
					onCheckedChange={(v) => toggleWeb(v === true)}
				/>
			</label>
		{:else}
			<p class="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
				This device can't show Pendi notifications. On iPhone, add Pendi to your Home Screen first.
			</p>
		{/if}
	</section>

	<!-- The second place a notice can land, so it sits beside the first rather
	     than among the categories it qualifies: this is a channel, like the device
	     above, and quiet hours below cuts across both. It is also the ONLY place
	     this permission can be withdrawn — a chat account can be disconnected
	     entirely from Settings › Integrations, but that is quitting the room to
	     avoid a conversation. -->
	<section class="mb-8 space-y-3">
		{@render groupHeading(CHAT_NUDGE_COPY.heading, MessagesSquare)}
		{#if chatSection === 'loading'}
			<div class="h-16 animate-pulse rounded-xl bg-muted"></div>
		{:else if chatSection === 'unlinked'}
			<!-- No switch: with nothing linked it would change nothing a person can
			     observe, and a control that does nothing teaches them the setting is
			     broken rather than empty. -->
			<div class="rounded-xl border border-dashed p-4">
				<p class="font-medium">{CHAT_NUDGE_COPY.unlinkedTitle}</p>
				<p class="mt-1 text-sm text-muted-foreground">{CHAT_NUDGE_COPY.unlinkedBody}</p>
				<Button variant="outline" class="mt-3 h-9" href={resolve('/settings/integrations')}>
					{CHAT_NUDGE_COPY.unlinkedAction}
				</Button>
			</div>
		{:else}
			<label
				class="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
			>
				<div class="min-w-0">
					<Label class="font-medium">{CHAT_NUDGE_COPY.title}</Label>
					<p class="text-sm text-muted-foreground">{CHAT_NUDGE_COPY.description}</p>
				</div>
				<Switch
					checked={prefs.chatNudges}
					disabled={!loaded || prefsFailed}
					onCheckedChange={(v) => toggle('chatNudges', v === true)}
				/>
			</label>
		{/if}
	</section>

	<!-- Quiet hours: a window that cuts across every category below, so it sits
	     above them rather than inside one. -->
	<section class="mb-8 space-y-3">
		{@render groupHeading('Quiet hours', Moon)}
		<div class="rounded-xl border p-4">
			<label class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div class="min-w-0">
					<Label class="font-medium">Hold notifications overnight</Label>
					<p class="text-sm text-muted-foreground">
						Nothing buzzes inside this window. Anything that arrives is waiting for you in Pendi in
						the morning.
					</p>
				</div>
				<Switch
					checked={quiet.enabled}
					disabled={!loaded}
					onCheckedChange={(v) => setQuietEnabled(v === true)}
				/>
			</label>
			{#if quiet.enabled}
				<div class="mt-4 flex flex-wrap items-end gap-3 border-t pt-4">
					<div class="min-w-32 flex-1 space-y-1.5">
						<Label for="quiet-from" class="text-sm">From</Label>
						<TimeField
							id="quiet-from"
							class="h-11 w-full"
							{hour12}
							value={quiet.from}
							disabled={!loaded}
							aria-label="Quiet hours start"
							onValueChange={(v) => setQuietTime('from', v)}
						/>
					</div>
					<div class="min-w-32 flex-1 space-y-1.5">
						<Label for="quiet-to" class="text-sm">To</Label>
						<TimeField
							id="quiet-to"
							class="h-11 w-full"
							{hour12}
							value={quiet.to}
							disabled={!loaded}
							aria-label="Quiet hours end"
							onValueChange={(v) => setQuietTime('to', v)}
						/>
					</div>
				</div>
				{#if windowEmpty}
					<p class="mt-3 text-sm font-medium text-primary">
						Start and end are the same, so this window holds nothing right now. Move one of them to
						give yourself some quiet.
					</p>
				{:else}
					<p class="mt-3 text-sm text-muted-foreground">
						Things you asked for by name still come through: reminders you set, blocks you flagged
						for a nudge, and billing notices.
					</p>
				{/if}
				{#if quiet.zone}
					<p class="mt-2 text-sm text-muted-foreground">
						Times are read in {quiet.zone}, from the device you used most recently. Open Pendi
						somewhere else and that follows you.
					</p>
				{:else}
					<p class="mt-2 text-sm text-muted-foreground">
						Pendi doesn't know this account's time zone yet, so nothing is being held. Turn on
						notifications on a device and its clock becomes the one these times follow.
					</p>
				{/if}
			{/if}
		</div>
	</section>

	<!-- Gated on `loaded`: web push resolves over several awaits, so an ungated
	     banner tells every browser user they're unreachable and then takes it back. -->
	{#if loaded && !deliveryOn}
		<p class="mb-8 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
			Notifications are off for this device, so nothing below reaches you here. These choices are
			saved to your account, so they apply everywhere you do turn them on.
		</p>
	{/if}

	<!-- Not an error banner so much as a refusal to bluff: the switches below are
	     showing factory defaults, which is only a fallback until somebody reads
	     one as their own answer. They stay disabled while this is up, so nobody
	     acts on a picture we know might be wrong. -->
	{#if prefsFailed}
		<div class="mb-8 space-y-3 rounded-xl border border-dashed p-4">
			<div>
				<p class="font-medium">Couldn't load your choices.</p>
				<p class="mt-1 text-sm text-muted-foreground">
					These switches show what Pendi does, so they're on hold rather than guessing at your
					settings. Have another go in a moment.
				</p>
			</div>
			<Button variant="outline" class="h-9" onclick={() => void loadPrefs()}>Try again</Button>
		</div>
	{/if}

	{#each GROUPS as group (group.title)}
		<section class="mb-8 space-y-3">
			{@render groupHeading(group.title, group.icon)}
			{#each group.rows as row (row.key)}
				<label
					class="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
				>
					<div class="min-w-0">
						<Label class="font-medium">{row.title}</Label>
						<p class="text-sm text-muted-foreground">{row.desc}</p>
					</div>
					<Switch
						checked={prefs[row.key]}
						disabled={!loaded || prefsFailed}
						onCheckedChange={(v) => toggle(row.key, v === true)}
					/>
				</label>
			{/each}
		</section>
	{/each}

	<!-- Shown, not hidden: a settings page that omits a channel which WILL message
	     you is lying by omission, even when there's nothing to toggle. -->
	<section class="mb-8 space-y-3">
		{@render groupHeading('Billing', CreditCard)}
		<div class="flex flex-col gap-3 rounded-xl border border-dashed p-4 sm:flex-row sm:items-start">
			<div class="min-w-0">
				<p class="font-medium">Payments and renewals</p>
				<p class="text-sm text-muted-foreground">
					A heads-up before a subscription renews, and a note if a payment fails. These stay on:
					we're required to tell you before charging you, so it isn't ours to switch off. Only sent
					if you have a paid plan.
				</p>
			</div>
		</div>
	</section>
{/if}

<!-- In-app nudges, not push: a client-side pref, so it works in every mode. -->
<section class="space-y-3">
	{@render groupHeading('In Pendi', Sparkles)}
	<label
		class="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
	>
		<div class="min-w-0">
			<Label class="font-medium">Pick-it-back-up nudges</Label>
			<p class="text-sm text-muted-foreground">
				A quiet line on Today when something you like coming back to (a hobby, a chore, a console)
				has gone quiet. Snoozable any day; track these under Goals → Rhythms.
			</p>
		</div>
		<Switch
			checked={appPrefs.current.rhythmNudge}
			onCheckedChange={(v) => appPrefs.set('rhythmNudge', v === true)}
		/>
	</label>
</section>
