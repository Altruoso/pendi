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
	import {
		CHAT_NUDGE_COPY,
		DEVICE_COPY,
		type Knowledge,
		UNAVAILABLE_COPY,
		canOperate,
		chatLinkKnowledge,
		chatNudgeSection,
		deviceDelivery,
		enablementKnowledge,
		prefsPatch,
		settingTrust,
		type WebStateFault,
		webPushCapability,
		webStateNotice
	} from './notifications-view.js';

	type Row = { key: keyof NotificationPrefs; title: string; desc: string };
	type Group = { title: string; icon: typeof LucideIcon; rows: Row[] };

	// Every description says what actually fires and roughly how often: "Stories:
	// on" tells a person nothing about whether they want it.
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
					// Covers BOTH kinds of offer — to put a tracker in, and to follow along
					// without one — with no invitation in hand to tell them apart, so it
					// names neither: "watch" is wrong for a participant offer, "track" for
					// a watcher one.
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
				},
				{
					key: 'rhythms',
					title: 'When a rhythm goes quiet',
					// The two promises in the first sentence are the SENDER's, not this
					// string's — `rhythm-notifications.service.spec.ts` pins them. "Just
					// after you wake", never "in the morning": the sender anchors to
					// `bandOf(profile).wake`, the person's OWN wake time. The last
					// sentence is the one this row owes the page — a second rhythm switch
					// lives under "In Pendi" below meaning something else entirely.
					desc: 'A note when something you like coming back to has gone quiet — at most one a week, just after you wake. Keeping to your own pace never triggers one. The quiet line inside Pendi is a separate switch, under "In Pendi" below.'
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
		// Seeded at the schema default, not at a guess: this is what the switch reads
		// before the server's prefs land, and showing a Pendi-initiated category as
		// ON before anyone consented is retroactive enrolment.
		rhythms: false,
		comparisons: true,
		// A channel rather than a category, so it gets its own section below. Same
		// `false` seed rule — linking a chat account is not consent to be spoken to.
		chatNudges: false
	});
	let quiet = $state<NotificationQuietHoursState>({
		enabled: false,
		from: '22:00',
		to: '07:00',
		zone: null
	});
	// The last window the server confirmed. Rollback restores THIS rather than the
	// pre-click value, because the time fields debounce: by the time a save fails,
	// "the previous value" is three wheel clicks ago.
	let quietSaved = $state<NotificationQuietHoursState>({
		enabled: false,
		from: '22:00',
		to: '07:00',
		zone: null
	});
	let loaded = $state(false);
	let webBusy = $state(false);
	let nativeBusy = $state(false);
	// Four reads back this screen, each judged apart (`settingTrust`): a value that
	// never landed is not an answer, and thirteen switches sitting at their factory
	// positions is a confident wrong one.
	let prefsFailed = $state(false);
	let prefsBusy = $state(false);
	// Higher stakes than the other three: `setQuietHours` takes the window WHOLE, so
	// a save from an unread page overwrites a stored window with the factory seed —
	// which `quietSaved` also holds, so the rollback cannot recover it either.
	let quietFailed = $state(false);
	let quietBusy = $state(false);
	// `undefined` = not read yet. "None" and "couldn't check" are different facts.
	let chatLinks = $state<number | undefined>(undefined);
	let chatLinksFailed = $state(false);
	// `undefined` covers BOTH "not read yet" and "the read threw". `getVapidKey()`
	// resolving null is a real answer — web push is off on this deployment — and
	// must not be confused with either.
	let vapidKey = $state<boolean | undefined>(undefined);
	let vapidFailed = $state(false);
	let vapidBusy = $state(false);
	// WHY the read could not be made, not just that it failed: all three causes are
	// `unknown` to `enablementKnowledge` but need two different retry ACTIONS.
	let webStateFault = $state<WebStateFault>('none');
	let webStateBusy = $state(false);
	// What a failed write was trying to do, so the retry can attempt THAT again
	// rather than re-reading a browser that cannot see what broke.
	let webStateIntent = $state(false);

	const serverBacked = () => {
		const m = runtime.mode();
		return m === 'hosted' || m === 'self-hosted';
	};
	const onDevice = runtime.mode() === 'on-device';
	const isNative = !!runtime.notifications();
	const webPush = $derived(webPushCapability(notifications.webPushSupported(), vapidKey));
	const canWebPush = $derived(!isNative && webPush === 'some');
	const hour12 = $derived(isHour12());

	// Capability and enablement fail separately.
	const webTrust = $derived(settingTrust(loaded, webStateFault !== 'none'));
	const webEnablement = $derived(enablementKnowledge(webTrust, notifications.webEnabled));
	// Keyed on the FAULT, never on `webEnablement`: the in-flight window is also
	// `unknown`, and a bordered failure card that appears and vanishes on every
	// healthy load is a lie told briefly.
	const webNotice = $derived(webStateNotice(webStateFault));

	// Native needs no `Knowledge`: `nativeEnabled` is seeded synchronously from the
	// stored opt-in and confirmed by each registration outcome.
	const delivery = $derived<Knowledge>(
		isNative
			? notifications.nativeEnabled
				? 'some'
				: 'none'
			: deviceDelivery(webPush, webEnablement)
	);

	const windowEmpty = $derived(quiet.enabled && quiet.from === quiet.to);

	const prefsTrust = $derived(settingTrust(loaded, prefsFailed));
	const quietTrust = $derived(settingTrust(loaded, quietFailed));

	/** A failed prefs read passes the stored opt-in as `undefined`, not `false`:
	 *  handing the seed over as an answer would hide the switch from the very
	 *  person whose permission could not be read. */
	const chatSection = $derived(
		chatNudgeSection(chatLinks, chatLinksFailed, prefsFailed ? undefined : prefs.chatNudges)
	);

	/** For the sentences that assert a fact about the person's links. Never
	 *  `chatSection`, which answers which control to draw and shows a switch in
	 *  states where no link exists. */
	const chatKnowledge = $derived(chatLinkKnowledge(chatLinks, chatLinksFailed));

	async function loadPrefs() {
		prefsBusy = true;
		try {
			prefs = await api.getNotificationPrefs();
			prefsFailed = false;
		} catch {
			prefsFailed = true;
		} finally {
			prefsBusy = false;
		}
	}

	async function loadQuiet() {
		quietBusy = true;
		try {
			quiet = await api.getQuietHours();
			quietSaved = quiet;
			quietFailed = false;
		} catch {
			quietFailed = true;
		} finally {
			quietBusy = false;
		}
	}

	async function loadVapid() {
		vapidBusy = true;
		try {
			vapidKey = !!(await api.getVapidKey());
			vapidFailed = false;
		} catch {
			vapidKey = undefined;
			vapidFailed = true;
		} finally {
			vapidBusy = false;
		}
	}

	async function loadWebState() {
		webStateBusy = true;
		try {
			await notifications.refreshWebState();
			webStateFault = 'none';
		} catch {
			webStateFault = 'read';
		} finally {
			webStateBusy = false;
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
		await loadQuiet();
		await loadVapid();
		await loadWebState();
		loaded = true;
	});

	// One chain, because the quiet-hours field debounces and two of those in flight
	// would land out of order.
	let saves: Promise<unknown> = Promise.resolve();
	function enqueue(task: () => Promise<void>): void {
		saves = saves.then(task, task);
	}

	function toggle(key: keyof NotificationPrefs, value: boolean) {
		const prev = prefs[key];
		prefs = { ...prefs, [key]: value };
		enqueue(async () => {
			try {
				// One key, never the blob it came from — see `prefsPatch`.
				await api.setNotificationPrefs(prefsPatch(key, value));
			} catch {
				prefs = { ...prefs, [key]: prev };
				toast.error("Couldn't save that. Try again.");
			}
		});
	}

	function commitQuiet() {
		// Never write a window we never read. Unlike the prefs patch this PUTs the
		// window WHOLE, so a save from an unread page replaces a stored window with
		// the factory seed — and `quietSaved` is that same seed, so the rollback
		// below cannot bring the real one back. Today's UI cannot reach that state;
		// the guard is kept for any future re-read (a live event, a focus refresh),
		// and reading `quietTrust` here rather than capturing it is what would make
		// it hold — the check happens when the debounce timer FIRES.
		if (!canOperate(quietTrust)) return;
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

	/** Commits at once: nobody flips a toggle twice a second. */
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
			// A completed toggle IS a reading.
			webStateFault = 'none';
		} catch {
			// A write can land halfway: `enableWebPush` subscribes the browser and only
			// then registers the device with the API. Recorded as a WRITE fault, with
			// the intent that failed, because re-reading would ask the browser whether
			// a subscription exists, be told yes, and turn the switch confidently on
			// for a device the server has never heard of.
			webStateFault = 'write';
			webStateIntent = value;
			toast.error('Could not update notifications.');
		} finally {
			webBusy = false;
		}
	}

	// A denied prompt, or turned off in system settings.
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

