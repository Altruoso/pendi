/**
 * The decisions behind Settings › Notifications.
 *
 * The page cannot be mounted (`vitest.config.ts` is deliberately plugin-free),
 * so what is pinned here is everything that could quietly stop being true
 * without a single test going red:
 *
 * 1. A save carries ONE key. The whole-blob version it replaced could write
 *    thirteen factory seeds over thirteen stored answers.
 * 2. Controls are held while a read is unavailable, so a factory default is
 *    never presented as somebody's own answer.
 * 3. The chat-app section never offers a switch that is inert in both
 *    directions — and never hides one that is not.
 *
 * The schema assertions run against the REAL shapes from `@pendi/types`, not
 * fixtures: the claim is about the contract the server stores and returns, and a
 * local copy of it would agree with itself forever while the real one drifted.
 */
import { describe, expect, it } from 'vitest';
import { NotificationPrefs, UpdateNotificationPrefsRequest } from '@pendi/types';
import {
	CHAT_NUDGE_COPY,
	UNAVAILABLE_COPY,
	canOperate,
	chatNudgeSection,
	prefsPatch,
	settingTrust,
	showsChatSwitch
} from './notifications-view.js';

const KEYS = Object.keys(NotificationPrefs.shape) as (keyof NotificationPrefs)[];

describe('what one flipped switch sends', () => {
	it('sends that key alone, never the blob it came from', () => {
		// The regression this exists to catch: swapping the patch for the whole
		// prefs object. Anything carrying a second key fails here.
		const patch = prefsPatch('chatNudges', true);
		expect(patch).toEqual({ chatNudges: true });
		expect(Object.keys(patch)).toHaveLength(1);
	});

	it('carries the value it was given, in both directions', () => {
		expect(prefsPatch('chatNudges', false)).toEqual({ chatNudges: false });
		expect(prefsPatch('stories', true)).toEqual({ stories: true });
	});

	it('produces a single-key patch for every key on the page', () => {
		for (const key of KEYS) {
			const patch = prefsPatch(key, true);
			expect(Object.keys(patch), key).toEqual([key]);
			// And it is really a patch the API would accept, not just an object.
			expect(UpdateNotificationPrefsRequest.parse(patch), key).toEqual({ [key]: true });
		}
	});

	it('cannot disturb a key it was not given', () => {
		// The actual harm, modelled the way the server resolves it: stored answers
		// merged with the patch. Every untouched key must survive verbatim —
		// including the ones whose stored value differs from the schema default,
		// which are exactly the ones a whole-blob save destroyed.
		const stored = NotificationPrefs.parse({
			stories: false,
			circleMessages: false,
			chatNudges: true,
			dayBrief: true
		});
		const merged = NotificationPrefs.parse({ ...stored, ...prefsPatch('planBlocks', true) });

		expect(merged.planBlocks).toBe(true);
		for (const key of KEYS) {
			if (key === 'planBlocks') continue;
			expect(merged[key], key).toBe(stored[key]);
		}
	});

	it('leaves a granted chat permission alone when an unrelated switch moves', () => {
		// Named separately because it is the one whose loss is silent AND a
		// withdrawal of consent rather than a preference: nobody is told.
		const stored = NotificationPrefs.parse({ chatNudges: true });
		for (const key of KEYS) {
			if (key === 'chatNudges') continue;
			const merged = NotificationPrefs.parse({ ...stored, ...prefsPatch(key, false) });
			expect(merged.chatNudges, key).toBe(true);
		}
	});
});

describe('whether a group of controls may be touched', () => {
	it('holds everything while a read has failed, loaded or not', () => {
		// `loaded` means every read was ATTEMPTED, which is not every read having
		// worked — so failure has to outrank it or the switches come alive at
		// their factory positions.
		expect(settingTrust(true, true)).toBe('unavailable');
		expect(settingTrust(false, true)).toBe('unavailable');
	});

	it('waits while a read is still in flight', () => {
		expect(settingTrust(false, false)).toBe('loading');
	});

	it('opens up only when what is on screen came from the server', () => {
		expect(settingTrust(true, false)).toBe('ready');
	});

	it('never lets a control be operable in a state that is not ready', () => {
		for (const loaded of [true, false]) {
			for (const failed of [true, false]) {
				const trust = settingTrust(loaded, failed);
				expect(canOperate(trust), `loaded=${loaded} failed=${failed}`).toBe(
					trust === 'ready' && loaded && !failed
				);
			}
		}
	});
});

