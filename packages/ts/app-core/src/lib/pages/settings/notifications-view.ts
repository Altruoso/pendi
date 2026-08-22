/**
 * The decisions behind Settings › Notifications; `notifications.svelte` is their
 * markup. Same split, and the same reason, as `integrations-view.ts`: the vitest
 * config here is plugin-free, so anything worth being sure about has to be a
 * value or a function rather than a line of template.
 */
import type { NotificationPrefs, UpdateNotificationPrefsRequest } from '@pendi/types';

/**
 * The body for one flipped switch — that key, that value, nothing else.
 *
 * `setNotificationPrefs` is a patch in a PUT's clothing: it merges what it is
 * given and leaves every key it is not given alone. Sending the whole blob is a
 * way to LOSE data, not a tidiness question — when the opening GET fails the page
 * holds a full set of factory seeds, and one unrelated click would write every
 * one of them over every stored answer.
 */
export function prefsPatch(
	key: keyof NotificationPrefs,
	value: boolean
): UpdateNotificationPrefsRequest {
	return { [key]: value };
}

/**
 * Whether a group of controls may be operated yet. `unavailable` is the one that
 * earns its name: the read FAILED, so the controls are showing factory defaults,
 * which is fine as a placeholder and ruinous as an answer.
 *
 * Used twice, for two reads that can each fail alone — a banner covering one
 * while implying the other is fine vouches for controls nobody checked.
 */
export type SettingTrust = 'loading' | 'unavailable' | 'ready';

/**
 * What the page actually KNOWS about a fact it wants to talk about.
 *
 * The rule that goes with it, and it is the whole point: **assert presence only
 * on `some`, assert absence only on `none`, and render nothing on `unknown`.** A
 * sentence with no `unknown` branch is a sentence that will be wrong while a
 * fetch is in flight, and wrong forever if that fetch threw.
 */
export type Knowledge = 'unknown' | 'none' | 'some';

export function settingTrust(loaded: boolean, failed: boolean): SettingTrust {
	// Failure outranks `loaded`: the page marks itself loaded once every read has
	// been ATTEMPTED, which is not the same as every read having worked.
	if (failed) return 'unavailable';
	return loaded ? 'ready' : 'loading';
}

export function canOperate(trust: SettingTrust): boolean {
	return trust === 'ready';
}

/**
 * Whether THIS browser can be sent a web push.
 *
 * `getVapidKey()`'s two failure modes mean opposite things and a boolean
 * flattens them: it resolves `null` when the server has no key configured, a
 * real `none`, and THROWS on a fault, a real `unknown`. Collapsing them tells a
 * perfectly capable browser "This device can't show Pendi notifications", and
 * nothing re-attempts the read.
 *
 * `supported` is the browser's own sync answer and is authoritative on its own.
 * `vapidKey` is `undefined` both in flight and after a failure — the component
 * keeps those apart itself, because one deserves a retry and one a skeleton.
 */
export function webPushCapability(supported: boolean, vapidKey: boolean | undefined): Knowledge {
	if (!supported) return 'none';
	if (vapidKey === undefined) return 'unknown';
	return vapidKey ? 'some' : 'none';
}

/**
 * Whether a transport is switched ON, given how well its state is known.
 *
 * Capability and enablement fail differently, and a capable browser can sit
 * behind a rejected "is there a live subscription?" read: `refreshWebState()`
 * ends in `webEnabled = !!sub` after two awaits that can throw, and on rejection
 * the flag keeps the `false` seed. So the value only becomes an answer once its
 * own read is `ready`.
 */
export function enablementKnowledge(trust: SettingTrust, enabled: boolean): Knowledge {
	if (!canOperate(trust)) return 'unknown';
	return enabled ? 'some' : 'none';
}

/**
 * WHY the web-push switch stopped describing reality — the other axis from
 * {@link Knowledge}, which says how well a value is known and deliberately
 * nothing about how it got that way. All three of these are `unknown`, and they
 * want two different ACTIONS.
 *
 * - `none` — no fault, INCLUDING the in-flight window before the first read: a
 *   bordered failure card that appears and vanishes on every healthy load is a
 *   lie told briefly.
 * - `read` — `refreshWebState()` threw; the switch is showing a default.
 * - `write` — a toggle threw partway. The value on screen WAS read correctly;
 *   what is wrong is the world, not our knowledge of it.
 */