<!-- One per read: a single notice covering two would vouch for whichever set
     nobody checked. -->
{#snippet unavailable(
	title: string,
	body: string,
	busy: boolean,
	retry: () => void,
	margin: string = 'mb-8'
)}
	<div class="{margin} space-y-3 rounded-xl border border-dashed p-4">
		<div>
			<p class="font-medium">{title}</p>
			<p class="mt-1 text-sm text-muted-foreground">{body}</p>
		</div>
		<Button variant="outline" class="h-9" disabled={busy} onclick={retry}>
			{busy ? 'Checking…' : UNAVAILABLE_COPY.retry}
		</Button>
	</div>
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
	<!-- The master tap: a category switch below can only matter once something is
	     allowed through here. -->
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
			<!-- Gated on the FAULT, not on `webEnablement`: the in-flight window is
			     `unknown` too, so keying off that paints skeleton → failure card → gone
			     on every healthy first load. A write that landed halfway is not healed by
			     re-reading a browser that cannot see what broke. -->
			{#if webNotice}
				{@render unavailable(
					webNotice.title,
					webNotice.body,
					webNotice.retry === 'write' ? webBusy : webStateBusy,
					webNotice.retry === 'write'
						? () => void toggleWeb(webStateIntent)
						: () => void loadWebState(),
					''
				)}
			{/if}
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
					disabled={webBusy || webEnablement === 'unknown'}
					onCheckedChange={(v) => toggleWeb(v === true)}
				/>
			</label>
		{:else if webPush === 'unknown'}
			<!-- "This device can't show notifications" is an ABSENCE claim, so it waits
			     for an answer. `getVapidKey()` resolving null IS one and lands as
			     `none` below; a THROWN read is not, and gets a retry. -->
			{#if vapidFailed}
				{@render unavailable(
					UNAVAILABLE_COPY.deviceTitle,
					UNAVAILABLE_COPY.deviceBody,
					vapidBusy,
					() => void loadVapid(),
					''
				)}
			{:else}
				<div class="h-16 animate-pulse rounded-xl bg-muted"></div>
			{/if}
		{:else}
			<!-- Both branches are a `none`, but the CAUSE is a different axis: telling
			     a desktop Chrome user their device can't do this is false when the
			     server simply has no key. -->
			<p class="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
				{notifications.webPushSupported() ? DEVICE_COPY.serverOff : DEVICE_COPY.unsupported}
			</p>
		{/if}
	</section>

	<!-- Above every switch it governs, so the reason for a greyed-out control is met
	     before the control. -->
	{#if prefsTrust === 'unavailable'}
		{@render unavailable(
			UNAVAILABLE_COPY.prefsTitle,
			UNAVAILABLE_COPY.prefsBody,
			prefsBusy,
			() => void loadPrefs()
		)}
	{/if}

	<!-- A channel, like the device above, and the ONLY place this permission can be
	     withdrawn: Settings › Integrations disconnects the account entirely, which
	     is quitting the room to avoid a conversation. -->
	<section class="mb-8 space-y-3">
		{@render groupHeading(CHAT_NUDGE_COPY.heading, MessagesSquare)}
		{#if chatSection === 'loading'}
			<div class="h-16 animate-pulse rounded-xl bg-muted"></div>
		{:else if chatSection === 'unlinked'}
			<!-- No switch, and only here: nothing is connected AND nothing is stored,
			     so it would be inert in both directions. -->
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
					<!-- Only the WINDOW is shared with the device path; the clock is not.
					     "The time zone you connected in" claims a connection EXISTS, so it
					     needs a counted link — this face also covers a stranded yes and a
					     failed list read. -->
					{#if chatKnowledge === 'some'}
						<p class="mt-1 text-sm text-muted-foreground">{CHAT_NUDGE_COPY.clockNote}</p>
					{/if}
					{#if chatSection === 'switch-unlinked'}
						<!-- A stored yes with nothing connected. The switch stays, because
						     turning it OFF is a real act even when turning it on is not. -->
						<p class="mt-1 text-sm text-muted-foreground">{CHAT_NUDGE_COPY.strandedNote}</p>
					{/if}
				</div>
				<Switch
					checked={prefs.chatNudges}
					disabled={!canOperate(prefsTrust)}
					onCheckedChange={(v) => toggle('chatNudges', v === true)}
				/>
			</label>
		{/if}
	</section>

	{#if quietTrust === 'unavailable'}
		{@render unavailable(
			UNAVAILABLE_COPY.quietTitle,
			UNAVAILABLE_COPY.quietBody,
			quietBusy,
			() => void loadQuiet()
		)}
	{/if}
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
					disabled={!canOperate(quietTrust)}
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
							disabled={!canOperate(quietTrust)}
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
							disabled={!canOperate(quietTrust)}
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
				<!-- `quiet.zone` comes from device rows ONLY and says nothing about chat
				     links, which carry their own zone captured at approval. The unknown
				     state renders nothing: "Pendi doesn't know this account's time zone"
				     is an ABSENCE, claimable only from a count actually taken. -->
				{#if quiet.zone}
					<!-- Scoped to devices in its own words, so it stays true whether or not
					     a chat link exists. -->
					<p class="mt-2 text-sm text-muted-foreground">
						On your devices these times are read in {quiet.zone}, from the one you used most
						recently — open Pendi somewhere else and that follows you.
					</p>
					{#if chatKnowledge === 'some'}
						<p class="mt-2 text-sm text-muted-foreground">{CHAT_NUDGE_COPY.zoneSplitNote}</p>
					{/if}
				{:else if chatKnowledge === 'some'}
					<p class="mt-2 text-sm text-muted-foreground">
						No device has told Pendi its time zone yet, so nothing is held on one. Your chat apps
						still follow the zone you connected in.
					</p>
				{:else if chatKnowledge === 'none'}
					<p class="mt-2 text-sm text-muted-foreground">
						Pendi doesn't know this account's time zone yet, so nothing is being held. Turn on
						notifications on a device and its clock becomes the one these times follow.
					</p>
				{/if}
			{/if}
		</div>
	</section>

	<!-- `delivery` is `none` only once BOTH a capability and an enablement have been
	     read; either read throwing leaves it `unknown` and this quiet. -->
	{#if loaded && delivery === 'none'}
		<p class="mb-8 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
			Notifications are off for this device, so nothing below reaches you here. These choices are
			saved to your account, so they apply everywhere you do turn them on.
		</p>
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
				has gone quiet. Snoozable any day; track these under Life → You.
			</p>
			<!-- The other half of telling the two rhythm switches apart, gated because
			     the category rows above exist only in the server-backed branch. "The
			     one Pendi sends you", never "the one that reaches your devices":
			     `rhythms` is not in `CHAT_NUDGE_EXCLUDED`, so it travels to a linked
			     chat app too. -->
			{#if serverBacked()}
				<p class="mt-1 text-sm text-muted-foreground">
					This one stays inside Pendi. "When a rhythm goes quiet" above is the one Pendi sends you.
				</p>
			{/if}
		</div>
		<Switch
			checked={appPrefs.current.rhythmNudge}
			onCheckedChange={(v) => appPrefs.set('rhythmNudge', v === true)}
		/>
	</label>
</section>
