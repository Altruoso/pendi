/**
 * The decisions behind Settings › Notifications; `notifications.svelte` is their
 * markup. Same split, and the same reason, as `integrations-view.ts`.
 *
 * `vitest.config.ts` here is deliberately plugin-free, so a `.svelte` file
 * mounts nothing. Anything worth being sure about therefore has to be a value
 * or a function rather than a line of template — and the things worth being sure
 * about on this page are all about NOT lying to somebody: never offering a
 * control that cannot do what it appears to, never showing a factory default as
 * though it were their own answer, and never writing a guess over a stored one.
 */
import type { NotificationPrefs, UpdateNotificationPrefsRequest } from '@pendi/types';

/* ────────────────────────────────────────────────────────────────────────────
 * Saving
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The body for one flipped switch — that key, that value, nothing else.
 *
 * `setNotificationPrefs` is a patch in a PUT's clothing: it merges what it is
 * given and leaves every key it is not given alone. Sending the whole blob
 * instead was a real way to lose data, not a tidiness question. When the opening
 * GET fails the page holds a full set of factory seeds, and a whole-blob save
 * would write every one of them over every stored answer on the strength of one
 * unrelated click. `chatNudges` is the sharpest case — rewriting it to `false` silently
 * revokes a permission somebody granted — but `stories: false` becoming `true`
 * is the same bug wearing a smaller hat.
 *
 * It also removes a race rather than managing one. Two flips of DIFFERENT keys
 * are now independent patches that cannot overwrite each other, so the click's
 * own key and value are exactly the right things to send.
 */
export function prefsPatch(
	key: keyof NotificationPrefs,
	value: boolean
): UpdateNotificationPrefsRequest {
	return { [key]: value };
}

/* ────────────────────────────────────────────────────────────────────────────
 * Trust
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Whether a group of controls may be operated yet.
 *
 * - `loading` — the read has not landed.
 * - `unavailable` — the read FAILED. The controls are showing factory defaults,
 *   which is fine as a placeholder and ruinous as an answer, so they are held.
 * - `ready` — what is on screen came from the server.
 *
 * Used twice, because the page has two independent reads that can each fail on
 * their own: the category prefs, and the quiet-hours window. They are judged
 * separately on purpose — a banner that covers one while implying the other is
 * fine actively vouches for controls nobody checked.
 */
export type SettingTrust = 'loading' | 'unavailable' | 'ready';

/**
 * What the page actually KNOWS about some fact it wants to talk about.
 *
 * One type for every such fact on this page, because the bug it prevents has now
 * arrived three times wearing three different hats — chat links, then the zone
 * lines, then web-push capability — and each time the shape was the same: a
 * boolean holding a three-state fact, whose false branch quietly asserts an
 * absence nobody established.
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

/** Sugar for the template, so a switch cannot accidentally be live in two of
 *  the three states. Only `ready` is operable. */
export function canOperate(trust: SettingTrust): boolean {
	return trust === 'ready';
}

/**
 * Whether THIS browser can be sent a web push — the same three answers, for the
 * same reason.
 *
 * `getVapidKey()` has two failure modes that a boolean flattens into one, and
 * they mean opposite things. It resolves `null` when the server has no key
 * configured, which is a real `none`; it THROWS on a network or server fault,
 * which is a real `unknown`. Collapsing them with `!!(await …)` inside a
 * swallowing `catch` told a perfectly capable browser "This device can't show
 * Pendi notifications" — permanently, since nothing re-attempts the read — and
 * dragged the delivery banner along with it, because a capability nobody
 * established also reads as "off".
 *
 * `supported` is the browser's own sync answer (no Service Worker / Push API,
 * or iOS Safari outside a Home Screen install). It is authoritative on its own:
 * a browser that cannot do push at all is a `none` whatever the server says, and
 * that is the case the on-screen copy's iPhone hint is actually for.
 *
 * `vapidKey` is `undefined` while the read is in flight OR after it failed —
 * both are "we have not been told". The component keeps the failure apart from
 * the flight separately, because one deserves a retry and the other deserves a
 * skeleton.
 */
export function webPushCapability(supported: boolean, vapidKey: boolean | undefined): Knowledge {
	if (!supported) return 'none';
	if (vapidKey === undefined) return 'unknown';
	return vapidKey ? 'some' : 'none';
}

