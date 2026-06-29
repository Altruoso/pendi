<script lang="ts">
	// The journal's WYSIWYG editor — a fuller TipTap than the chat composer: the
	// same StarterKit (headings, lists, quote, code, rules, bold/italic/underline/
	// strike) but with a visible formatting toolbar, plus the reused custom emoji/
	// sticker node + `:`-autocomplete, the Klipy GIF picker, image/video upload, and
	// a custom media node that stores a DURABLE `library:<id>` ref (resolved to a
	// fresh presigned url at render, so embeds never rot). Serializes to Markdown.
	// Emits `onChange(markdown)` on every edit; the compose surface autosaves it.
	import { onMount, onDestroy } from 'svelte';
	import { Editor } from '@tiptap/core';
	import StarterKit from '@tiptap/starter-kit';
	import { Markdown } from '@tiptap/markdown';
	import {
		Bold,
		Italic,
		Underline as UnderlineIcon,
		Strikethrough,
		Heading1,
		Heading2,
		List,
		ListOrdered,
		Quote,
		Code,
		Minus,
		ImagePlus,
		LoaderCircle
	} from '@lucide/svelte';
	import type { ClipItem, LibraryItem } from '@pendi/types';
	import { EmojiNode } from '../chat/editor/emoji-node.js';
	import { EmojiSuggestion } from '../chat/editor/emoji-suggestion.svelte.js';
	import EmojiSuggestionPopup from '../chat/editor/emoji-suggestion-popup.svelte';
	import MediaPicker from '../chat/media-picker.svelte';
	import { MediaNode } from './media-node.js';
	import { mediaLibrary } from '../../media-library.svelte.js';
	import { emojiCatalog } from '../../emoji-catalog.svelte.js';
	import { uploadLibraryMedia } from '../../message-attachments.js';
	import { api } from '../../api.js';
	import { toast } from 'svelte-sonner';

	let {
		content = '',
		editable = true,
		onChange
	}: {
		/** Initial Markdown loaded into the editor once on mount. */
		content?: string;
		editable?: boolean;
		onChange?: (markdown: string) => void;
	} = $props();

	let host = $state<HTMLDivElement | null>(null);
	// Not $state: Svelte's deep proxy would corrupt TipTap's internals (the chat
	// editor avoids it too). A separate `ready` flag drives any post-mount UI.
	let editor: Editor | null = null;
	let ready = $state(false);
	let empty = $state(true);
	let uploading = $state(false);
	// Active formatting state, refreshed on every transaction (toolbar highlights).
	let marks = $state<Record<string, boolean>>({});

	function getMarkdown(): string {
		if (!editor) return '';
		const md = (editor as Editor & { getMarkdown?: () => string }).getMarkdown?.();
		return (md ?? editor.getText()).trim();
	}

	function refreshMarks(): void {
		if (!editor) return;
		marks = {
			bold: editor.isActive('bold'),
			italic: editor.isActive('italic'),
			underline: editor.isActive('underline'),
			strike: editor.isActive('strike'),
			h1: editor.isActive('heading', { level: 1 }),
			h2: editor.isActive('heading', { level: 2 }),
			bullet: editor.isActive('bulletList'),
			ordered: editor.isActive('orderedList'),
			quote: editor.isActive('blockquote'),
			code: editor.isActive('codeBlock')
		};
	}

	// ── Hydration: fill transient url/video on media nodes + turn saved
	//    `:code:` / `::code::` text back into live emoji nodes. Both re-run a few
	//    times because the media library + emoji catalog resolve asynchronously. ──
	function hydrate(): number {
		if (!editor) return 0;
		let pending = 0;
		const tr = editor.state.tr;
		let changed = false;

		// Media: resolve refs to a display url (+ video flag).
		editor.state.doc.descendants((node, pos) => {
			if (node.type.name !== 'media' || node.attrs.url) return;
			const ref = node.attrs.ref as string;
			if (!ref) return;
			if (/^https?:/i.test(ref)) {
				tr.setNodeMarkup(pos, undefined, { ...node.attrs, url: ref });
				changed = true;
			} else if (ref.startsWith('library:')) {
				const m = mediaLibrary.resolve(ref.slice('library:'.length));
				if (m) {
					tr.setNodeMarkup(pos, undefined, { ...node.attrs, url: m.url, video: m.isVideo });
					changed = true;
				} else if (m === undefined) {
					pending++;
				}
			}
		});

		// Emoji/stickers: replace shortcode text with live emoji nodes.
		const cat = emojiCatalog.self();
		if (cat.loading) pending++;
		else if (cat.map.size) {
			const re = /(::?)([a-z0-9_+-]+)\1/gi; // :code: or ::code::
			editor.state.doc.descendants((node, pos) => {
				if (!node.isText || !node.text) return;
				const text = node.text;
				let mm: RegExpExecArray | null;
				re.lastIndex = 0;
				while ((mm = re.exec(text))) {
					const sticker = mm[1] === '::';
					const entry = cat.map.get(mm[2]);
					if (!entry) continue;
					const from = pos + mm.index;
					const to = from + mm[0].length;
					tr.replaceWith(
						tr.mapping.map(from),
						tr.mapping.map(to),
						editor!.schema.nodes.emoji.create({
							name: mm[2],
							url: entry.url,
							sticker: sticker || entry.isSticker
						})
					);
					changed = true;
				}
			});
		}

		if (changed) editor.view.dispatch(tr.setMeta('addToHistory', false).setMeta('hydration', true));
		return pending;
	}

	function hydrateUntilSettled(tries = 0): void {
		const pending = hydrate();
		if (pending > 0 && tries < 12) setTimeout(() => hydrateUntilSettled(tries + 1), 250);
	}

	// ── Insertions ──────────────────────────────────────────────────────────
	function insertClip(item: ClipItem): void {
		if (!editor) return;
		const isVideo = item.kind === 'clip';
		const src = isVideo && item.mp4Url ? item.mp4Url : item.url;
		editor.chain().focus().insertMedia({ ref: src, url: src, video: isVideo }).run();
	}

	function insertSavedGif(item: LibraryItem): void {
		if (!editor) return;
		mediaLibrary.prime(item);
		editor
			.chain()
			.focus()
			.insertMedia({
				ref: `library:${item.id}`,
				url: item.url,
				video: item.mimeType?.startsWith('video/') ?? false
			})
			.run();
	}

	async function uploadAndInsert(file: File): Promise<void> {
		if (!editor || uploading) return;
		uploading = true;
		try {
			const up = await uploadLibraryMedia(file);
			const created = await api.createLibraryItem({
				rawKey: up.rawKey,
				kind: 'media',
				scope: 'user',
				keywords: [],
				mimeType: up.mimeType,
				...(up.width ? { width: up.width } : {}),
				...(up.height ? { height: up.height } : {}),
				...(up.durationMs != null ? { durationMs: up.durationMs } : {})
			});
			mediaLibrary.prime(created);
			editor
				.chain()
				.focus()
				.insertMedia({
					ref: `library:${created.id}`,
					url: created.url,
					video: created.mimeType?.startsWith('video/') ?? false
				})
				.run();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : "Couldn't add that file.");
		} finally {
			uploading = false;
		}
	}

	let fileInput = $state<HTMLInputElement | null>(null);
	function onFilePicked(e: Event): void {
		const input = e.target as HTMLInputElement;
		const file = input.files?.[0];
		if (file) void uploadAndInsert(file);
		input.value = '';
	}

	onMount(() => {
		const ed = new Editor({
			element: host!,
			extensions: [StarterKit, Markdown, EmojiNode, EmojiSuggestion(), MediaNode],
			content,
			editable,
			editorProps: {
				attributes: { class: 'journal-prose', role: 'textbox', 'aria-label': 'Journal entry' }
			},
			onUpdate: ({ editor, transaction }) => {
				empty = editor.isEmpty;
				refreshMarks();
				// The on-load hydration pass (resolving media + emoji) dispatches doc
				// transactions too; skip autosave for those so opening an entry doesn't
				// spuriously re-save identical content (and flash "Saving").
				if (!transaction.getMeta('hydration')) onChange?.(getMarkdown());
			},
			onSelectionUpdate: refreshMarks,
			onTransaction: refreshMarks
		});
		editor = ed;
		ready = true;
		empty = ed.isEmpty;
		refreshMarks();
		hydrateUntilSettled();
	});

	onDestroy(() => editor?.destroy());

	$effect(() => {
		// `emitUpdate = false`: toggling editability must NOT fire onUpdate (its default),
		// or it would trip onChange → autosave → the content prop and loop. Guarded so it
		// only runs on a real change.
		if (editor && editor.isEditable !== editable) editor.setEditable(editable, false);
	});

	// Toolbar command helpers (no-ops until the editor mounts).
	const cmd = {
		bold: () => editor?.chain().focus().toggleBold().run(),
		italic: () => editor?.chain().focus().toggleItalic().run(),
		underline: () => editor?.chain().focus().toggleUnderline().run(),
		strike: () => editor?.chain().focus().toggleStrike().run(),
		h1: () => editor?.chain().focus().toggleHeading({ level: 1 }).run(),
		h2: () => editor?.chain().focus().toggleHeading({ level: 2 }).run(),
		bullet: () => editor?.chain().focus().toggleBulletList().run(),
		ordered: () => editor?.chain().focus().toggleOrderedList().run(),
		quote: () => editor?.chain().focus().toggleBlockquote().run(),
		code: () => editor?.chain().focus().toggleCodeBlock().run(),
		rule: () => editor?.chain().focus().setHorizontalRule().run()
	};
