/**
 * The neutral share contract app-core talks to, provided by the MOBILE shell
 * only. It runs both ways: OUT through the platform share sheet, and IN because
 * Pendi is itself a share TARGET — the native layer queues what another app
 * hands over, and `getPendingShares` / `readSharedItem` / `clearPendingShares`
 * read, fetch and drain that queue. `onShare` is a best-effort foreground nudge;
 * the reliable trigger is the `pendi://share` deep link.
 *
 * The IN methods are optional so the web shell can stay a no-op and `/share`
 * renders an unsupported state there.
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
	/** No contacts permission needed: the user picks the recipient in the OS UI. */
	shareText(text: string): Promise<void>;
	shareFile?(url: string, opts?: { mimeType?: string; title?: string }): Promise<void>;
	/** Metadata only, and does not clear the queue. */
	getPendingShares?(): Promise<SharePayload>;
	/** Raw bytes of a pending image/file item, fetched lazily at send time. */
	readSharedItem?(id: string): Promise<ArrayBuffer>;
	/** Drains the queue and deletes the copied blobs — only after a successful send. */
	clearPendingShares?(): Promise<void>;
	onShare?(cb: (payload: SharePayload) => void): Promise<() => void>;
}
