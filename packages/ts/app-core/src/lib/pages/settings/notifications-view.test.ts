/**
 * The decisions behind Settings › Notifications.
 *
 * The page cannot be mounted (`vitest.config.ts` is deliberately plugin-free),
 * so what is pinned here is everything that could quietly stop being true
 * without a single test going red:
 *
 * 1. A save carries ONE key. The whole-blob version it replaced could write a
 *    full set of factory seeds over a full set of stored answers.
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
	showsChatSwitch,
	type WebStateFault,
	webPushCapability,
	webStateNotice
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

	it('keeps the switch when the stored opt-in could not be read', () => {
		// The unknown is NOT a no. Coercing it to `false` would render "Nothing to
		// message you on yet" and "this never turns itself on" at somebody who
		// really does have a stored yes — the settled-belief-that-it-is-off harm
		// the fourth face exists to prevent, reopened by any prefs blip.
		expect(chatNudgeSection(0, false, undefined)).toBe('switch-unlinked');
	});

	it('claims the empty state only on a stored no it actually read', () => {
		const cases: [number | undefined, boolean, boolean | undefined][] = [];
		for (const links of [undefined, 0, 1]) {
			for (const failed of [true, false]) {
				for (const stored of [true, false, undefined]) cases.push([links, failed, stored]);
			}
		}
		for (const [links, failed, stored] of cases) {
			const section = chatNudgeSection(links, failed, stored);
			const label = `links=${links} failed=${failed} stored=${stored}`;
			// Absent only where the account is confirmed empty AND a `false` was
			// really read. `undefined` is not a `false`.
			const confirmedEmptyAndUngranted = !failed && links === 0 && stored === false;
			if (section !== 'loading') {
				expect(showsChatSwitch(section), label).toBe(!confirmedEmptyAndUngranted);
			}
			expect(section === 'unlinked', label).toBe(confirmedEmptyAndUngranted);
		}
	});
});

describe('what is known about this browser taking a push', () => {
	it('says `some` only for a key the server really returned', () => {
		expect(webPushCapability(true, true)).toBe('some');
	});

	it('treats a configured-off server as a real answer, not a shrug', () => {
		// `getVapidKey()` resolving null means web push is off on this deployment.
		// That IS knowledge, and the section may say so.
		expect(webPushCapability(true, false)).toBe('none');
	});

	it('trusts the browser when it says it cannot, whatever the server says', () => {
		// No Service Worker / Push API, or iOS Safari outside a Home Screen
		// install. Known synchronously, so it never waits on a fetch.
		expect(webPushCapability(false, undefined)).toBe('none');
		expect(webPushCapability(false, true)).toBe('none');
		expect(webPushCapability(false, false)).toBe('none');
	});

	it('says `unknown` while the key read is unanswered', () => {
		// Covers BOTH in-flight and thrown. The bug this replaces collapsed a
		// thrown read into the same falsy flag as a configured-off server, and told
		// a capable browser it was incapable — permanently, since nothing retried.
		expect(webPushCapability(true, undefined)).toBe('unknown');
	});

	it('never claims an absence it has not established', () => {
		for (const supported of [true, false]) {
			for (const key of [true, false, undefined]) {
				const capability = webPushCapability(supported, key);
				const label = `supported=${supported} key=${key}`;
				// An absence needs either the browser's own no, or a read that landed.
				expect(capability === 'none', label).toBe(!supported || key === false);
				expect(capability === 'some', label).toBe(supported && key === true);
				// And the unread case is never mistaken for either.
				expect(capability === 'unknown', label).toBe(supported && key === undefined);
			}
		}
	});
});

describe('whether a transport is known to be switched on', () => {
	it('is an answer only once its own read landed', () => {
		expect(enablementKnowledge(settingTrust(true, false), true)).toBe('some');
		expect(enablementKnowledge(settingTrust(true, false), false)).toBe('none');
	});

	it('is unknown while the read is in flight or after it threw', () => {
		// `refreshWebState()` ends in `webEnabled = !!sub` after two awaits that can
		// reject; on rejection the flag keeps its seed. Reading that seed as `off`
		// is what put "nothing below reaches you here" in front of somebody holding
		// a live subscription.
		expect(enablementKnowledge(settingTrust(false, false), false)).toBe('unknown');
		expect(enablementKnowledge(settingTrust(true, true), false)).toBe('unknown');
		// And the seed's VALUE never leaks through, either way round.
		expect(enablementKnowledge(settingTrust(true, true), true)).toBe('unknown');
	});

	it('never reports a state it has not read, over the whole grid', () => {
		for (const loaded of [true, false]) {
			for (const failed of [true, false]) {
				for (const enabled of [true, false]) {
					const trust = settingTrust(loaded, failed);
					const out = enablementKnowledge(trust, enabled);
					const label = `loaded=${loaded} failed=${failed} enabled=${enabled}`;
					const read = loaded && !failed;
					expect(out === 'unknown', label).toBe(!read);
					expect(out === 'some', label).toBe(read && enabled);
					expect(out === 'none', label).toBe(read && !enabled);
				}
			}
		}
	});
});

describe('what the web-push switch says when it stops describing reality', () => {
	it('says nothing at all while the read is simply in flight', () => {
		// `unknown` covers the ordinary first-load window too. Keying the card off
		// confidence rather than cause painted skeleton → bordered failure card →
		// gone on every healthy load in a push-capable browser.
		expect(webStateNotice('none')).toBeNull();
	});

	it('offers the READ again when the read is what failed', () => {
		const notice = webStateNotice('read');
		expect(notice?.retry).toBe('read');
		expect(notice?.body).toMatch(/default rather than an answer/i);
	});

	it('offers the WRITE again when a write is what failed', () => {
		// The blocking one. `enableWebPush` subscribes the browser and only then
		// registers the device, so a throw there leaves a live subscription with no
		// server row. Re-running the READ asks the browser "is there a
		// subscription?", is told yes, and turns the switch confidently ON for a
		// device nothing can ever be delivered to — a manufactured presence, handed
		// to somebody in the act of asking for help. Only the write heals it.
		const notice = webStateNotice('write');
		expect(notice?.retry).toBe('write');
	});

	it('never answers a write fault with a read', () => {
		// Stated as its own invariant because it is the one that turns a
		// half-finished write into a confident lie.
		for (const fault of ['none', 'read', 'write'] as WebStateFault[]) {
			const notice = webStateNotice(fault);
			expect(notice?.retry === 'read', fault).toBe(fault === 'read');
			expect(notice === null, fault).toBe(fault === 'none');
		}
	});

	it('does not tell a failed write that something is still loading', () => {
		// The value on screen was read correctly at mount; what is wrong is the
		// world, not our knowledge of it. "until this loads" would be false.
		const notice = webStateNotice('write');
		expect(notice?.body).not.toMatch(/until this loads|showing a default/i);
		expect(notice?.title).not.toMatch(/couldn'?t tell/i);
	});

	it('speaks plainly in both, and asks for something the person can do', () => {
		const NOT_OUR_VOICE = /\b(error|failed|failure|invalid|exception|api|http|null)\b|!/i;
		for (const fault of ['read', 'write'] as WebStateFault[]) {
			const notice = webStateNotice(fault)!;
			for (const line of [notice.title, notice.body]) {
				expect(line, line).not.toMatch(NOT_OUR_VOICE);
				expect(line, line).toMatch(/^[A-Z].*\.$/s);
			}
			expect(notice.body, fault).toMatch(/try again|another go/i);
		}
	});
});

describe('whether anything reaches this device', () => {
	it('says no only when both halves are settled', () => {
		expect(deviceDelivery('some', 'none')).toBe('none');
		// No capability is a definite no on its own: there is nothing to switch on.
		expect(deviceDelivery('none', 'unknown')).toBe('none');
	});

	it('says yes only on a capability and an enablement both read', () => {
		expect(deviceDelivery('some', 'some')).toBe('some');
	});

	it('stays unknown when either half is', () => {
		// The compounding this replaces: one swallowed exception surfaced as one
		// confident sentence about delivery.
		expect(deviceDelivery('unknown', 'some')).toBe('unknown');
		expect(deviceDelivery('unknown', 'none')).toBe('unknown');
		expect(deviceDelivery('unknown', 'unknown')).toBe('unknown');
		expect(deviceDelivery('some', 'unknown')).toBe('unknown');
	});

	it('never claims an absence from an unestablished half', () => {
		const values: Knowledge[] = ['unknown', 'none', 'some'];
		for (const capability of values) {
			for (const enablement of values) {
				const out = deviceDelivery(capability, enablement);
				const label = `capability=${capability} enablement=${enablement}`;
				// "nothing reaches you here" needs either a known-absent capability,
				// or a capability present AND an enablement actually read as off.
				expect(out === 'none', label).toBe(
					capability === 'none' || (capability === 'some' && enablement === 'none')
				);
			}
		}
	});
});

describe('why this device cannot show a notification', () => {
	it('offers the Home Screen remedy only where it could possibly help', () => {
		// Both states are a `none`; the cause is a separate axis. Telling a desktop
		// Chrome user on a keyless deployment that their DEVICE can't do it, and to
		// install to their iPhone Home Screen, is false twice and useless a third.
		expect(DEVICE_COPY.unsupported).toMatch(/home screen/i);
		expect(DEVICE_COPY.serverOff).not.toMatch(/home screen|iphone/i);
	});

	it('blames the server where the server is the reason', () => {
		expect(DEVICE_COPY.serverOff).toMatch(/server/i);
		// And does not tell them their device is incapable, because it is not.
		expect(DEVICE_COPY.serverOff).not.toMatch(/this device can'?t/i);
	});

	it('speaks plainly in both', () => {
		for (const line of Object.values(DEVICE_COPY)) {
			expect(line, line).toMatch(/^[A-Z].*\.$/s);
			expect(line, line).not.toMatch(/\b(error|failed|invalid|null|undefined)\b|!/i);
		}
	});
});

describe('what is known about the chat links', () => {
	it('says `some` only when the read worked and counted at least one', () => {
		expect(chatLinkKnowledge(1, false)).toBe('some');
		expect(chatLinkKnowledge(9, false)).toBe('some');
	});

	it('says `none` only for a zero it actually counted', () => {
		expect(chatLinkKnowledge(0, false)).toBe('none');
	});

	it('says `unknown` for a read that failed or has not landed', () => {
		expect(chatLinkKnowledge(undefined, false)).toBe('unknown');
		expect(chatLinkKnowledge(undefined, true)).toBe('unknown');
		// A count from before a failure is not a count we still trust.
		expect(chatLinkKnowledge(3, true)).toBe('unknown');
		expect(chatLinkKnowledge(0, true)).toBe('unknown');
	});

	it('never lets an unknown be mistaken for an absence', () => {
		// The bug this type exists to make unrepresentable. A boolean predicate
		// reads correctly in its true branch and lies in its false one: `!known`
		// merged "confirmed zero" with both unknowns, so the `else` beside it
		// asserted "Pendi doesn't know this account's time zone yet, so nothing is
		// being held" at people whose links were being held all along.
		for (const links of [undefined, 0, 3]) {
			for (const failed of [true, false]) {
				const knowledge = chatLinkKnowledge(links, failed);
				const label = `links=${links} failed=${failed}`;
				// An absence may be claimed ONLY from a zero that was really counted.
				expect(knowledge === 'none', label).toBe(!failed && links === 0);
				// And a presence ONLY from a positive count that was really read.
				expect(knowledge === 'some', label).toBe(!failed && links !== undefined && links > 0);
			}
		}
	});

	it('never asserts a link in a state that merely shows the switch', () => {
		// Kept apart from `showsChatSwitch` because the two diverge in exactly the
		// states that matter: the switch is visible for a stranded yes and for a
		// failed list read, and neither is evidence that a chat account exists to
		// carry a time zone.
		const stranded = chatNudgeSection(0, false, true);
		expect(showsChatSwitch(stranded)).toBe(true);
		expect(chatLinkKnowledge(0, false)).not.toBe('some');

		const unreadable = chatNudgeSection(undefined, true, false);
		expect(showsChatSwitch(unreadable)).toBe(true);
		expect(chatLinkKnowledge(undefined, true)).not.toBe('some');
		// …and just as importantly, is not an absence either.
		expect(chatLinkKnowledge(undefined, true)).not.toBe('none');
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

	it('admits the two clocks are different where both are on screen', () => {
		// The device zone and a link's zone are resolved from different rows and can
		// genuinely differ. `clockNote` states the chat one in its own section; this
		// is what stops the quiet-hours section from presenting the device zone as
		// the whole answer while `clockNote` says otherwise a screen away.
		expect(CHAT_NUDGE_COPY.zoneSplitNote).toMatch(/chat apps/i);
		expect(CHAT_NUDGE_COPY.zoneSplitNote).toMatch(/zone/i);
		// It describes chat only — the device half is the sentence beside it, and
		// two sentences both claiming to be "the" clock is the bug being fixed.
		expect(CHAT_NUDGE_COPY.zoneSplitNote).not.toMatch(/\bdevice/i);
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

	it('promises the question the approval page really does ask', () => {
		// This assertion used to run the other way, and it was right to: nothing
		// sent `chatNudges` from the approval flow, so describing a consent prompt
		// at link time would have been discovered only by being surprised.
		//
		// The approval card now carries an unticked `CHAT_NUDGE_CONSENT` box, so
		// the sentence is a description of the flow rather than a promise nobody
		// keeps. Leaving the old assertion in place would have pinned the copy to a
		// fact that stopped being true — the same fault pointing the other way,
		// sending somebody to a page to answer a question they were told not to
		// expect. The empty state's only way forward IS that page.
		expect(unlinkedBody).toMatch(/\basks\b/i);
		expect(unlinkedBody).toMatch(/unless you say yes/i);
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
