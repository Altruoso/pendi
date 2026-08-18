import { describe, expect, it, vi } from 'vitest';
import { ApproveIntegrationLinkRequest, type IntegrationLink } from '@pendi/types';
import {
	agoLabel,
	approvalRequest,
	browserTimezone,
	CHAT_NUDGE_CONSENT,
	linkSubtitle,
	linkTitle,
	peekApproval,
	platformName,
	submitApproval,
	type ApprovalPort
} from './integrations-view.js';

/**
 * The approval flow's decisions, without a browser.
 *
 * Two of these matter more than the rest. A spent code must land on "ask the bot
 * for a fresh one" rather than a generic failure, because the server returns a
 * plain 404 for expired, consumed and never-existed alike — deliberately, so the
 * endpoint can't be used to guess codes — and the page is the only place that
 * turns that into something a person can act on. And approving must carry the
 * browser's timezone, because the approval page is the ONE moment a real browser
 * is present: a bot that buckets "today" by the wrong zone gives wrong answers,
 * not ugly ones.
 */

const LINK: IntegrationLink = {
	id: 'il1',
	platform: 'discord',
	platformUserId: '1234',
	label: '@sam',
	createdAt: '2026-08-01T09:00:00.000Z'
};

/** The client throws `PendiApiError`, whose `status` is what the module reads. */
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

function port(over: Partial<ApprovalPort> = {}): ApprovalPort {
	return {
		getIntegrationLinkRequest: vi.fn(async () => ({ platform: 'discord' as const, label: '@sam' })),
		approveIntegrationLink: vi.fn(async () => LINK),
		...over
	};
}

describe('peeking at a pending code', () => {
	it('names what is asking, so a person can see what they are agreeing to', async () => {
		const view = await peekApproval(port(), 'code-1');
		expect(view).toEqual({ kind: 'asking', platform: 'discord', label: '@sam' });
	});

	it('reads a 404 as expired — the answer is a fresh link, not an error', async () => {
		const view = await peekApproval(
			port({
				getIntegrationLinkRequest: vi.fn(async () => {
					throw httpError(404);
				})
			}),
			'spent'
		);
		expect(view).toEqual({ kind: 'expired' });
	});

	it('does not call anything else expired', async () => {
		const view = await peekApproval(
			port({
				getIntegrationLinkRequest: vi.fn(async () => {
					throw httpError(500);
				})
			}),
			'code-1'
		);
		expect(view).toEqual({ kind: 'failed' });
	});

	it('offers no approve button for a code it could not read', async () => {
		for (const status of [404, 401, 500]) {
			const view = await peekApproval(
				port({
					getIntegrationLinkRequest: vi.fn(async () => {
						throw httpError(status);
					})
				}),
				'code-1'
			);
			expect(view.kind).not.toBe('asking');
		}
	});
});

describe('approving', () => {
	it('carries the browser timezone', async () => {
		const approveIntegrationLink = vi.fn(async () => LINK);
		const view = await submitApproval(
			port({ approveIntegrationLink }),
			'code-1',
			{ platform: 'discord', label: '@sam' },
			{ timezone: 'Asia/Kolkata' }
		);
		expect(approveIntegrationLink).toHaveBeenCalledWith({
			code: 'code-1',
			timezone: 'Asia/Kolkata'
		});
		expect(view).toEqual({ kind: 'approved', platform: 'discord', label: '@sam' });
	});

	it('defaults to the zone this browser actually reports', async () => {
		const approveIntegrationLink = vi.fn(async () => LINK);
		await submitApproval(port({ approveIntegrationLink }), 'code-1', { platform: 'discord' });
		expect(approveIntegrationLink).toHaveBeenCalledWith({
			code: 'code-1',
			timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
		});
	});

	it('omits the zone entirely when there is none to send', () => {
		expect(approvalRequest('c')).toEqual({ code: 'c' });
		expect('timezone' in approvalRequest('c')).toBe(false);
	});

	it('carries the chat-nudge yes when the box was ticked', async () => {
		const approveIntegrationLink = vi.fn(async () => LINK);
		await submitApproval(
			port({ approveIntegrationLink }),
			'code-1',
			{ platform: 'discord' },
			{ timezone: 'Asia/Kolkata', chatNudges: true }
		);
		expect(approveIntegrationLink).toHaveBeenCalledWith({
			code: 'code-1',
			timezone: 'Asia/Kolkata',
			chatNudges: true
		});
	});

	it('sends nothing about the channel when the box was left alone', async () => {
		// The default, and the one that matters most. `chatNudges` turns the channel
		// ON and never off, so an untouched box must not appear on the wire at all:
		// a `false` there would read as an instruction to silence a channel the
		// person may have enabled from Settings for another account entirely.
		const approveIntegrationLink = vi.fn(async () => LINK);
		await submitApproval(port({ approveIntegrationLink }), 'code-1', { platform: 'discord' });
		expect(approveIntegrationLink).toHaveBeenCalledWith(
			expect.not.objectContaining({ chatNudges: expect.anything() })
		);

		// Stated again at the unit, because this is what makes the Settings row's
		// `strandedNote` true: "turning this off keeps it off if you connect a chat
		// app again" is a promise kept HERE, by an omission.
		expect('chatNudges' in approvalRequest('c')).toBe(false);
		expect('chatNudges' in approvalRequest('c', 'Asia/Kolkata', false)).toBe(false);
	});

	it('produces a body the shared request contract accepts', () => {
		// The API is the other half of this seam and cannot import this module, so
		// the schema both sides compile against is what keeps them from drifting —
		// the same arrangement as the publisher/consumer nudge seam.
		for (const body of [
			approvalRequest('c'),
			approvalRequest('c', 'Asia/Kolkata'),
			approvalRequest('c', 'Asia/Kolkata', true)
		]) {
			expect(ApproveIntegrationLinkRequest.safeParse(body).success).toBe(true);
		}
	});

	it('sends a code that was already spent to the same "ask again" card', async () => {
		const view = await submitApproval(
			port({
				approveIntegrationLink: vi.fn(async () => {
					throw httpError(404);
				})
			}),
			'spent',
			{ platform: 'discord' }
		);
		expect(view).toEqual({ kind: 'expired' });
	});

	it('reports a real browser zone', () => {
		expect(browserTimezone()).toBeTruthy();
	});
});

