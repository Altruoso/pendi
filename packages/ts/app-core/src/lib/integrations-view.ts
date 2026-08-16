// The Settings › Integrations page, minus the markup: what the approval flow
// can be IN, how it moves, and how a connected link reads in a sentence.
//
// It lives in a plain module (not the `.svelte` file) for the reason
// `comparison-view.ts` and `library-copy.ts` do: the page itself needs a browser
// and a component runtime to exercise, while the parts worth being sure about —
// that a spent code says "expired" rather than "something went wrong", and that
// approving carries the browser's timezone — are decisions, and decisions can be
// tested on their own.

import type {
	ApproveIntegrationLinkRequest,
	ChatPlatformKind,
	IntegrationLink
} from '@pendi/types';
import { isGone } from './api-errors.js';

/** How each platform is written for a person. The link row stores the enum; only
 *  this map (and an adapter) ever spells a brand — adding Slack is a value here,
 *  never a shape change. */
const PLATFORM_NAMES: Record<ChatPlatformKind, string> = {
	discord: 'Discord'
};

export function platformName(p: ChatPlatformKind): string {
	return PLATFORM_NAMES[p] ?? p;
}

/**
 * Where the approval card is.
 *
 * `asking` is the only state with a button, and getting there requires a
 * successful peek — so the page can never draw a consent button for a request it
 * could not read. There is deliberately no state that approves on arrival: the
 * click IS the consent, and a URL that granted access by being opened would make
 * every forwarded link a handover.
 */
export type ApprovalView =
	| { kind: 'none' }
	| { kind: 'loading' }
	| { kind: 'asking'; platform: ChatPlatformKind; label?: string }
	| { kind: 'approving'; platform: ChatPlatformKind; label?: string }
	| { kind: 'approved'; platform: ChatPlatformKind; label?: string }
	| { kind: 'expired' }
	| { kind: 'failed' };

/** Just the two calls this module makes, so a test can hand it doubles and the
 *  page can hand it the real `api`. */
export interface ApprovalPort {
	getIntegrationLinkRequest(code: string): Promise<{ platform: ChatPlatformKind; label?: string }>;
	approveIntegrationLink(input: ApproveIntegrationLinkRequest): Promise<IntegrationLink>;
}

/** A 404 means the code is spent, expired, or was never real — the server
 *  deliberately does not distinguish them, because an endpoint that did would be
 *  an oracle for guessing codes. All three have the same answer for the person
 *  reading the page: ask the bot for a fresh link.
 *
 *  The test itself is {@link isGone}, shared with the stores that ask the same
 *  question of the same client. This module keeps only the sentence about what a
 *  404 MEANS here, which is the part that is local to approvals. */
const isMissing = isGone;

/**
 * Read a pending code so the page can name what is asking.
 *
 * A person cannot consent to something they cannot see, so this runs BEFORE any
 * button is drawn. The peek does not spend the code — approving does.
 */
export async function peekApproval(port: ApprovalPort, code: string): Promise<ApprovalView> {
	try {
		const info = await port.getIntegrationLinkRequest(code);
		return { kind: 'asking', platform: info.platform, label: info.label };
	} catch (err) {
		return isMissing(err) ? { kind: 'expired' } : { kind: 'failed' };
	}
}

/**
 * The browser's own IANA zone.
 *
 * The approval page is the one moment a real browser is present, so it is the
 * only chance to learn which day "today" is for this person — a bot command that
 * buckets by the wrong day is a wrong answer, not a cosmetic one. Undefined when
 * the environment cannot say, which the request treats as "don't send it".
 */
export function browserTimezone(): string | undefined {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
	} catch {
		return undefined;
	}
}

/**
 * The approval body: the code, the zone when we have one, and the chat-nudge
 * yes when one was actually given.
 *
 * **`chatNudges` is omitted rather than sent as `false`, and that is the honest
 * shape rather than a saving.** The field turns the channel ON and never off —
 * `IntegrationsService.approve` acts only `if (req.chatNudges)` — so absent and
 * `false` are the same request, exactly as `ApproveIntegrationLinkRequest`
 * documents. Sending `false` would dress a no-op as an instruction, and the next
 * person to read a captured payload would reasonably conclude that an unticked
 * box revokes a permission. It does not: `chatNudges` is one account-wide switch
 * and this page is about one link, so the only place a granted yes comes off is
 * Settings › Notifications.
 */
