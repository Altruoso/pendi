/**
 * Settings › Notifications, the chat-app channel: what the section is allowed to
 * say, and which of its three faces it wears.
 *
 * `chatNudges` is the one key in `NotificationPrefs` that is not a category (see
 * `docs/NOTIFICATIONS.md`). It answers "may Pendi speak first, somewhere other
 * than a device", so it qualifies every category rather than sitting among them
 * — the way quiet hours does — and it defaults OFF because linking a chat
 * account so you can ASK a bot things is not consent to be spoken to.
 *
 * It lives in a plain module for the reason `integrations-view.ts` and
 * `library-copy.ts` do: `vitest.config.ts` here is deliberately plugin-free, so
 * a `.svelte` file mounts nothing and the parts worth being sure about — that
 * the section never offers a switch it knows is inert, and never claims "nothing
 * connected" when it merely failed to ask — are decisions, and decisions can be
 * tested on their own.
 *
 * Pure and dependency-free on purpose, so the test imports it relatively.
 */

/**
 * Which face the section wears.
 *
 * - `loading` — the link list has not come back. Neither other face is honest
 *   yet: one would offer a switch that may do nothing, the other would announce
 *   an emptiness we have not confirmed.
 * - `unlinked` — we ASKED and the answer was none. There is nowhere for a nudge
 *   to go, so there is no switch; the section says what it needs instead.
 * - `switch` — the real control.
 */
export type ChatNudgeSection = 'loading' | 'unlinked' | 'switch';

/**
 * `links` is the number of connected chat accounts, `undefined` until the read
 * lands. `listFailed` is whether that read THREW, which is kept apart from a
 * count of zero on purpose — the same distinction `integrations.svelte` draws,
 * and for the same reason: "I asked and the answer was none" and "I could not
 * ask" are different facts, and collapsing them tells a person their account is
 * unreachable when we simply do not know.
 *
 * A failed read therefore shows the SWITCH, not the empty state. The preference
 * is account-wide and real whatever this device managed to fetch, and the cost
 * of being wrong runs one way: offering a live control to someone with no link
 * wastes a tap, while hiding it from someone who has one hides the only place
 * they can withdraw a permission they already granted.
 */
export function chatNudgeSection(
	links: number | undefined,
	listFailed: boolean = false
): ChatNudgeSection {
	if (listFailed) return 'switch';
	if (links === undefined) return 'loading';
	return links === 0 ? 'unlinked' : 'switch';
}

/**
 * Every sentence the section can show.
 *
 * Here rather than inline in the markup so the truth claims are testable: this
 * copy promises which notices travel, that quiet hours and the category
 * switches still govern them, and that billing does not come this way. All three
 * are load-bearing — the Billing section further down the same page says its
 * notices cannot be switched off, so without the last sentence a reader would
 * reasonably conclude a payment notice is about to arrive in their chat client
 * at three in the morning with no way to stop it. `CHAT_NUDGE_EXCLUDED` is
 * precisely why that is untrue, and this is where a person finds out.
 */
export const CHAT_NUDGE_COPY = {
	/** The section heading, beside `This device` — the two places a notice lands. */
	heading: 'Chat apps',

	title: 'Let Pendi message you there',
	description:
		"Anything Pendi would notify you about arrives as a direct message in the chat apps you've connected. Same quiet hours, same choices below — this changes where a notice reaches you, not what gets sent. Billing notices stay off this channel.",

	/**
	 * Nothing linked. No switch: turning one on would change nothing a person
	 * could observe, and DESIGN.md's remove-empty-chrome rule asks for a line and
	 * a way forward instead of a dead control.
	 *
	 * It deliberately does NOT promise that connecting will ask about messaging.
	 * The approval page cannot carry that consent yet, and copy that describes a
	 * question nobody is asked is the kind of thing a person only discovers by
	 * being surprised later.
	 */
	unlinkedTitle: 'Nothing to message you on yet.',
	unlinkedBody:
		'Connect a chat app and Pendi can send these as a direct message. You choose here whether it may — this never turns itself on.',
	unlinkedAction: 'Connect a chat app'
} as const;
