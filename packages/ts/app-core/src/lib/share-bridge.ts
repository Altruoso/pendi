/**
 * Native OS share bridge — the neutral contract app-core code talks to, provided by
 * the MOBILE shell only (web/desktop leave it undefined). Two directions:
 *
 * - OUT: `shareText` / `shareFile` open the platform share sheet so the user can hand
 *   a bit of text (e.g. a Pendi invite link) or a file to any contact/app. `shareText`
 *   backs the "Invite to Pendi" action; its presence doubles as the mobile-native
 *   signal for shared code (which otherwise can't tell it's on a phone).
 * - IN: Pendi is a share TARGET. When the user shares text/links/images/files INTO
 *   Pendi from another app, the native layer queues them; `getPendingShares` reads
 *   that queue (metadata only), `readSharedItem` pulls a blob's bytes lazily, and
 *   `clearPendingShares` drains it after a successful send. `onShare` is a best-effort
 *   foreground nudge — the reliable trigger is the `pendi://share` deep link.
 *
 * The IN methods are optional so the web shell can stay a no-op and `/share` renders
 * an unsupported/empty state there.
 */

export type SharedItemKind = 'text' | 'url' | 'image' | 'file';

/** One item another app handed to Pendi. Metadata only — bytes via `readSharedItem`. */
export interface SharedItem {
	/** Stable id within the current pending batch. */
	id: string;
	kind: SharedItemKind;
	/** Present for `text` / `url` items. */
	text?: string | null;
	/** Present for `url` items (the shared link). */
	url?: string | null;
	/** Original display name for `image` / `file` items. */
	name?: string | null;
	/** Best-effort MIME type for `image` / `file` items. */
	mimeType?: string | null;
	/** Size in bytes for `image` / `file` items, when known. */
	size?: number | null;
}

export interface SharePayload {
	items: SharedItem[];
}

export interface ShareBridge {
	/** Share plain text via the OS share sheet (no contacts permission needed —
	 *  the user picks the recipient/app in the system UI). */
	shareText(text: string): Promise<void>;
	/** Share a file by path/URL via the OS share sheet. */
	shareFile?(url: string, opts?: { mimeType?: string; title?: string }): Promise<void>;
	/** Items currently waiting to be shared INTO Pendi (metadata only, does not clear). */
	getPendingShares?(): Promise<SharePayload>;
	/** Raw bytes of a pending image/file item, fetched lazily at send time. */
	readSharedItem?(id: string): Promise<ArrayBuffer>;
	/** Drain the pending queue + delete copied blobs (only after a successful send). */
	clearPendingShares?(): Promise<void>;
	/** Best-effort subscription for shares arriving while the app is foregrounded. */
	onShare?(cb: (payload: SharePayload) => void): Promise<() => void>;
}