</script>

{#snippet tbtn(label: string, Icon: typeof Bold, run: () => void, active = false)}
	<button
		type="button"
		title={label}
		aria-label={label}
		aria-pressed={active}
		class="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-pressed:bg-primary/15 aria-pressed:text-primary"
		onclick={run}
	>
		<Icon class="size-4" />
	</button>
{/snippet}

<div class="flex h-full min-h-0 flex-col">
	{#if editable}
		<div
			class="flex flex-wrap items-center gap-0.5 border-b bg-muted/30 px-2 py-1.5"
			role="toolbar"
			aria-label="Formatting"
		>
			{@render tbtn('Bold', Bold, cmd.bold, marks.bold)}
			{@render tbtn('Italic', Italic, cmd.italic, marks.italic)}
			{@render tbtn('Underline', UnderlineIcon, cmd.underline, marks.underline)}
			{@render tbtn('Strikethrough', Strikethrough, cmd.strike, marks.strike)}
			<span class="mx-1 h-5 w-px bg-border"></span>
			{@render tbtn('Heading', Heading1, cmd.h1, marks.h1)}
			{@render tbtn('Subheading', Heading2, cmd.h2, marks.h2)}
			{@render tbtn('Bullet list', List, cmd.bullet, marks.bullet)}
			{@render tbtn('Numbered list', ListOrdered, cmd.ordered, marks.ordered)}
			{@render tbtn('Quote', Quote, cmd.quote, marks.quote)}
			{@render tbtn('Code block', Code, cmd.code, marks.code)}
			{@render tbtn('Divider', Minus, cmd.rule)}
			<span class="mx-1 h-5 w-px bg-border"></span>
			{#if ready}
				<MediaPicker
					onpick={insertClip}
					oninsertemoji={(entry) => editor?.chain().focus().insertEmoji(entry).run()}
					onpicklibrary={insertSavedGif}
				/>
			{/if}
			<button
				type="button"
				title="Add image or video"
				aria-label="Add image or video"
				class="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
				disabled={uploading}
				onclick={() => fileInput?.click()}
			>
				{#if uploading}
					<LoaderCircle class="size-4 animate-spin" />
				{:else}
					<ImagePlus class="size-4" />
				{/if}
			</button>
			<input
				bind:this={fileInput}
				type="file"
				accept="image/*,video/*"
				class="hidden"
				onchange={onFilePicked}
			/>
		</div>
	{/if}

	<div class="relative min-h-0 flex-1 overflow-auto">
		<div bind:this={host} class="h-full"></div>
		{#if empty && editable}
			<span
				class="pointer-events-none absolute top-4 left-4 select-none text-sm text-muted-foreground"
				aria-hidden="true"
			>
				How did today go? Write it down.
			</span>
		{/if}
		<EmojiSuggestionPopup />
	</div>
</div>

<style>
	:global(.journal-prose) {
		min-height: 100%;
		padding: 1rem;
		outline: none;
		font-size: 0.95rem;
		line-height: 1.65;
	}
	:global(.journal-prose:focus) {
		outline: none;
	}
	:global(.journal-prose h1) {
		font-size: 1.5rem;
		font-weight: 600;
		margin: 0.8em 0 0.3em;
		line-height: 1.25;
	}
	:global(.journal-prose h2) {
		font-size: 1.2rem;
		font-weight: 600;
		margin: 0.7em 0 0.3em;
	}
	:global(.journal-prose p) {
		margin: 0.4em 0;
	}
	:global(.journal-prose ul),
	:global(.journal-prose ol) {
		margin: 0.4em 0;
		padding-left: 1.4em;
	}
	:global(.journal-prose ul) {
		list-style: disc;
	}
	:global(.journal-prose ol) {
		list-style: decimal;
	}
	:global(.journal-prose blockquote) {
		border-left: 3px solid var(--border);
		padding-left: 0.8em;
		color: var(--muted-foreground);
		margin: 0.5em 0;
	}
	:global(.journal-prose pre) {
		background: var(--muted);
		border-radius: 0.5rem;
		padding: 0.7em 0.9em;
		overflow-x: auto;
		font-size: 0.85em;
	}
	:global(.journal-prose code) {
		font-family: ui-monospace, monospace;
		font-size: 0.88em;
	}
	:global(.journal-prose hr) {
		border: none;
		border-top: 1px solid var(--border);
		margin: 1em 0;
	}
	:global(.journal-prose a) {
		color: var(--primary);
		text-decoration: underline;
	}
	:global(.journal-prose .custom-emoji) {
		display: inline-block;
		height: 1.4em;
		vertical-align: -0.25em;
	}
	:global(.journal-prose .custom-sticker) {
		display: block;
		height: 7rem;
		max-width: 8rem;
	}
	:global(.journal-prose .journal-media) {
		display: block;
		max-width: 100%;
		max-height: 22rem;
		border-radius: 0.6rem;
		margin: 0.6em 0;
	}
	:global(.journal-prose .journal-media-loading) {
		height: 10rem;
		width: 100%;
		max-width: 18rem;
		border-radius: 0.6rem;
		margin: 0.6em 0;
		background: var(--muted);
		animation: journal-pulse 1.4s ease-in-out infinite;
	}
	@keyframes journal-pulse {
		0%,
		100% {
			opacity: 0.5;
		}
		50% {
			opacity: 0.85;
		}
	}
</style>
