// `:`-triggered emoji/sticker autocomplete for the TipTap composer. Rather than
// imperatively mounting a Svelte component from the framework-neutral
// @tiptap/suggestion render() hooks, the hooks drive a small reactive `$state`
// controller; <EmojiSuggestionPopup> (rendered inside message-editor.svelte)
// reads it. Matching is by shortcode OR keyword (so typing `surprised` can
// surface `:amazed:`), powered by the shared emoji catalog.
import { Extension } from '@tiptap/core';
import Suggestion from '@tiptap/suggestion';
import type { EmojiCatalogEntry } from '@pendi/types';
import { emojiCatalog } from '../../../emoji-catalog.svelte.js';

class EmojiSuggestionController {
	open = $state(false);
	items = $state<EmojiCatalogEntry[]>([]);
	index = $state(0);
	rect = $state<DOMRect | null>(null);
	#command: ((entry: EmojiCatalogEntry) => void) | null = null;

	start(
		items: EmojiCatalogEntry[],
		command: (entry: EmojiCatalogEntry) => void,
		rect: DOMRect | null
	): void {
		this.items = items;
		this.index = 0;
		this.rect = rect;
		this.#command = command;
		this.open = true;
	}

	update(
		items: EmojiCatalogEntry[],
		command: (entry: EmojiCatalogEntry) => void,
		rect: DOMRect | null
	): void {
		this.items = items;
		this.index = Math.min(this.index, Math.max(0, items.length - 1));
		this.rect = rect;
		// CRITICAL: adopt the fresh closure each keystroke. The one from onStart is
		// bound to the empty-query range (covers only ':'), so reusing it replaces
		// just the colon and leaves the typed query behind.
		this.#command = command;
	}

	close(): void {
		this.open = false;
		this.items = [];
		this.rect = null;
		this.#command = null;
	}

	pick(entry: EmojiCatalogEntry): void {
		this.#command?.(entry);
	}

	/** Returns true if the key was consumed (so the editor doesn't also act on it). */
	onKeyDown(event: KeyboardEvent): boolean {
		if (!this.open || this.items.length === 0) return false;
		switch (event.key) {
			case 'ArrowDown':
				this.index = (this.index + 1) % this.items.length;
				return true;
			case 'ArrowUp':
				this.index = (this.index - 1 + this.items.length) % this.items.length;
				return true;
			case 'Enter':
			case 'Tab':
				this.pick(this.items[this.index]);
				return true;
			case 'Escape':
				this.close();
				return true;
			default:
				return false;
		}
	}
}

export const emojiSuggestion = new EmojiSuggestionController();

export function EmojiSuggestion() {
	return Extension.create({
		name: 'emojiSuggestion',
		addProseMirrorPlugins() {
			return [
				Suggestion<EmojiCatalogEntry>({
					editor: this.editor,
					char: ':',
					allowSpaces: false,
					// Let the trigger ':' appear in the query so typing the SECOND
					// colon (`::` for a sticker) doesn't break the match and close the
					// popup — it stays open in sticker mode.
					allowToIncludeChar: true,
					startOfLine: false,
					// `:query` → emoji; `::query` → sticker. With a single ':' trigger,
					// the second colon lands in `query` as a leading ':', so strip it
					// for searching. The chosen item's image is the same either way —
					// syntax (`:` vs `::`) drives size, mirroring syr/syren.
					items: ({ query }) => {
						const q = query.startsWith(':') ? query.slice(1) : query;
						return emojiCatalog.search(q, 10);
					},
					command: ({ editor, props }) => {
						// Recompute the replace span from the LIVE doc rather than trust the
						// passed `range` (which can be a stale closure). Find the trailing
						// `:query` / `::query` ending at the caret and replace exactly that
						// with the emoji node + a trailing space, atomically.
						const { selection } = editor.state;
						const to = selection.$from.pos;
						const before = selection.$from.parent.textBetween(
							Math.max(0, selection.$from.parentOffset - 100),
							selection.$from.parentOffset,
							'\n',
							'￼'
						);
						const m = before.match(/:{1,2}[^\s:]*$/);
						const from = m ? to - m[0].length : to;
						const isSticker = !!m && m[0].startsWith('::');
						editor
							.chain()
							.focus()
							.insertContentAt({ from, to }, [
								{
									type: 'emoji',
									attrs: { name: props.shortcode, url: props.url, sticker: isSticker }
								},
								{ type: 'text', text: ' ' }
							])
							.run();
					},
					render: () => ({
						onStart: (p) => {
							emojiSuggestion.start(p.items, (e) => p.command(e), p.clientRect?.() ?? null);
						},
						onUpdate: (p) => {
							emojiSuggestion.update(p.items, (e) => p.command(e), p.clientRect?.() ?? null);
						},
						onKeyDown: (p) => emojiSuggestion.onKeyDown(p.event),
						onExit: () => {
							emojiSuggestion.close();
						}
					})
				})
			];
		}
	});
}
