// A TipTap block node for an embedded image / video in a journal entry. It
// stores a DURABLE `ref` — either `library:<id>` (an uploaded library item whose
// presigned GET url expires, so we never store the url) or an external https url
// (a Klipy GIF, already a stable CDN url). The transient `url` + `video` attrs are
// filled at render time by the editor's hydration pass (resolving `library:<id>`
// via the media library to a FRESH presigned url), so a saved entry's images keep
// working long after any presigned url would have expired.
//
// Serializes to Markdown as a standard image `![alt](ref)` (via @tiptap/markdown's
// `image` mapping), so the stored content is portable and round-trips; the editor
// re-resolves each ref on load. Image vs video is decided at hydrate time from the
// resolved media's type — never encoded in the Markdown.
import { Node, mergeAttributes } from '@tiptap/core';

export interface MediaInsert {
	/** Durable reference: `library:<id>` or an external https url. */
	ref: string;
	/** Display url known at insert time (skips the first resolve). */
	url?: string;
	/** Render as `<video>` rather than `<img>`. */
	video?: boolean;
	alt?: string;
}

declare module '@tiptap/core' {
	interface Commands<ReturnType> {
		media: {
			/** Insert an embedded image/video at the selection. */
			insertMedia: (entry: MediaInsert) => ReturnType;
		};
	}
}

// @tiptap/markdown reads these via getExtensionField; spread them in so they don't
// trip the base NodeConfig excess-property checks. `markdownName: 'image'` makes
// markdown image tokens (`![alt](ref)`) parse into this node.
const markdownSpec = {
	markdownName: 'image',
	renderMarkdown: (node: { attrs?: { ref?: string; alt?: string } }): string =>
		`![${node.attrs?.alt ?? ''}](${node.attrs?.ref ?? ''})`
} as Record<string, unknown>;

export const MediaNode = Node.create({
	name: 'media',
	group: 'block',
	atom: true,
	draggable: true,

	addAttributes() {
		return {
			// Durable; survives serialization (markdown src / data-ref on the DOM).
			ref: {
				default: '',
				parseHTML: (el) => el.getAttribute('data-ref') ?? el.getAttribute('src') ?? '',
				renderHTML: (attrs) => ({ 'data-ref': attrs.ref })
			},
			// Transient display url — never serialized; filled by the hydration pass.
			url: { default: '', rendered: false },
			// Transient; whether to render <video>. Resolved from the media's type.
			video: { default: false, rendered: false },
			alt: {
				default: '',
				parseHTML: (el) => el.getAttribute('alt') ?? '',
				renderHTML: (attrs) => (attrs.alt ? { alt: attrs.alt } : {})
			}
		};
	},

	parseHTML() {
		return [{ tag: 'img[src]' }, { tag: 'video[src]' }, { tag: 'img[data-ref]' }];
	},

	renderHTML({ node, HTMLAttributes }) {
		const url = (node.attrs.url as string) || '';
		// Un-hydrated (just loaded, ref not yet resolved): a calm skeleton, never a
		// broken-image glyph. The hydration pass swaps in the real element.
		if (!url) {
			return [
				'div',
				mergeAttributes(HTMLAttributes, {
					class: 'journal-media journal-media-loading',
					'aria-label': 'Loading media'
				})
			];
		}
		if (node.attrs.video) {
			return [
				'video',
				mergeAttributes(HTMLAttributes, {
					src: url,
					class: 'journal-media',
					controls: 'true',
					preload: 'metadata',
					playsinline: 'true'
				})
			];
		}
		return [
			'img',
			mergeAttributes(HTMLAttributes, {
				src: url,
				class: 'journal-media',
				loading: 'lazy',
				draggable: 'false'
			})
		];
	},

	addCommands() {
		return {
			insertMedia:
				(entry: MediaInsert) =>
				({ commands }) =>
					commands.insertContent({
						type: this.name,
						attrs: {
							ref: entry.ref,
							url: entry.url ?? '',
							video: !!entry.video,
							alt: entry.alt ?? ''
						}
					})
		};
	},

	...markdownSpec
});