/**
 * Whether a transport is switched ON, given how well its state is known.
 *
 * Capability and enablement are different questions that fail differently, and
 * closing only the first left the second wide open. A browser can be perfectly
 * capable while the read asking "is there a live subscription?" rejects:
 * `refreshWebState()` ends in `webEnabled = !!sub` after two awaits that can
 * throw, and on rejection the flag keeps what it had — on a first load, the
 * `false` seed.
 *
 * Swallowed, that turned a dropped request into the page's most prominent
 * claim — "Notifications are off for this device, so nothing below reaches you
 * here" — shown to somebody who may hold a live subscription, beside a switch
 * painted off, still operable, with nothing above it admitting the value was a
 * guess. That is precisely the harm the thirteen category switches below are
 * protected from, on the one control sitting above them.
 *
 * So the value only becomes an answer once its own read is `ready`.
 */
export function enablementKnowledge(trust: SettingTrust, enabled: boolean): Knowledge {
	if (!canOperate(trust)) return 'unknown';
	return enabled ? 'some' : 'none';
}

/**
 * WHY the web-push switch stopped describing reality — the other axis.
 *
 * `Knowledge` says how well a value is known and deliberately says nothing about
 * how it got that way. That is the right split, and it is also why it cannot be
 * the thing a notice or a retry keys off: all three of these are `unknown`, and
 * they want three different sentences and, critically, two different ACTIONS.
 *
 * - `none` — no fault. Includes the ordinary in-flight window before the first
 *   read lands, which must show nothing at all: a bordered failure card that
 *   appears and vanishes on every healthy load is a lie told briefly.
 * - `read` — `refreshWebState()` threw. The switch is showing a default.
 * - `write` — a toggle threw partway. The value on screen WAS read correctly at
 *   mount; what is wrong now is the world, not our knowledge of it.
 */
export type WebStateFault = 'none' | 'read' | 'write';

/** Which operation a retry should run. */
export type WebStateRetry = 'read' | 'write';

/**
 * What to show for a fault, and what its button must do.
 *
 * The action is the load-bearing half, and getting it wrong is the worst
 * outcome this page can produce. `enableWebPush` subscribes the browser and only
 * then registers the device with the API, so a throw at that second step leaves
 * a live subscription with no server row — a device nothing can ever be
 * delivered to. Re-running the READ there asks the browser "is there a
 * subscription?", gets `true`, flips the switch on, clears the notice and hides
 * the delivery banner: a confident, false "notifications are on", manufactured
 * in response to somebody asking for help.
 *
 * Re-running the WRITE heals it instead — `enableWebPush` reuses a subscription
 * created with the same key and calls `registerDevice` again. So a failure
 * caused by a write offers the write, never the read that cannot see what broke.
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

/**
 * Whether anything can actually reach this device — capability and enablement
 * resolved into the one question the delivery banner asks.
 *
 * `none` (and only `none`) licenses "nothing reaches you here". A capability we
 * could not establish, or an enablement we could not read, is `unknown` and the
 * banner stays quiet.
 */
export function deviceDelivery(capability: Knowledge, enablement: Knowledge): Knowledge {
	// No capability is a definite no: there is nothing to switch on.
	if (capability === 'none') return 'none';
	if (capability === 'unknown') return 'unknown';
	return enablement;
}

/* ────────────────────────────────────────────────────────────────────────────
 * The chat-app channel
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Which face the chat-app section wears.
 *
 * - `loading` — the link list has not come back. Neither other face is honest
 *   yet: one offers a switch that may be inert, the other announces an
 *   emptiness nobody confirmed.
 * - `unlinked` — we asked, the answer was none, and nothing is stored. There is
 *   nowhere for a nudge to go and no permission outstanding, so there is no
 *   switch; the section says what it needs instead.
 * - `switch-unlinked` — nothing is connected, but a `yes` IS stored. The switch
 *   appears anyway (see below).
 * - `switch` — the ordinary control.
 */
export type ChatNudgeSection = 'loading' | 'unlinked' | 'switch-unlinked' | 'switch';

/**
 * `links` is the number of connected chat accounts, `undefined` until the read
 * lands; `listFailed` is whether that read threw; `storedOptIn` is the stored
 * `chatNudges` value, and **`undefined` there means "we could not read it"** —
 * the caller must pass `undefined`, never `false`, when the prefs read failed.
 *
 * That tri-state is the whole point. A factory seed is not an answer, and
 * coercing the unknown to `false` reopens exactly the harm the fourth face
 * exists to prevent: prefs blip + nothing linked would render "Nothing to
 * message you on yet" and "this never turns itself on" at somebody who really
 * does have a stored `yes`, leaving them with the settled belief it is off.
 *
 * So the empty state requires POSITIVE knowledge of a `false`. Three asymmetries
 * decide this and all three run the same way — toward keeping the control
 * visible, because every wrong guess in the other direction hides a permission:
 *
 * A failed link READ is not an empty account. That is the distinction
 * `integrations.svelte` draws, and collapsing it would hide the switch from
 * somebody who has links, on the strength of one timeout.
 *
 * An unreadable PREFERENCE is not a `no`, for the same reason.
 *
 * And a stored `yes` with nothing connected is NOT a dead toggle. The
 * remove-empty-chrome argument only holds while the switch is inert in both
 * directions; with a `true` stored, turning it OFF is a real and observable act.
 * Hiding it there would leave somebody who granted this and later disconnected
 * with a permission they can neither see nor withdraw, and reconnecting would
 * resume the DMs with no fresh yes ever given.
 */