export type WebStateFault = 'none' | 'read' | 'write';

export type WebStateRetry = 'read' | 'write';

/**
 * What to show for a fault, and what its button must do.
 *
 * **The action is the load-bearing half.** `enableWebPush` subscribes the browser
 * and only THEN registers the device with the API, so a throw at that second step
 * leaves a live subscription with no server row. Re-running the READ there asks
 * the browser "is there a subscription?", gets `true`, and manufactures a
 * confident, false "notifications are on" in response to somebody asking for
 * help. Re-running the WRITE heals it, because `enableWebPush` reuses a
 * subscription created with the same key and calls `registerDevice` again.
 */
export function webStateNotice(
	fault: WebStateFault
): { title: string; body: string; retry: WebStateRetry } | null {
	if (fault === 'none') return null;
	return fault === 'read'
		? {
				title: "Couldn't tell whether notifications are on here.",
				body: 'The switch below is showing a default rather than an answer, so it stays put until this loads. Have another go in a moment.',
				retry: 'read'
			}
		: {
				title: "That didn't finish.",
				body: "This browser and Pendi haven't finished agreeing about notifications here, so the switch is holding still. Try again to settle it.",
				retry: 'write'
			};
}

/** Capability and enablement resolved into the one question the delivery banner
 *  asks. `none`, and only `none`, licenses "nothing reaches you here". */
export function deviceDelivery(capability: Knowledge, enablement: Knowledge): Knowledge {
	if (capability === 'none') return 'none';
	if (capability === 'unknown') return 'unknown';
	return enablement;
}

/**
 * Which face the chat-app section wears. The one worth naming is
 * `switch-unlinked`: nothing is connected but a `yes` IS stored, and the switch
 * appears anyway — see {@link chatNudgeSection}.
 */
export type ChatNudgeSection = 'loading' | 'unlinked' | 'switch-unlinked' | 'switch';

/**
 * `links` is `undefined` until the read lands; **`storedOptIn` is `undefined`
 * when the prefs read FAILED**, and a caller that passes `false` there instead
 * breaks this function. A factory seed is not an answer: prefs blip plus nothing
 * linked would tell somebody who really does have a stored `yes` that it is off,
 * and leave them believing it.
 *
 * So the empty state requires POSITIVE knowledge of a `false`, and all three
 * asymmetries run toward keeping the control visible, because every wrong guess
 * the other way hides a permission. A stored `yes` with nothing connected is not
 * a dead toggle either — turning it OFF there is a real and observable act, and
 * hiding it would leave a permission somebody can neither see nor withdraw.
 */
export function chatNudgeSection(
	links: number | undefined,
	listFailed: boolean = false,
	storedOptIn: boolean | undefined = undefined
): ChatNudgeSection {
	if (listFailed) return 'switch';
	if (links === undefined) return 'loading';
	if (links > 0) return 'switch';
	return storedOptIn === false ? 'unlinked' : 'switch-unlinked';
}

/**
 * A **control-visibility** predicate, and only that. It is deliberately true for
 * `switch-unlinked`, the face for "nothing is connected", so it must never gate a
 * factual claim about links existing — for that, ask {@link chatLinkKnowledge}.
 */
export function showsChatSwitch(section: ChatNudgeSection): boolean {
	return section === 'switch' || section === 'switch-unlinked';
}

/**
 * What is actually KNOWN about the person's chat links, under {@link Knowledge}'s
 * rule. A read that threw or has not landed is `unknown`, **not a `none`**:
 * negating a boolean predicate merges "confirmed zero" with both unknowns, and
 * the `else` beside it then asserts an absence nobody established.
 */
export function chatLinkKnowledge(
	links: number | undefined,
	listFailed: boolean = false
): Knowledge {
	if (listFailed || links === undefined) return 'unknown';
	return links > 0 ? 'some' : 'none';
}

/** Every sentence the chat-app section can show — here rather than inline so the
 *  truth claims are testable. */
