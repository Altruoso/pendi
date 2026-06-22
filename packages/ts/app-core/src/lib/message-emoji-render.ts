// Read-path renderer for message text: turns `:shortcode:` / `::shortcode::`
// into inline emoji / block sticker tokens (resolved against the catalog) and
// runs the surrounding text through Markdown (bold/italic/code/links/lists via
// `marked`) sanitized with DOMPurify. Returns a token list (not one HTML blob)
// so the bubble can render emoji/stickers as interactive elements (the
// click-to-add tooltip) while still emitting rich text for the prose runs.
//
// The tokenizer is ported near-verbatim from syren's emoji-render.ts: stickers
// match first, overlapping emoji matches are dropped, unknown shortcodes are
// preserved as literal text. Markdown + sanitization run browser-side only
// (DOMPurify needs a DOM); during SSR the prose runs fall back to escaped text.
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import type { EmojiCatalogEntry } from '@pendi/types';

const STICKER_RE = /::([a-z0-9_+-]+)::/gi;
const EMOJI_RE = /(?<!:):([a-z0-9_+-]+):(?!:)/gi;

export type MessageToken =
	| { kind: 'html'; html: string }
	| { kind: 'emoji'; entry: EmojiCatalogEntry; shortcode: string; sticker: boolean }
	| { kind: 'unknown'; shortcode: string; sticker: boolean };

function escapeHtml(s: string): string {
	return s
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

let hookInstalled = false;
function ensureLinkHook(): void {
	if (hookInstalled || typeof window === 'undefined') return;
	// Open links in a new tab and never leak the opener (chat links are untrusted).
	DOMPurify.addHook('afterSanitizeAttributes', (node) => {
		if (node.tagName === 'A') {
			node.setAttribute('target', '_blank');
			node.setAttribute('rel', 'noopener noreferrer');
		}
	});
	hookInstalled = true;
}

/** Inline Markdown → sanitized HTML (browser); escaped plain text on the server. */
function inlineMarkdown(text: string): string {
	if (!text) return '';
	if (typeof window === 'undefined') return escapeHtml(text);
	ensureLinkHook();
	// Inline-only (bold/italic/code/strikethrough/links). `breaks:false` because the
	// bubble container is already `whitespace-pre-wrap`, so newlines render as-is.
	const raw = marked.parseInline(text, { async: false, gfm: true, breaks: false }) as string;
	return DOMPurify.sanitize(raw, {
		ALLOWED_TAGS: ['strong', 'em', 'b', 'i', 'code', 'a', 'del', 's', 'br', 'span'],
		ALLOWED_ATTR: ['href', 'title', 'target', 'rel']
	});
}

interface Match {
	start: number;
	end: number;
	shortcode: string;
	sticker: boolean;
}

/** Tokenize message text into prose + emoji/sticker segments for the bubble. */
export function renderMessageTokens(
	text: string,
	map: Map<string, EmojiCatalogEntry>
): MessageToken[] {
	if (!text) return [];
	const matches: Match[] = [];
	let m: RegExpExecArray | null;
	STICKER_RE.lastIndex = 0;
	while ((m = STICKER_RE.exec(text)) !== null) {
		matches.push({
			start: m.index,
			end: m.index + m[0].length,
			shortcode: m[1].toLowerCase(),
			sticker: true
		});
	}
	EMOJI_RE.lastIndex = 0;
	while ((m = EMOJI_RE.exec(text)) !== null) {
		const start = m.index;
		const end = m.index + m[0].length;
		// A `:x:` that sits inside a `::x::` sticker span is not a separate emoji.
		if (matches.some((x) => x.sticker && start >= x.start && end <= x.end)) continue;
		matches.push({ start, end, shortcode: m[1].toLowerCase(), sticker: false });
	}
	matches.sort((a, b) => a.start - b.start);

	const tokens: MessageToken[] = [];
	let cursor = 0;
	const pushText = (seg: string) => {
		if (seg) tokens.push({ kind: 'html', html: inlineMarkdown(seg) });
	};
	for (const mt of matches) {
		if (mt.start < cursor) continue; // overlapping leftover — skip
		if (mt.start > cursor) pushText(text.slice(cursor, mt.start));
		const entry = map.get(mt.shortcode);
		if (entry) {
			tokens.push({ kind: 'emoji', entry, shortcode: mt.shortcode, sticker: mt.sticker });
		} else {
			tokens.push({ kind: 'unknown', shortcode: mt.shortcode, sticker: mt.sticker });
		}
		cursor = mt.end;
	}
	if (cursor < text.length) pushText(text.slice(cursor));
	return tokens;
}

/** True when a message is ONLY stickers/emoji (so the bubble can render big). */
export function isEmojiOnly(tokens: MessageToken[]): boolean {
	const visible = tokens.filter((t) => !(t.kind === 'html' && t.html.trim() === ''));
	return visible.length > 0 && visible.every((t) => t.kind === 'emoji');
}