export function chatNudgeSection(
	links: number | undefined,
	listFailed: boolean = false,
	storedOptIn: boolean | undefined = undefined
): ChatNudgeSection {
	if (listFailed) return 'switch';
	if (links === undefined) return 'loading';
	if (links > 0) return 'switch';
	// links === 0. Only a read `false` earns the empty state; `true` and
	// `undefined` both keep the switch reachable.
	return storedOptIn === false ? 'unlinked' : 'switch-unlinked';
}

/**
 * Whether a face shows the real switch, in any of its variants.
 *
 * A **control-visibility** predicate, and only that. It is deliberately true for
 * `switch-unlinked`, which is the face for "nothing is connected" — so it must
 * never be used to gate a factual claim about links existing. For that, ask
 * {@link chatLinkKnowledge}.
 */
export function showsChatSwitch(section: ChatNudgeSection): boolean {
	return section === 'switch' || section === 'switch-unlinked';
}

/**
 * What is actually KNOWN about the person's chat links — three answers, because
 * there are three states and a boolean can only ever hold two.
 *
 * - `some` — we asked, the read worked, and the answer was at least one.
 * - `none` — we asked, the read worked, and the answer was zero.
 * - `unknown` — the read threw, or has not landed. **Not a `none`.**
 *
 * This is deliberately a tri-state rather than a predicate, and the reason is a
 * bug that has now appeared three times in this file wearing three different
 * hats. A boolean predicate reads correctly in its true branch and lies in its
 * false one: negating "is a link known to exist" merges "confirmed zero" with
 * both unknowns, so the `else` beside it asserts an ABSENCE it never established.
 * That is how the page came to tell somebody with a linked chat account that
 * "Pendi doesn't know this account's time zone yet, so nothing is being held" —
 * false against the server, which judges their quiet hours against the zone
 * captured on the link itself.
 *
 * So: assert presence only on `some`, assert absence only on `none`, and render
 * nothing on `unknown`. A sentence that has no `unknown` branch is a sentence
 * that will be wrong while a fetch is in flight.
 *
 * Kept apart from {@link showsChatSwitch} for the same reason: that one answers
 * whether a CONTROL is visible, and it is true in states where no link exists.
 */

export function chatLinkKnowledge(
	links: number | undefined,
	listFailed: boolean = false
): Knowledge {
	if (listFailed || links === undefined) return 'unknown';
	return links > 0 ? 'some' : 'none';
}

/* ────────────────────────────────────────────────────────────────────────────
 * Copy
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Every sentence the chat-app section can show.
 *
 * Here rather than inline so the truth claims are testable. Three are
 * load-bearing:
 *
 * `description` promises which notices travel and that quiet hours and the
 * category switches still govern them — the channel only ever SUBTRACTS, and a
 * person who reads it as a second notification system goes looking for a second
 * set of switches that does not exist.
 *
 * The billing sentence sits against the Billing section further down the SAME
 * page, which says its notices are not ours to switch off. "Anything Pendi would
 * notify you about" is a totalizing claim; without this, the two compose into an
 * unstoppable payment notice arriving in somebody's chat client at three in the
 * morning. `CHAT_NUDGE_EXCLUDED` is why that is untrue.
 *
 * `clockNote` exists because "same quiet hours" is true of the WINDOW and false
 * of the CLOCK. The device path judges the window against the zone the most
 * recent device reported; the chat path judges it against the zone captured on
 * the link at approval. For the person this channel most exists to serve — a
 * chat account and no app — that difference is the whole reason their nights are
 * protected at all, so it is worth one line.
 */
