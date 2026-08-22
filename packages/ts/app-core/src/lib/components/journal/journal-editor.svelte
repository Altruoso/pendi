<script lang="ts">
	// The journal's WYSIWYG editor. Its media node stores a DURABLE `library:<id>`
	// ref, resolved to a fresh presigned url at render, so embeds never rot.
	import { onMount, onDestroy, type Snippet } from 'svelte';
	import Loader from '@pendi/ui/loader';
	import { Editor } from '@tiptap/core';
	import StarterKit from '@tiptap/starter-kit';
	import { Markdown } from '@tiptap/markdown';
	import { marked } from 'marked';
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
		ImagePlus
	} from '@lucide/svelte';
	import type { ClipItem, LibraryItem } from '@pendi/types';
	import { EmojiNode } from '../chat/editor/emoji-node.js';
	import { EmojiSuggestion } from '../chat/editor/emoji-suggestion.svelte.js';
	import EmojiSuggestionPopup from '../chat/editor/emoji-suggestion-popup.svelte';
	import MediaPicker from '../chat/media-picker.svelte';
	import { MediaNode, type MediaReplacement } from './media-node.js';
	import { mediaLibrary } from '../../media-library.svelte.js';
	import { emojiCatalog } from '../../emoji-catalog.svelte.js';
	import { uploadLibraryMedia } from '../../message-attachments.js';
	import { api } from '../../api.js';
	import { errorMessage } from '../../error-message.js';
	import { JOURNAL_ERROR } from './journal-copy.js';
	import { toast } from 'svelte-sonner';

	let {
		content = '',
		editable = true,
		onChange,
		toolbarEnd
	}: {
		/** Initial Markdown loaded into the editor once on mount. */
		content?: string;
		editable?: boolean;
		onChange?: (markdown: string) => void;
		/** Optional controls pinned to the right of the toolbar (e.g. a Preview/Edit
		 *  switch). When provided, the toolbar bar renders even in read-only mode so
		 *  the controls stay reachable; the formatting buttons remain edit-only. */
		toolbarEnd?: Snippet;
	} = $props();

	let host = $state<HTMLDivElement | null>(null);
	// Not $state: Svelte's deep proxy corrupts TipTap's internals. A separate `ready`
	// flag drives any post-mount UI.
	let editor: Editor | null = null;
	let ready = $state(false);
	let empty = $state(true);
	let uploading = $state(false);
	let marks = $state<Record<string, boolean>>({});

	function getMarkdown(): string {
		if (!editor) return '';
		const md = (editor as Editor & { getMarkdown?: () => string }).getMarkdown?.();
		return (md ?? editor.getText()).trim();
	}

	// Stored content is Markdown, rendered to HTML and loaded as the editor's initial
	// content so media round-trips through `<img>`, which MediaNode's parseHTML
	// matches. NOT @tiptap/markdown's own parse: it only runs under
	// `contentType: 'markdown'`, and marked's inline image tokenizer collapses
	// `![](ref)` to its alt text and DROPS the url. Standalone images are unwrapped
	// from their `<p>` so the block media node parses without a paragraph split.
	function mdToHtml(md: string): string {
		if (!md.trim()) return '';
		const html = marked.parse(md, { async: false }) as string;
		return html.replace(/<p>\s*(<img\b[^>]*>)\s*<\/p>/gi, '$1');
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

	// Re-runs a few times, because the media library and emoji catalog both resolve
	// asynchronously.
	function hydrate(): number {
		if (!editor) return 0;
		let pending = 0;
		const tr = editor.state.tr;
		let changed = false;

		editor.state.doc.descendants((node, pos) => {
			if (node.type.name !== 'media' || node.attrs.url) return;
			const ref = node.attrs.ref as string;
			if (!ref) return;
			if (/^https?:/i.test(ref)) {
				// The `video` kind isn't carried in the `![](url)` markdown, so a direct
				// url has to re-derive it from the extension or a saved clip rehydrates as
				// a broken <img>. Library refs recover it from the resolved item below.
				const video = !!node.attrs.video || /\.(mp4|webm|mov|m4v|ogv)(?:[?#]|$)/i.test(ref);
				tr.setNodeMarkup(pos, undefined, { ...node.attrs, url: ref, video });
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
			// `errorMessage`, not `e.message`: the upload's refusals are worth reading but
			// arrive wrapped in the wire line, as does a proxy's interstitial.
			toast.error(errorMessage(e, JOURNAL_ERROR.attachFile));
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

	// The chosen media goes back through the node's own `apply`, so only that node
	// swaps.
	let replaceInput = $state<HTMLInputElement | null>(null);
	let pendingReplace: ((next: MediaReplacement) => void) | null = null;
	function handleReplaceRequest(apply: (next: MediaReplacement) => void): void {
		pendingReplace = apply;
		replaceInput?.click();
	}
	function onReplacePicked(e: Event): void {
		const input = e.target as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		const apply = pendingReplace;
		pendingReplace = null; // a cancelled dialog leaves this null for the next request
		if (file && apply) void uploadAndReplace(file, apply);
	}
	async function uploadAndReplace(
		file: File,
		apply: (next: MediaReplacement) => void
	): Promise<void> {
		// The chip's Replace button isn't disabled mid-upload the way the toolbar's Add
		// button is, so guard here rather than silently dropping the request.
		if (uploading) {
			toast.error('Still finishing the last upload — try again in a moment.');
			return;
		}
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
			apply({
				ref: `library:${created.id}`,
				url: created.url,
				video: created.mimeType?.startsWith('video/') ?? false
			});
		} catch (e) {
			// Its own sentence: this path SWAPS a file in a block that stays put, so
			// "couldn't add" would send a person looking for something never on its way.
			toast.error(errorMessage(e, JOURNAL_ERROR.replaceFile));
		} finally {
			uploading = false;
		}
	}

	onMount(() => {
		const ed = new Editor({
			element: host!,
			extensions: [
				StarterKit,
				Markdown,
				EmojiNode,
				EmojiSuggestion(),
				MediaNode.configure({ requestReplace: handleReplaceRequest })
			],
			content: mdToHtml(content),
			editable,
			editorProps: {
				attributes: { class: 'journal-prose', role: 'textbox', 'aria-label': 'Journal entry' }
			},
			onUpdate: ({ editor, transaction }) => {
				empty = editor.isEmpty;
				refreshMarks();
				// The hydration pass dispatches doc transactions too, and autosaving those
				// re-saves identical content on open (and flashes "Saving").
				if (!transaction.getMeta('hydration')) onChange?.(getMarkdown());
			},
			onSelectionUpdate: refreshMarks,
			onTransaction: refreshMarks
		});
		editor = ed;
		// `.journal-preview` drives the media node views' chip↔media swap entirely
		// through CSS, so toggling modes never remounts the editor.
		ed.view.dom.classList.toggle('journal-preview', !editable);
		ready = true;
		empty = ed.isEmpty;
		refreshMarks();
		hydrateUntilSettled();
	});

	onDestroy(() => editor?.destroy());

	$effect(() => {
		if (!editor) return;
		// `emitUpdate = false`: toggling editability fires onUpdate by default, which
		// would loop through onChange → autosave → the content prop.
		if (editor.isEditable !== editable) editor.setEditable(editable, false);
		editor.view.dom.classList.toggle('journal-preview', !editable);
	});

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
	{#if editable || toolbarEnd}
		<div
			class="flex flex-wrap items-center gap-0.5 border-b bg-muted/30 px-2 py-1.5"
			role="toolbar"
			aria-label="Journal toolbar"
		>
			{#if editable}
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
						<Loader size="sm" />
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
			{/if}
			{#if toolbarEnd}
				<div class="ml-auto flex items-center">{@render toolbarEnd()}</div>
			{/if}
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

	<!-- Kept outside the toolbar block, so it is reachable whenever a chip is
	     expanded. -->
	<input
		bind:this={replaceInput}
		type="file"
		accept="image/*,video/*"
		class="hidden"
		onchange={onReplacePicked}
	/>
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

	/* ── Media: a compact chip while editing, the real media in preview. ──
	   The editor toggles `.journal-preview` on its root (this whole element); the
	   `.is-expanded` class lives on each media node. Visibility is pure CSS so the
	   edit↔preview swap is instant and never remounts the editor. */
	:global(.journal-media-node) {
		margin: 0.6em 0;
	}
	:global(.journal-media-node.is-selected .journal-media-chip),
	:global(.journal-media-node.is-selected .journal-media-frame) {
		outline: 2px solid color-mix(in oklab, var(--primary) 60%, transparent);
		outline-offset: 2px;
		border-radius: 0.6rem;
	}
	/* Chip (edit, collapsed) */
	:global(.journal-media-chip) {
		display: inline-flex;
		align-items: center;
		gap: 0.15rem;
		max-width: 100%;
		padding: 0.15rem;
		border: 1px solid var(--border);
		border-radius: 0.6rem;
		background: var(--muted);
	}
	:global(.journal-media-chip-open) {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		min-width: 0;
		max-width: 18rem;
		padding: 0.25rem 0.5rem;
		border: none;
		border-radius: 0.45rem;
		background: transparent;
		color: var(--foreground);
		font-size: 0.8rem;
		font-weight: 500;
		cursor: pointer;
	}
	:global(.journal-media-chip-open:hover) {
		background: var(--background);
	}
	:global(.journal-media-chip-icon) {
		display: inline-flex;
		flex: none;
		color: var(--muted-foreground);
	}
	:global(.journal-media-chip-label) {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	:global(.journal-media-chip-remove) {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 1.6rem;
		height: 1.6rem;
		border: none;
		border-radius: 0.4rem;
		background: transparent;
		color: var(--muted-foreground);
		cursor: pointer;
	}
	:global(.journal-media-chip-remove:hover) {
		background: var(--background);
		color: var(--destructive);
	}
	:global(.journal-media-icon) {
		width: 1rem;
		height: 1rem;
	}
	/* Frame (the real media + edit actions): hidden in edit until expanded. */
	:global(.journal-media-frame) {
		display: none;
	}
	:global(.journal-media-node.is-expanded .journal-media-frame) {
		display: block;
	}
	:global(.journal-media-node.is-expanded .journal-media-chip) {
		display: none;
	}
	:global(.journal-media-actions) {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-top: 0.4rem;
	}
	:global(.journal-media-actions button) {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.25rem 0.55rem;
		border: 1px solid var(--border);
		border-radius: 0.45rem;
		background: var(--muted);
		color: var(--foreground);
		font-size: 0.78rem;
		font-weight: 500;
		cursor: pointer;
	}
	:global(.journal-media-actions button:hover) {
		background: var(--background);
	}
	:global(.journal-media-actions .journal-media-icon) {
		width: 0.85rem;
		height: 0.85rem;
	}
	/* Preview: always show the media, never the chip or the edit actions. */
	:global(.journal-prose.journal-preview .journal-media-chip) {
		display: none;
	}
	:global(.journal-prose.journal-preview .journal-media-frame) {
		display: block;
	}
	:global(.journal-prose.journal-preview .journal-media-actions) {
		display: none;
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