describe('which face the chat-app section wears', () => {
	it('offers no switch when nothing is connected and nothing was ever granted', () => {
		// Inert in BOTH directions — the only case where the dead-toggle argument
		// actually holds.
		expect(chatNudgeSection(0, false, false)).toBe('unlinked');
	});

	it('keeps the switch when a yes is stored but nothing is connected', () => {
		// Turning it OFF here is a real, observable act. Hiding it would leave a
		// granted permission that cannot be seen or withdrawn, and reconnecting
		// would resume the messages without a fresh yes.
		expect(chatNudgeSection(0, false, true)).toBe('switch-unlinked');
		expect(showsChatSwitch(chatNudgeSection(0, false, true))).toBe(true);
	});

	it('offers the ordinary control once something is connected', () => {
		expect(chatNudgeSection(1, false, false)).toBe('switch');
		expect(chatNudgeSection(4, false, true)).toBe('switch');
	});

	it('waits rather than guessing while the list is in flight', () => {
		expect(chatNudgeSection(undefined, false, false)).toBe('loading');
	});

	it('keeps the switch when the list could not be READ at all', () => {
		// A failed read is not an empty account, and somebody who granted this
		// must still find the one place it comes back off.
		expect(chatNudgeSection(undefined, true, false)).toBe('switch');
		expect(chatNudgeSection(0, true, false)).toBe('switch');
	});

	it('withholds the switch only when it could do nothing in either direction', () => {
		const cases: [number | undefined, boolean, boolean][] = [];
		for (const links of [undefined, 0, 1]) {
			for (const failed of [true, false]) {
				for (const stored of [true, false]) cases.push([links, failed, stored]);
			}
		}
		for (const [links, failed, stored] of cases) {
			const section = chatNudgeSection(links, failed, stored);
			const label = `links=${links} failed=${failed} stored=${stored}`;
			// The switch is absent only where the account is confirmed empty AND no
			// permission is outstanding. Everywhere else it must be reachable.
			const confirmedEmptyAndUngranted = !failed && links === 0 && !stored;
			if (section !== 'loading') {
				expect(showsChatSwitch(section), label).toBe(!confirmedEmptyAndUngranted);
			}
			expect(section === 'unlinked', label).toBe(confirmedEmptyAndUngranted);
		}
	});
});

describe('what the chat-app section is allowed to say', () => {
	const {
		clockNote,
		description,
		strandedNote,
		title,
		unlinkedAction,
		unlinkedBody,
		unlinkedTitle
	} = CHAT_NUDGE_COPY;

	it('says where the notices go', () => {
		expect(description).toMatch(/chat apps/i);
		expect(description).toMatch(/direct message/i);
	});

	it('says the same quiet hours and the same category choices still apply', () => {
		expect(description).toMatch(/quiet hours/i);
		expect(description).toMatch(/same choices below/i);
	});

	it('says billing does not come this way', () => {
		// Load-bearing against the Billing section on the same page, which says its
		// notices are not ours to switch off.
		expect(description).toMatch(/billing/i);
	});

	it('names the clock, because only the window is shared', () => {
		// "Same quiet hours" is true of the window and false of the clock: the chat
		// path judges against the zone captured on the link, not a device's. For a
		// chat-only person that difference is why their nights are protected at all.
		expect(clockNote).toMatch(/time zone/i);
		expect(clockNote).toMatch(/connected/i);
	});

	it('tells a stranded yes that nothing is being sent, and that off still means off', () => {
		expect(strandedNote).toMatch(/nothing is being sent/i);
		expect(strandedNote).toMatch(/turning this off/i);
	});

	it('never sells the channel', () => {
		// PRODUCT.md's anti-references as a regex. This row hands somebody a
		// choice; the moment it recommends the choice it is growth-hacking a
		// person into a DM channel they did not ask for.
		const SELLING =
			/\b(unlock|upgrade|premium|pro\b|boost|supercharge|never miss|don'?t miss|missing out|hurry|limited time|act now|maximi[sz]e|streak|best way|why not)\b|!/i;
		for (const line of Object.values(CHAT_NUDGE_COPY)) {
			expect(line, line).not.toMatch(SELLING);
		}
	});

	it('speaks in finished sentences, and the empty state offers a way forward', () => {
		for (const line of [description, clockNote, strandedNote, unlinkedBody, unlinkedTitle]) {
			expect(line, line).toMatch(/^[A-Z].*\.$/s);
		}
		expect(unlinkedAction).not.toMatch(/\.$/);
		expect(unlinkedAction).toMatch(/connect/i);
		expect(title).not.toMatch(/\.$/);
	});

	it('promises no question the approval page does not yet ask', () => {
		// Nothing sends `chatNudges` from the approval flow, so copy describing a
		// consent prompt at link time would be discovered only by being surprised.
		expect(unlinkedBody).not.toMatch(/\basks?\b|\basked\b/i);
		expect(unlinkedBody).toMatch(/unless you turn it on/i);
	});

	it('names what would be sent, rather than leaving a pronoun hanging', () => {
		// The unlinked face renders without `description`, so a bare "these" there
		// has no antecedent on screen.
		expect(unlinkedBody).toMatch(/your notifications/i);
		expect(unlinkedBody).not.toMatch(/\bsend these\b|\bthese as\b/i);
	});
});

describe('what the page says when a read failed', () => {
	it('keeps the two failures apart', () => {
		// One banner covering both would vouch for whichever set nobody checked.
		expect(UNAVAILABLE_COPY.prefsTitle).not.toBe(UNAVAILABLE_COPY.quietTitle);
		expect(UNAVAILABLE_COPY.quietTitle).toMatch(/quiet hours/i);
	});

	it('tells the quiet-hours case what saving would cost', () => {
		// `setQuietHours` takes the window whole — no patch equivalent — so this is
		// the one place on the page where acting on a factory default destroys
		// something unrecoverable.
		expect(UNAVAILABLE_COPY.quietBody).toMatch(/write over|overwrite/i);
	});

	it('speaks plainly and offers a way out', () => {
		const NOT_OUR_VOICE = /\b(error|failed|failure|invalid|unable|exception|api|http|null)\b|!/i;
		for (const line of Object.values(UNAVAILABLE_COPY)) {
			expect(line, line).not.toMatch(NOT_OUR_VOICE);
		}
		expect(UNAVAILABLE_COPY.retry).toMatch(/try again/i);
	});
});