export const CHAT_NUDGE_COPY = {
	/** The section heading, beside `This device` — the two places a notice lands. */
	heading: 'Chat apps',

	title: 'Let Pendi message you there',
	description:
		"Anything Pendi would notify you about arrives as a direct message in the chat apps you've connected. Same quiet hours, same choices below — this changes where a notice reaches you, not what gets sent. Billing notices stay off this channel.",
	clockNote:
		'Quiet hours here follow the time zone you connected in, so they hold even if you never install the app.',

	/**
	 * Shown in the QUIET HOURS section, beside the device zone, when chat links
	 * are known to exist.
	 *
	 * The two clocks really are different: the settings screen resolves its zone
	 * from device rows, while each chat link carries the zone captured when it was
	 * approved. Without this, a person with a registered device and a linked chat
	 * app read "times are read in {zone}… and that follows you" in one section and
	 * "quiet hours here follow the time zone you connected in" in another, with
	 * nothing on the page admitting the two are not the same answer.
	 */
	zoneSplitNote: 'Your chat apps each keep the zone you connected them in.',

	/**
	 * Shown beside the switch when a `yes` is stored but nothing is connected.
	 * Says plainly that nothing is being sent, without implying the switch is
	 * pointless — turning it off is exactly what this face is for.
	 *
	 * The second sentence is a promise about a file that is not this one. What
	 * makes "keeps it off" true is that the approval card's consent box starts
	 * UNTICKED and only ever grants — `approvalRequest` omits `chatNudges`
	 * entirely unless somebody ticked it, so reconnecting cannot resume the DMs
	 * on its own. A default flipped over there would quietly falsify this
	 * sentence over here, which is why `integrations-view.test.ts` pins it.
	 */
	strandedNote:
		'Nothing is connected right now, so nothing is being sent. Turning this off keeps it off if you connect a chat app again.',

	/**
	 * Nothing linked and nothing stored. No switch: it would be inert in both
	 * directions, and a control that does nothing teaches a person the setting is
	 * broken rather than empty.
	 *
	 * It DOES promise that connecting will ask, because connecting now asks. The
	 * approval card carries its own unticked consent box (`CHAT_NUDGE_CONSENT` in
	 * `integrations-view.ts`), which is the only way this key is ever switched on
	 * from outside this row. The promise was withheld while nothing sent
	 * `chatNudges` from that flow; withholding it now would be the same fault
	 * pointing the other way — sending somebody to a page to answer a question
	 * they were told not to expect.
	 */
	unlinkedTitle: 'Nothing to message you on yet.',
	unlinkedBody:
		'Connect a chat app and Pendi asks, on the spot, whether your notifications may arrive there as a direct message. Nothing is sent unless you say yes, and this never turns itself on.',
	unlinkedAction: 'Connect a chat app'
} as const;

/**
 * What the page says when a read failed.
 *
 * Two separate notices for two separate reads. The quiet-hours one names the
 * consequence rather than the fault, because the consequence is the point:
 * `setQuietHours` takes the window WHOLE — there is no patch equivalent — so
 * saving from an unread page would overwrite a stored window with the factory
 * one, and `quietSaved` holds the same factory seed, so the rollback cannot get
 * it back either.
 */
/**
 * The two ways this device ends up unable to show a notification. Both are a
 * `none` — the knowledge is the same — but the CAUSE is a separate axis, and the
 * remedy differs completely, so one sentence cannot serve both.
 *
 * `Knowledge` deliberately does not grow a fourth value for this: it answers how
 * well a fact is known, not why the fact is what it is. The render site already
 * has the browser's own `webPushSupported()` in scope to tell them apart.
 */
export const DEVICE_COPY = {
	/** The browser genuinely cannot: no Service Worker or Push API — most often
	 *  iOS Safari outside a Home Screen install, which the hint is for. */
	unsupported:
		"This device can't show Pendi notifications. On iPhone, add Pendi to your Home Screen first.",

	/** The browser is capable and the SERVER has no VAPID key configured. Telling
	 *  a desktop Chrome user their device can't do it, and offering an iPhone
	 *  remedy, is false twice over and useless a third time. */
	serverOff:
		"This Pendi server doesn't have web push set up, so notifications can't be shown in a browser here."
} as const;

export const UNAVAILABLE_COPY = {
	prefsTitle: "Couldn't load your choices.",
	prefsBody:
		"These switches show what Pendi does, so they're on hold rather than guessing at your settings. Have another go in a moment.",

	/**
	 * The web-push capability read. It gets a retry for the same reason the other
	 * two do: without one, a single thrown `getVapidKey()` left the section
	 * permanently silent about a browser that can take notifications perfectly
	 * well, and nothing short of a page reload asked again.
	 */
	deviceTitle: "Couldn't check this browser.",
	deviceBody:
		"Pendi couldn't find out whether notifications work here, so it isn't guessing either way. Have another go in a moment.",

	// The enablement side lives in `webStateNotice` instead: it has two causes with
	// two different remedies, and a constant pair here could only ever describe
	// one of them. A single sentence covering both named the wrong thing whichever
	// way it was worded — "so it stays put until this loads" is simply untrue after
	// a failed write, where the value WAS read correctly and nothing is loading.

	quietTitle: "Couldn't load your quiet hours.",
	quietBody:
		'Saving now would write over the window you already have, so this is on hold until it loads. Have another go in a moment.',

	retry: 'Try again'
} as const;
