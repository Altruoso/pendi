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

	// Grouped rather than a flat list: the groups are the four reasons Pendi ever
	// reaches for you, so someone hunting for one toggle scans four headings
	// instead of a column of near-identical lines. Every description says what
	// actually fires and roughly how often, because "Stories: on" tells you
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
				},
				{
					key: 'rhythms',
					title: 'When a rhythm goes quiet',
					// Three sentences doing three jobs, and the middle one is the reason
					// this row can exist at all. A notification about a practice you have
					// let slip is one wrong decision away from the guilt-trip nudge
					// PRODUCT.md rejects outright, so the page says out loud what the
					// publisher actually guarantees: it waits until you are past your own
					// gap by a real margin, so somebody keeping their cadence is never
					// written to, and one weekly moment per person caps it at one a week.
					// Both promises are properties of the sender, not of this string —
					// `rhythm-notifications.service.spec.ts` pins them ("says nothing
					// about a rhythm the person is keeping", "sends nothing at any other
					// hour of the week"), which is what keeps the sentence honest.
					//
					// The last sentence is the one this row OWES the page: a second
					// rhythm switch already lives under "In Pendi" at the bottom meaning
					// something else entirely, and two similarly-named controls with no
					// word between them is how somebody switches off the wrong one.
					// "Just after you wake", never "in the morning": the sender anchors to
					// `bandOf(profile).wake`, which is the person's OWN wake time (09:00
					// only as a fallback). "Morning" would be plainly untrue for a
					// night-shift worker, and this is a row about being left alone.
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
		// Seeded at the schema default, which is the honest placeholder for the
		// same reason `chatNudges` below is: this is what the switch reads for the
		// moment before the server's prefs land, and painting a Pendi-initiated
		// category as ON before anyone consented is the retroactive enrolment a
		// `false` default exists to prevent.
		rhythms: false,
		comparisons: true,
		// A channel switch rather than a category, so it gets its own section
		// rather than a row among the groups below. Seeded at the schema default
		// rather than at a guess: this is the value on screen for the moment
		// before the server's prefs land, and showing a channel as ON before
		// anyone has consented to it is the retroactive enrolment that a `false`
		// default exists to prevent — linking a chat account is not consent to
		// be spoken to first.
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
	let webBusy = $state(false);
	let nativeBusy = $state(false);
	// Whether the stored choices came back. Kept apart from `loaded` because the
	// two say different things: `loaded` is "the page settled", this is "what you
	// are looking at is really yours". On a screen whose job is showing what may
	// reach you — and, since `chatNudges`, where a granted permission is
	// withdrawn — thirteen switches sitting at their factory positions is not a
	// neutral fallback, it is a confident wrong answer.
	let prefsFailed = $state(false);
	// Whether a prefs read is in flight, so the retry cannot be double-fired.
	let prefsBusy = $state(false);
	// The same question for the quiet-hours window, tracked separately because it
	// is a separate read that can fail on its own — and because the stakes differ.
	// `setQuietHours` takes the window WHOLE (no patch equivalent), so saving from
	// an unread page overwrites a stored window with the factory one, and
	// `quietSaved` holds that same seed so the rollback cannot recover it either.
	let quietFailed = $state(false);
	let quietBusy = $state(false);
	// How many chat accounts can actually receive a nudge, and whether we managed
	// to ask at all. `undefined` = the read has not landed; the failure is
	// tracked separately for the reason `integrations.svelte` tracks its own —
	// "none" and "couldn't check" are different facts.
	let chatLinks = $state<number | undefined>(undefined);
	let chatLinksFailed = $state(false);
	// Whether the server has a web-push key. `undefined` covers BOTH "not read
	// yet" and "the read threw" — the two are the same to anyone deciding what to
	// claim on screen, and only differ in what to offer next, which is what
	// `vapidFailed` is for. `getVapidKey()` resolving null is a real answer (web
	// push is off on this deployment) and must not be confused with either.
	let vapidKey = $state<boolean | undefined>(undefined);
	let vapidFailed = $state(false);
	let vapidBusy = $state(false);
	// Whether `refreshWebState()` managed to look. It ends in `webEnabled = !!sub`
	// after two awaits that can reject, and on rejection the flag keeps its seed —
	// so without this, a dropped request reads as a confident "off".
	// WHY the switch stopped describing reality, not just that it did. All three
	// causes are `unknown` to `enablementKnowledge`, and they need two different
	// retry ACTIONS — see `webStateNotice`.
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
	// What we actually know about this browser's push capability, rather than what
	// a falsy flag implies about it.
	const webPush = $derived(webPushCapability(notifications.webPushSupported(), vapidKey));
	const canWebPush = $derived(!isNative && webPush === 'some');
	const hour12 = $derived(isHour12());

	// Whether web push is switched ON here — an answer only once the read that
	// asks has actually landed. Capability and enablement fail separately, and
	// closing only the first left this one reading its seed as fact.
	const webTrust = $derived(settingTrust(loaded, webStateFault !== 'none'));
	const webEnablement = $derived(enablementKnowledge(webTrust, notifications.webEnabled));
	// Keyed on the FAULT, never on `webEnablement`: the in-flight window is also
	// `unknown`, and a bordered failure card that appears and vanishes on every
	// healthy load is a lie told briefly.
	const webNotice = $derived(webStateNotice(webStateFault));

	// Whether anything can actually reach the user ON THIS DEVICE. Category
	// choices below are account-wide, so this being off doesn't make them
	// pointless — it makes them silent here, which is what the note says.
	//
	// Native needs no `Knowledge`: `nativeEnabled` is seeded synchronously from
	// the stored opt-in and confirmed by each registration outcome, so there is no
	// read that can fail behind it.
	const delivery = $derived<Knowledge>(
		isNative
			? notifications.nativeEnabled
				? 'some'
				: 'none'
			: deviceDelivery(webPush, webEnablement)
	);

	// A window whose ends match holds nothing. The switch still reads "on", so
	// without saying this the screen would claim to be guarding a night it is
	// letting straight through.
	const windowEmpty = $derived(quiet.enabled && quiet.from === quiet.to);

	// The two reads, judged apart — see `notifications-view.ts`.
	const prefsTrust = $derived(settingTrust(loaded, prefsFailed));
	const quietTrust = $derived(settingTrust(loaded, quietFailed));

	/** Which face the chat-app section wears. When the prefs read failed the
	 *  stored opt-in is passed as `undefined` — genuinely UNKNOWN, not `false`:
	 *  the seed is a guess, and handing it over as an answer would hide the
	 *  switch from the very person whose permission we could not read. */
	const chatSection = $derived(
		chatNudgeSection(chatLinks, chatLinksFailed, prefsFailed ? undefined : prefs.chatNudges)
	);

	/** What is actually known about the person's links, for the sentences that
	 *  assert a fact about them. Never `chatSection`: that answers which control
	 *  to draw, and it shows a switch in states where no link exists. */
	const chatKnowledge = $derived(chatLinkKnowledge(chatLinks, chatLinksFailed));

	async function loadPrefs() {
		prefsBusy = true;
		try {
			prefs = await api.getNotificationPrefs();
			prefsFailed = false;
		} catch {
			// Deliberately NOT "keep defaults and carry on". The seed is a guess,
			// and a guess shown as fact is how somebody concludes they are opted
			// out of something they opted into.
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
			// `null` is an answer — web push is off on this deployment — so it lands
			// as a definite `false`, never as "we don't know".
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
			// The store's flag keeps whatever it had — a seed on first load — so the
			// page must remember that it is not an answer.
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
				// One key, never the blob it came from — `prefsPatch` and the tests
				// beside it carry the reasoning.
				await api.setNotificationPrefs(prefsPatch(key, value));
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
		// Never write a window we never read. Unlike the prefs patch, this PUTs the
		// window whole, so a save from an unread page replaces a real stored window
		// with the factory seed — and `quietSaved` is that same seed, so the
		// rollback below cannot bring the real one back.
		//
		// Today this is belt AND braces rather than the only belt: `quietFailed` is
		// set only in `loadQuiet`'s catch, reachable from mount or the retry button,
		// and that button renders only once trust is ALREADY `unavailable` — so
		// `ready` never reverts and the disabled controls cannot arm the timer in
		// the first place. It is kept because the cost of being wrong here is a
		// stored window that no rollback can recover, and because any future
		// re-read (a live event, a focus refresh) would create exactly the
		// transition this assumes. Reading `quietTrust` here rather than capturing
		// it is what makes that hold: the check happens when the timer FIRES.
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
			// A completed toggle IS a reading: the store set the flag from the
			// subscription it just created or removed, so an earlier fault no longer
			// leaves the value unknown.
			webStateFault = 'none';
		} catch {
			// A failed WRITE leaves the state unknown too, and this one really can
			// land halfway: `enableWebPush` subscribes the browser and only then
			// registers the device with the API, so a throw there leaves a live
			// subscription behind a flag still reading false. Same on the way out —
			// `disableWebPush` can reject at `unsubscribe()` after the server row is
			// already gone.
			//
			// Recorded as a WRITE fault, with the intent that failed, because the
			// remedy differs: re-reading here asks the browser whether a subscription
			// exists, is told yes, and turns the switch confidently on for a device
			// the server has never heard of. Only running the write again can heal
			// that.
			webStateFault = 'write';
			webStateIntent = value;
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

<!-- Not an error banner so much as a refusal to bluff: the controls it stands
     over are showing factory defaults, which is fine as a placeholder and
     ruinous as an answer. They stay disabled while it is up, so nobody acts on
     a picture we already know might be wrong. One per read, because a single
     notice covering both would vouch for whichever set nobody checked. -->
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
			<!-- Gated on the FAULT, not on `webEnablement`. The in-flight window is
			     `unknown` too, and keying the card off that painted skeleton → failure
			     card → gone on every healthy first load.

			     Each cause gets its own sentence and its own ACTION: a write that
			     landed halfway is not healed by re-reading a browser that cannot see
			     what broke — it is healed by finishing the write. -->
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
			<!-- Same rule as the zone lines: "this device can't show notifications" is
			     an ABSENCE claim, so it waits for an answer. `getVapidKey()` resolving
			     null IS one (web push is off here) and lands as `none` below; a THROWN
			     read is not, and used to be swallowed into the same falsy flag —
			     telling a capable browser it was incapable, permanently, since nothing
			     re-attempted the read. A retry, like the other two failed reads get. -->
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
			<!-- Both branches are a `none`; the CAUSE is a different axis, and the
			     remedies do not overlap. Telling a desktop Chrome user their device
			     can't do this, and offering a Home Screen install, is false twice and
			     useless a third time — the server simply has no key. -->
			<p class="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
				{notifications.webPushSupported() ? DEVICE_COPY.serverOff : DEVICE_COPY.unsupported}
			</p>
		{/if}
	</section>

	<!-- Above every switch it governs, not below them. The prefs read is what
	     fills the chat row and the categories alike, so a person looking at a
	     greyed-out control meets the reason for it before the control — and the
	     retry is reachable without scrolling past the thing it explains. -->
	{#if prefsTrust === 'unavailable'}
		{@render unavailable(
			UNAVAILABLE_COPY.prefsTitle,
			UNAVAILABLE_COPY.prefsBody,
			prefsBusy,
			() => void loadPrefs()
		)}
	{/if}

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
			<!-- No switch, and only here: nothing is connected AND nothing is stored,
			     so it would be inert in both directions. A control that does nothing
			     teaches a person the setting is broken rather than empty. -->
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
					     For someone with a chat account and no app, this is the whole
					     reason their nights are protected at all.

					     "The time zone you connected in" is a claim that a connection
					     EXISTS, so it needs a counted link — this face also covers a
					     stranded yes (nothing connected) and a failed list read
					     (nothing counted). -->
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

	<!-- Quiet hours: a window that cuts across every category below, so it sits
	     above them rather than inside one. -->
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
				<!-- `quiet.zone` comes from device rows ONLY, so it says nothing at all
				     about chat links, which carry their own zone captured at approval.
				     Three sentences for three states, and the third one renders
				     nothing: "Pendi doesn't know this account's time zone" is an
				     ABSENCE, and an absence may only be claimed from a count we
				     actually took. Asserting it from a failed or in-flight read told
				     the person the channel exists to reach — a chat account, no app —
				     that nothing was being held, while the server was holding it. -->
				{#if quiet.zone}
					<!-- Scoped to devices in its own words, which is what makes the
					     unknown case safe: it says nothing about chat either way, so it
					     stays true whether or not a link exists. Unscoped, "that follows
					     you" generalised a device clock over a channel that pins its own
					     at approval, and contradicted the chat section one screen up. -->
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

	<!-- The page's most prominent claim, so it waits for a real answer. `delivery`
	     is `none` only when BOTH halves are settled: a capability we established
	     (or its absence), and an enablement we actually read. Either read throwing
	     leaves it `unknown` and this stays quiet — two separate swallowed
	     exceptions used to surface here as one confident sentence. -->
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
			<!-- The other half of telling the two rhythm switches apart, and it only
			     renders where the thing it points at does. The category rows above
			     exist only in the server-backed branch, so on-device would read
			     "above" against nothing — and there is no push in that mode for the
			     sentence to be about anyway.

			     "The one Pendi sends you", never "the one that reaches your devices":
			     `rhythms` is not in `CHAT_NUDGE_EXCLUDED`, so it travels to a linked
			     chat app too, and naming devices alone contradicts the Chat apps
			     section on this same page ("this changes where a notice reaches you,
			     not what gets sent"). This page's model is that a category says WHAT
			     and a section says WHERE; the contrast wanted here is inside-Pendi
			     versus sent-to-you, which is a `what`. -->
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
