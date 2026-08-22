// The Settings › Integrations page, minus the markup — a plain module rather
// than the `.svelte` file, so the decisions can be tested without a component
// runtime.

import type {
	ApproveIntegrationLinkRequest,
	ChatPlatformKind,
	IntegrationLink
} from '@pendi/types';
import { isGone } from './api-errors.js';

/** How each platform is written for a person. Only this map (and an adapter)
 *  ever spells a brand, so adding one is a value here, never a shape change. */
const PLATFORM_NAMES: Record<ChatPlatformKind, string> = {
	discord: 'Discord'
};

export function platformName(p: ChatPlatformKind): string {
	return PLATFORM_NAMES[p] ?? p;
}

/** `asking` is the only state with a button, and only a successful peek reaches
 *  it. There is deliberately no state that approves on arrival: a URL that
 *  granted access by being opened would make every forwarded link a handover. */
export type ApprovalView =
	| { kind: 'none' }
	| { kind: 'loading' }
	| { kind: 'asking'; platform: ChatPlatformKind; label?: string }
	| { kind: 'approving'; platform: ChatPlatformKind; label?: string }
	| { kind: 'approved'; platform: ChatPlatformKind; label?: string }
	| { kind: 'expired' }
	| { kind: 'failed' };

/** Just the two calls this module makes, so a test can hand it doubles. */
export interface ApprovalPort {
	getIntegrationLinkRequest(code: string): Promise<{ platform: ChatPlatformKind; label?: string }>;
	approveIntegrationLink(input: ApproveIntegrationLinkRequest): Promise<IntegrationLink>;
}

/** A 404 means the code is spent, expired, or was never real. The server
 *  deliberately does not distinguish them — an endpoint that did would be an
 *  oracle for guessing codes — and all three have one answer for the reader: ask
 *  the bot for a fresh link. */
const isMissing = isGone;

/** Runs BEFORE any button is drawn — a person cannot consent to something they
 *  cannot see. The peek does not spend the code; approving does. */
export async function peekApproval(port: ApprovalPort, code: string): Promise<ApprovalView> {
	try {
		const info = await port.getIntegrationLinkRequest(code);
		return { kind: 'asking', platform: info.platform, label: info.label };
	} catch (err) {
		return isMissing(err) ? { kind: 'expired' } : { kind: 'failed' };
	}
}

/** The approval page is the one moment a real browser is present, so it is the
 *  only chance to learn which day "today" is for this person — a bot command
 *  that buckets by the wrong day is a wrong answer, not a cosmetic one.
 *  Undefined where the environment cannot say, which the request reads as
 *  "don't send it". */
export function browserTimezone(): string | undefined {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
	} catch {
		return undefined;
	}
}

/**
 * **`chatNudges` is omitted rather than sent as `false`.** The field turns the
 * channel ON and never off, so absent and `false` are the same request
 * (`ApproveIntegrationLinkRequest` documents it). Sending `false` would dress a
 * no-op as an instruction, and the next reader of a captured payload would
 * reasonably conclude an unticked box revokes a permission. It does not: the
 * only place a granted yes comes off is Settings › Notifications.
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
 * Single-use, so a failure means asking the bot for a new link rather than
 * pressing the button again — a failed approval lands on the same "expired" card
 * a spent code does.
 *
 * The two consents travel together because one card answers both, but they are
 * not the same grant: `code` is "this may act as me", `chatNudges` is "and it
 * may speak first".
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
 * The second consent on the approval card. Every clause of the body is a claim
 * about the API's chat-nudge sink and is answerable there: `BusChatNudgeSink`
 * sends the DM, its third gate reads the same stored `NotificationQuietHours`
 * the device path uses, `notifyUsers` has already decided who hears anything
 * before the sink is reached (so the channel only subtracts), and
 * `isChatNudgeExcluded` holds billing back.
 *
 * **The last clause must never be dropped.** This box only ever grants, so it
 * cannot be the off switch; copy that let somebody believe it was would leave
 * them unticking a box that changes nothing while the DMs continue.
 */
export const CHAT_NUDGE_CONSENT = {
	label: (platform: ChatPlatformKind): string =>
		`Let Pendi message me on ${platformName(platform)}`,
	body: 'Anything Pendi would notify you about can arrive as a direct message there, under the same quiet hours — this changes where a notice reaches you, not what gets sent. Billing notices stay off this channel, and Settings › Notifications is where you turn it back off.'
} as const;

/** Falls back to the platform alone when the bot sent no name. */
export function linkTitle(link: Pick<IntegrationLink, 'platform' | 'label'>): string {
	const name = platformName(link.platform);
	return link.label ? `${link.label} on ${name}` : name;
}

/** "just now", "3 days ago". DAYS are the coarsest unit: past a month the exact
 *  date matters less than the fact that it is old. */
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

/** The "last acted" half is the point: something that can act in your name
 *  while you are elsewhere owes you an audit line, and "never used it" is as
 *  meaningful an answer as a timestamp. */
export function linkSubtitle(
	link: Pick<IntegrationLink, 'createdAt' | 'lastUsedAt'>,
	nowMs: number
): string {
	const connected = `Connected ${agoLabel(link.createdAt, nowMs)}`;
	return link.lastUsedAt
		? `${connected} · last acted for you ${agoLabel(link.lastUsedAt, nowMs)}`
		: `${connected} · hasn't acted for you yet`;
}
