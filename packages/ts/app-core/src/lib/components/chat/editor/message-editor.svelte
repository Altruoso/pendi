<script lang="ts">
	// TipTap-backed chat input: Markdown editing (bold/italic/code/links via
	// StarterKit input rules), inline custom emoji/sticker nodes, and the
	// `:`-autocomplete. Serializes to a Markdown string on send (the existing
	// `Message.text` wire). The vanilla Editor is built in onMount so it never
	// touches the DOM during SSR. Replaces the plain <Textarea> in the composer.
	import { onMount, onDestroy } from 'svelte';
	import { Editor } from '@tiptap/core';
	import StarterKit from '@tiptap/starter-kit';
	import { Markdown } from '@tiptap/markdown';
	import { EmojiNode, type EmojiInsert } from './emoji-node.js';
	import { EmojiSuggestion, emojiSuggestion } from './emoji-suggestion.svelte.js';
	import EmojiSuggestionPopup from './emoji-suggestion-popup.svelte';

	let {
		placeholder = 'Message…',
		enterToSend = true,
		disabled = false,
		onEnter,
		onUpdate
	}: {
		placeholder?: string;
		/** When true, Enter (no Shift) submits; otherwise it inserts a newline. */
		enterToSend?: boolean;
		disabled?: boolean;
		onEnter?: () => void;
		onUpdate?: (state: { empty: boolean }) => void;
	} = $props();

	let host = $state<HTMLDivElement | null>(null);
	let editor: Editor | null = null;
	let empty = $state(true);

	export function getMarkdown(): string {
		if (!editor) return '';
		// @tiptap/markdown augments Editor with getMarkdown(); fall back to text.
		const md = (editor as Editor & { getMarkdown?: () => string }).getMarkdown?.();
		return (md ?? editor.getText()).trim();
	}
	export function clear(): void {
		editor?.commands.clearContent(true);
	}
	export function focus(): void {
		editor?.commands.focus('end');
	}
	export function insertEmoji(entry: EmojiInsert): void {
		if (!editor) return;
		const { from } = editor.state.selection;
		// If the user is mid-typing a `:partial` / `::partial` right before the
		// caret (e.g. they reached for the picker instead of the autocomplete),
		// replace it so no leftover `:prayge` text remains. `::` forces sticker.
		const blockStart = editor.state.doc.resolve(from).start();
		const before = editor.state.doc.textBetween(blockStart, from, '\n', '');
		const m = /(:{1,2})([a-z0-9_+-]*)$/i.exec(before);
		const range = m ? { from: from - m[0].length, to: from } : { from, to: from };
		const sticker = m && m[1] === '::' ? true : entry.isSticker;
		editor
			.chain()
			.focus()
			.insertContentAt(range, [
				{ type: 'emoji', attrs: { name: entry.shortcode, url: entry.url, sticker } },
				{ type: 'text', text: ' ' }
			])
			.run();
	}
	export function isEmpty(): boolean {
		return editor?.isEmpty ?? true;
	}

	onMount(() => {
		const ed = new Editor({
			element: host!,
			extensions: [StarterKit, Markdown, EmojiNode, EmojiSuggestion()],
			content: '',
			editable: !disabled,
			editorProps: {
				attributes: { class: 'tiptap-input', role: 'textbox', 'aria-label': placeholder },
				handleKeyDown: (_view, event) => {
					if (event.key === 'Enter' && !event.shiftKey) {
						// Let the open suggestion popup consume Enter (select an emoji).
						if (emojiSuggestion.open) return false;
						if (!enterToSend) return false;
						event.preventDefault();
						onEnter?.();
						return true;
					}
					return false;
				}
			},
			onUpdate: ({ editor }) => {
				empty = editor.isEmpty;
				onUpdate?.({ empty });
			}
		});
		editor = ed;
		empty = ed.isEmpty;
		onUpdate?.({ empty });
	});

	onDestroy(() => editor?.destroy());

	$effect(() => {
		editor?.setEditable(!disabled);
	});
</script>

<div class="relative w-full">
	<div bind:this={host}></div>
	{#if empty}
		<span
			class="pointer-events-none absolute top-0 left-0 select-none text-sm text-muted-foreground"
			aria-hidden="true"
		>
			{placeholder}
		</span>
	{/if}
	<EmojiSuggestionPopup />
</div>
