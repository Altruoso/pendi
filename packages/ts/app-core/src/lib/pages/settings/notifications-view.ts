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
 * GET fails the page holds thirteen factory seeds, and a whole-blob save would
 * write those over thirteen stored answers on the strength of one unrelated
 * click. `chatNudges` is the sharpest case — rewriting it to `false` silently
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
export type ChatLinkKnowledge = 'unknown' | 'none' | 'some';

export function chatLinkKnowledge(
	links: number | undefined,
	listFailed: boolean = false
): ChatLinkKnowledge {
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
	 * Shown beside the switch when a `yes` is stored but nothing is connected.
	 * Says plainly that nothing is being sent, without implying the switch is
	 * pointless — turning it off is exactly what this face is for.
	 */
	strandedNote:
		'Nothing is connected right now, so nothing is being sent. Turning this off keeps it off if you connect a chat app again.',

	/**
	 * Nothing linked and nothing stored. No switch: it would be inert in both
	 * directions, and a control that does nothing teaches a person the setting is
	 * broken rather than empty.
	 *
	 * It deliberately does NOT promise that connecting will ask about messaging.
	 * Nothing sends `chatNudges` from the approval flow, and copy describing a
	 * question nobody is asked is discovered only by being surprised later.
	 */
	unlinkedTitle: 'Nothing to message you on yet.',
	unlinkedBody:
		'Connect a chat app and your notifications can arrive there as a direct message. Nothing is sent unless you turn it on, and this never turns itself on.',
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
export const UNAVAILABLE_COPY = {
	prefsTitle: "Couldn't load your choices.",
	prefsBody:
		"These switches show what Pendi does, so they're on hold rather than guessing at your settings. Have another go in a moment.",

	quietTitle: "Couldn't load your quiet hours.",
	quietBody:
		'Saving now would write over the window you already have, so this is on hold until it loads. Have another go in a moment.',

	retry: 'Try again'
} as const;