export const CHAT_NUDGE_COPY = {
	heading: 'Chat apps',

	title: 'Let Pendi message you there',
	/** Promises the channel only ever SUBTRACTS — quiet hours and the category
	 *  switches still govern it — so nobody goes looking for a second set of
	 *  switches. The billing clause is load-bearing against the Billing section
	 *  lower on this same page, which says its notices are not ours to switch off;
	 *  `CHAT_NUDGE_EXCLUDED` is what makes it true. */
	description:
		"Anything Pendi would notify you about arrives as a direct message in the chat apps you've connected. Same quiet hours, same choices below — this changes where a notice reaches you, not what gets sent. Billing notices stay off this channel.",
	/** "Same quiet hours" is true of the WINDOW and false of the CLOCK: the device
	 *  path judges the window against the zone the most recent device reported,
	 *  the chat path against the zone captured on the link at approval. */
	clockNote:
		'Quiet hours here follow the time zone you connected in, so they hold even if you never install the app.',

	/** Shown in the QUIET HOURS section when chat links are known to exist, so the
	 *  page does not state two different zone answers with nothing admitting they
	 *  differ. */
	zoneSplitNote: 'Your chat apps each keep the zone you connected them in.',

	/** Shown when a `yes` is stored but nothing is connected. "Keeps it off" is a
	 *  promise about ANOTHER file: the approval card's consent box starts UNTICKED
	 *  and only ever grants (`approvalRequest` omits `chatNudges` unless somebody
	 *  ticked it), so a default flipped over there falsifies this sentence over
	 *  here — which is why `integrations-view.test.ts` pins it. */
	strandedNote:
		'Nothing is connected right now, so nothing is being sent. Turning this off keeps it off if you connect a chat app again.',

	/** Nothing linked and nothing stored, so no switch: it would be inert in both
	 *  directions, and a control that does nothing teaches a person the setting is
	 *  broken rather than empty. It DOES promise that connecting will ask, because
	 *  the approval card carries its own consent box (`CHAT_NUDGE_CONSENT` in
	 *  `integrations-view.ts`) — sending somebody to a page to answer a question
	 *  they were told not to expect is the same fault pointing the other way. */
	unlinkedTitle: 'Nothing to message you on yet.',
	unlinkedBody:
		'Connect a chat app and Pendi asks, on the spot, whether your notifications may arrive there as a direct message. Nothing is sent unless you say yes, and this never turns itself on.',
	unlinkedAction: 'Connect a chat app'
} as const;

/**
 * The two ways this device ends up unable to show a notification. Both are a
 * `none` — the knowledge is the same — but the CAUSE is a separate axis with a
 * different remedy, so one sentence cannot serve both. The render site has the
 * browser's own `webPushSupported()` in scope to tell them apart.
 */
export const DEVICE_COPY = {
	/** No Service Worker or Push API — most often iOS Safari outside a Home Screen
	 *  install, which the hint is for. */
	unsupported:
		"This device can't show Pendi notifications. On iPhone, add Pendi to your Home Screen first.",

	/** Capable browser, no VAPID key on the SERVER. Telling a desktop Chrome user
	 *  their device can't do it, and offering an iPhone remedy, is false twice
	 *  over. */
	serverOff:
		"Browser notifications aren't available on this Pendi. Everything else still reaches you in the app."
} as const;

export const UNAVAILABLE_COPY = {
	prefsTitle: "Couldn't load your choices.",
	prefsBody:
		"These switches show what Pendi does, so they're on hold rather than guessing at your settings. Have another go in a moment.",

	/** The capability read gets a retry because without one a single thrown
	 *  `getVapidKey()` leaves the section permanently silent about a browser that
	 *  can take notifications perfectly well. */
	deviceTitle: "Couldn't check this browser.",
	deviceBody:
		"Pendi couldn't find out whether notifications work here, so it isn't guessing either way. Have another go in a moment.",

	// The enablement side lives in `webStateNotice` instead: it has two causes with
	// two different remedies, and a constant pair here could only ever describe one
	// of them.

	/** Names the CONSEQUENCE rather than the fault, because `setQuietHours` takes
	 *  the window WHOLE — there is no patch equivalent — so saving from an unread
	 *  page overwrites a stored window with the factory one, and `quietSaved` holds
	 *  that same seed, so the rollback cannot get it back either. */
	quietTitle: "Couldn't load your quiet hours.",
	quietBody:
		'Saving now would write over the window you already have, so this is on hold until it loads. Have another go in a moment.',

	retry: 'Try again'
} as const;