describe('the second consent on the approval card', () => {
	it('asks in its own voice, about its own thing', () => {
		// A label that repeated the button's verb would be fine print under Approve
		// wearing a checkbox. This one names the act it is actually asking about.
		expect(CHAT_NUDGE_CONSENT.label('discord')).toBe('Let Pendi message me on Discord');
		expect(CHAT_NUDGE_CONSENT.label('discord')).not.toMatch(/\bapprove\b|\bconnect\b/i);
	});

	it('spells the platform through the same map as everything else', () => {
		expect(CHAT_NUDGE_CONSENT.label('discord')).toContain(platformName('discord'));
	});

	it('names where the permission comes back off, because this box cannot do it', () => {
		// The load-bearing clause. The box only ever grants — the API acts on
		// `chatNudges` only when true — so a reader left believing an untick
		// revokes would untick nothing while the DMs carried on.
		expect(CHAT_NUDGE_CONSENT.body).toMatch(/settings/i);
		expect(CHAT_NUDGE_CONSENT.body).toMatch(/notifications/i);
		expect(CHAT_NUDGE_CONSENT.body).toMatch(/turn it back off/i);
	});

	it('makes the same three promises the channel actually keeps', () => {
		// Each is answerable in `chat-nudge.sink.ts`: gate 3 reads the same stored
		// quiet-hours window, `notifyUsers` has already decided who hears anything
		// before the sink runs, and gate 2 holds `billing` back.
		expect(CHAT_NUDGE_CONSENT.body).toMatch(/quiet hours/i);
		expect(CHAT_NUDGE_CONSENT.body).toMatch(/not what gets sent/i);
		expect(CHAT_NUDGE_CONSENT.body).toMatch(/billing/i);
	});

	it('never sells the channel, and finishes its sentences', () => {
		// The same lens the Settings row's copy is held to; a consent card is the
		// last place a recommendation belongs.
		const SELLING =
			/\b(unlock|upgrade|premium|pro\b|boost|supercharge|never miss|don'?t miss|missing out|hurry|limited time|act now|maximi[sz]e|streak|best way|why not)\b|!/i;
		expect(CHAT_NUDGE_CONSENT.body).not.toMatch(SELLING);
		expect(CHAT_NUDGE_CONSENT.label('discord')).not.toMatch(SELLING);
		expect(CHAT_NUDGE_CONSENT.body).toMatch(/^[A-Z].*\.$/s);
		expect(CHAT_NUDGE_CONSENT.label('discord')).not.toMatch(/\.$/);
	});
});

describe('how a link reads', () => {
	it('names the account when the bot sent one, the platform when it did not', () => {
		expect(linkTitle(LINK)).toBe('@sam on Discord');
		expect(linkTitle({ platform: 'discord' })).toBe('Discord');
	});

	it('spells the platform without the row ever carrying a brand', () => {
		expect(platformName('discord')).toBe('Discord');
	});

	it('says when it last acted, because that is the audit line', () => {
		const now = Date.parse('2026-08-11T09:00:00.000Z');
		expect(linkSubtitle({ createdAt: LINK.createdAt, lastUsedAt: undefined }, now)).toBe(
			"Connected 10 days ago · hasn't acted for you yet"
		);
		expect(
			linkSubtitle({ createdAt: LINK.createdAt, lastUsedAt: '2026-08-11T08:56:00.000Z' }, now)
		).toBe('Connected 10 days ago · last acted for you 4 minutes ago');
	});

	it('reads a gap in plain words', () => {
		const now = Date.parse('2026-08-11T09:00:00.000Z');
		expect(agoLabel('2026-08-11T08:59:30.000Z', now)).toBe('just now');
		expect(agoLabel('2026-08-11T08:59:00.000Z', now)).toBe('1 minute ago');
		expect(agoLabel('2026-08-11T07:00:00.000Z', now)).toBe('2 hours ago');
		expect(agoLabel('2026-08-10T09:00:00.000Z', now)).toBe('1 day ago');
		expect(agoLabel('nonsense', now)).toBe('at some point');
	});
});