export function approvalRequest(
	code: string,
	timezone?: string,
	chatNudges?: boolean
): ApproveIntegrationLinkRequest {
	return {
		code,
		...(timezone ? { timezone } : {}),
		...(chatNudges ? { chatNudges: true } : {})
	};
}

/**
 * Spend the code. Single-use: a failure means asking the bot for a new link
 * rather than pressing the button again, so a failed approval lands on the same
 * "expired" card a spent code does.
 *
 * The two consents travel together because they are answered on one card, but
 * they are not the same grant: `code` is "this may act as me", `chatNudges` is
 * "and it may speak first". An options bag rather than two more positionals, so
 * the browser zone keeps defaulting itself at the real call site — a default the
 * page opted out of would be a default nothing tests.
 */
export async function submitApproval(
	port: ApprovalPort,
	code: string,
	asking: { platform: ChatPlatformKind; label?: string },
	opts: { timezone?: string; chatNudges?: boolean } = {}
): Promise<ApprovalView> {
	const { timezone = browserTimezone(), chatNudges = false } = opts;
	try {
		await port.approveIntegrationLink(approvalRequest(code, timezone, chatNudges));
		return { kind: 'approved', platform: asking.platform, label: asking.label };
	} catch (err) {
		return isMissing(err) ? { kind: 'expired' } : { kind: 'failed' };
	}
}

/**
 * The second consent on the approval card, kept here with the other decisions so
 * its truth claims can be tested without mounting a page — the same reason
 * `CHAT_NUDGE_COPY` lives beside the notifications view.
 *
 * Every clause is a claim about the API's chat-nudge sink, and each one is
 * answerable there: the DM itself is `BusChatNudgeSink` handing an envelope per
 * link to the bus; "same quiet hours" is its third gate reading the same stored
 * `NotificationQuietHours` the device path uses; "where, not what" is true
 * because `notifyUsers` has already decided who hears anything before the sink
 * is reached, so the channel only ever subtracts; and billing is held back by
 * `isChatNudgeExcluded` at the gate above.
 *
 * The last clause is the one that must never be dropped. This box only ever
 * grants, so it cannot be the off switch, and copy that let somebody believe it
 * was would leave them unticking a box that changes nothing while the DMs
 * continue. It names the place that CAN take the permission back.
 */
export const CHAT_NUDGE_CONSENT = {
	/** Its own verb, in the first person, because it is answering a different
	 *  question from the button below it. */
	label: (platform: ChatPlatformKind): string =>
		`Let Pendi message me on ${platformName(platform)}`,
	body: 'Anything Pendi would notify you about can arrive as a direct message there, under the same quiet hours — this changes where a notice reaches you, not what gets sent. Billing notices stay off this channel, and Settings › Notifications is where you turn it back off.'
} as const;

/** "<label> on Discord" when the bot sent a name, else just the platform — the
 *  row's own doc: absent label means render the platform and the link's age. */
export function linkTitle(link: Pick<IntegrationLink, 'platform' | 'label'>): string {
	const name = platformName(link.platform);
	return link.label ? `${link.label} on ${name}` : name;
}

/** A quiet, human gap: "just now", "3 days ago". Days are the coarsest unit —
 *  past a month the exact date matters less than the fact that it is old. */
export function agoLabel(iso: string, nowMs: number): string {
	const then = Date.parse(iso);
	if (Number.isNaN(then)) return 'at some point';
	const secs = Math.max(0, Math.round((nowMs - then) / 1000));
	if (secs < 60) return 'just now';
	const mins = Math.round(secs / 60);
	if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
	const hours = Math.round(mins / 60);
	if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
	const days = Math.round(hours / 24);
	return `${days} day${days === 1 ? '' : 's'} ago`;
}

/**
 * The line under a connected link: when it was connected, and when it last did
 * anything for this person.
 *
 * The "last acted" half is the point. Something that can act in your name while
 * you are elsewhere owes you an audit line, and "never used it" is as meaningful
 * an answer as a timestamp.
 */
export function linkSubtitle(
	link: Pick<IntegrationLink, 'createdAt' | 'lastUsedAt'>,
	nowMs: number
): string {
	const connected = `Connected ${agoLabel(link.createdAt, nowMs)}`;
	return link.lastUsedAt
		? `${connected} · last acted for you ${agoLabel(link.lastUsedAt, nowMs)}`
		: `${connected} · hasn't acted for you yet`;
}
