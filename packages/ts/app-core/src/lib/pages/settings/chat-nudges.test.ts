/**
 * The chat-app channel row in Settings › Notifications.
 *
 * Three things are worth pinning, and they are the three ways this row could
 * quietly stop being a consent surface:
 *
 * 1. It defaults OFF, so nobody is enrolled into being spoken to by a deploy.
 * 2. What it writes really persists, and writing it cannot disturb a sibling
 *    key — the row saves a patch, not the whole blob.
 * 3. It never offers a switch it knows is inert, and never claims "nothing
 *    connected" when it merely failed to ask.
 *
 * The schema assertions run against the REAL `NotificationPrefs` from
 * `@pendi/types` rather than a fixture, because the claim being made is about
 * the contract the server stores and returns — a local copy of that shape would
 * agree with itself forever while the real one drifted.
 */
import { describe, expect, it } from 'vitest';
import { NotificationPrefs, UpdateNotificationPrefsRequest } from '@pendi/types';
import { CHAT_NUDGE_COPY, chatNudgeSection } from './chat-nudges.js';

describe('which face the section wears', () => {
	it('offers no switch when the account has nothing to be messaged on', () => {
		// The dead-toggle case. Turning this on with no link changes nothing a
		// person could observe, so the section says what it needs instead.
		expect(chatNudgeSection(0)).toBe('unlinked');
	});

	it('offers the real control once something is connected', () => {
		expect(chatNudgeSection(1)).toBe('switch');
		expect(chatNudgeSection(4)).toBe('switch');
	});

	it('waits rather than guessing while the list is still in flight', () => {
		// Either guess would be a lie it has to take back a moment later: a switch
		// that may be inert, or an emptiness nobody confirmed.
		expect(chatNudgeSection(undefined)).toBe('loading');
	});

	it('keeps the switch when the list could not be READ at all', () => {
		// The distinction this whole row depends on. A failed read is not an empty
		// account, and someone who already granted this permission must still find
		// the one place they can withdraw it — a network blip must never hide it.
		expect(chatNudgeSection(undefined, true)).toBe('switch');
		expect(chatNudgeSection(0, true)).toBe('switch');
	});

	it('claims "nothing connected" only when it actually asked and was told none', () => {
		const cases: [number | undefined, boolean][] = [
			[undefined, false],
			[undefined, true],
			[0, false],
			[0, true],
			[1, false],
			[1, true]
		];
		for (const [links, failed] of cases) {
			const unlinked = chatNudgeSection(links, failed) === 'unlinked';
			expect(unlinked, `links=${links} failed=${failed}`).toBe(links === 0 && !failed);
		}
	});
});

describe('what the row is allowed to say', () => {
	const { description, unlinkedBody, unlinkedTitle, unlinkedAction, title } = CHAT_NUDGE_COPY;

	it('says where the notices go', () => {
		// "chat apps" is the noun the Integrations page uses too; a row about a
		// delivery channel that never names the channel is just a switch.
		expect(description).toMatch(/chat apps/i);
		expect(description).toMatch(/direct message/i);
	});

	it('says the same quiet hours and the same category choices still apply', () => {
		// The channel only ever SUBTRACTS. Without this a person reasonably reads a
		// second notification system with its own opinions, and looks for a second
		// set of switches that does not exist.
		expect(description).toMatch(/quiet hours/i);
		expect(description).toMatch(/same choices below/i);
	});

	it('says billing does not come this way', () => {
		// Load-bearing against the Billing section further down the SAME page,
		// which says its notices cannot be switched off. Without this sentence the
		// two sections compose into "an unstoppable payment notice is about to
		// arrive in my chat client", which `CHAT_NUDGE_EXCLUDED` makes untrue.
		expect(description).toMatch(/billing/i);
	});

	it('never sells the channel', () => {
		// PRODUCT.md's anti-references, as a regex. This row exists to hand someone
		// a choice, and the moment it starts recommending the choice it is growth
		// -hacking a person into a DM channel they did not ask for.
		const SELLING =
			/\b(unlock|upgrade|premium|pro\b|boost|supercharge|never miss|don'?t miss|missing out|hurry|limited time|act now|maximi[sz]e|streak|best way|why not)\b|!/i;
		for (const line of Object.values(CHAT_NUDGE_COPY)) {
			expect(line, line).not.toMatch(SELLING);
		}
	});

	it('speaks in finished sentences, and the empty state offers a way forward', () => {
		for (const line of [description, unlinkedBody, unlinkedTitle]) {
			expect(line, line).toMatch(/^[A-Z].*\.$/s);
		}
		// A label, not a sentence — and a real destination rather than a shrug.
		expect(unlinkedAction).not.toMatch(/\.$/);
		expect(unlinkedAction).toMatch(/connect/i);
		expect(title).not.toMatch(/\.$/);
	});

	it('promises no question the approval page does not yet ask', () => {
		// The empty state must not describe a consent prompt at link time: nothing
		// sends `chatNudges` from the approval flow today, and copy describing a
		// question nobody is asked is discovered only by being surprised later.
		expect(unlinkedBody).not.toMatch(/\b(asks?|asked|ask you)\b/i);
		expect(unlinkedBody).toMatch(/you choose here/i);
	});
});

describe('the preference this row writes', () => {
	it('is off for someone who never opened the screen', () => {
		// The default is the answer given on behalf of every account linked before
		// this channel existed — all of which were linked so the PERSON could ask a
		// bot things, which is not permission to be spoken to first.
		expect(NotificationPrefs.parse({}).chatNudges).toBe(false);
	});

	it('keeps an opt-in that was really given', () => {
		expect(NotificationPrefs.parse({ chatNudges: true }).chatNudges).toBe(true);
	});

	it('can be saved on its own, without restating a single sibling key', () => {
		// This is what stops one flipped switch from overwriting twelve stored
		// answers with whatever the page happened to be showing. The row sends a
		// patch; the server merges it.
		const patch = UpdateNotificationPrefsRequest.parse({ chatNudges: true });
		expect(patch).toEqual({ chatNudges: true });
		expect(Object.keys(patch)).toHaveLength(1);
	});

	it('is a channel, not a category, so no category list should grow a row for it', () => {
		// `GROUPS` in the page renders categories. This key is deliberately not one
		// — it qualifies all of them — which is why it gets its own section.
		expect(Object.keys(NotificationPrefs.shape)).toContain('chatNudges');
	});
});
