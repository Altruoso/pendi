import { describe, expect, it, vi } from 'vitest';
import type { IntegrationLink } from '@pendi/types';
import {
	agoLabel,
	approvalRequest,
	browserTimezone,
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
			'Asia/Kolkata'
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
