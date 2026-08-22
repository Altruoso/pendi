<script lang="ts">
	// THE article view for a feed item: the article's own content plus an explicit
	// "Open original", so every surface reads here first instead of jumping straight
	// out. The Reader tab, the "This day" digest tile and the journal page all share
	// this one copy on purpose. Bound `item` drives open/close.
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import { ExternalLink } from '@lucide/svelte';
	import DOMPurify from 'dompurify';
	import type { FeedItem } from '@pendi/types';
	import { prefs } from '../prefs.svelte.js';
	import { applyBionic } from '../bionic.js';

	let { item = $bindable(null) }: { item?: FeedItem | null } = $props();

	// The server-side sanitizer already restricts iframe hosts to known players, so
	// the client pass re-checks everything else and lets those media tags through.
	const clean = (html: string): string =>
		DOMPurify.sanitize(html, {
			ADD_TAGS: ['iframe', 'video', 'audio', 'source'],
			ADD_ATTR: ['allowfullscreen', 'frameborder', 'allow', 'controls', 'poster', 'preload']
		});
	const cleanForReading = (html: string): string =>
		prefs.current.bionic ? applyBionic(clean(html)) : clean(html);
	const timeAgo = (iso?: string): string => {
		if (!iso) return '';
		const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
		if (mins < 60) return `${mins}m`;
		const h = Math.round(mins / 60);
		if (h < 24) return `${h}h`;
		return `${Math.round(h / 24)}d`;
	};

	// Two image URLs are "the same asset" when they share origin+path, ignoring
	// resize query params, or just the filename — the same image off a CDN.
	function sameImage(a: string, b: string): boolean {
		if (!a || !b) return false;
		if (a === b) return true;
		try {
			const ua = new URL(a, location.href);
			const ub = new URL(b, location.href);
			if (ua.origin + ua.pathname === ub.origin + ub.pathname) return true;
			const fa = ua.pathname.split('/').pop();
			const fb = ub.pathname.split('/').pop();
			return !!fa && fa === fb;
		} catch {
			return false;
		}
	}

	/** Whether the article HTML already embeds the preview image, so the hero would
	 *  duplicate it — common with WordPress feeds that put og:image first in body. */
	function contentHasImage(html: string, imageUrl: string): boolean {
		if (!imageUrl || typeof DOMParser === 'undefined') return false;
		// DOMParser, not a detached div: an inert document is inspectable without the
		// browser fetching every image in the article to answer one question.
		const doc = new DOMParser().parseFromString(html, 'text/html');
		return [...doc.querySelectorAll('img')].some((img) => {
			if (sameImage(img.getAttribute('src') ?? '', imageUrl)) return true;
			const srcset = img.getAttribute('srcset') ?? '';
			return srcset.split(',').some((s) => sameImage(s.trim().split(/\s+/)[0] ?? '', imageUrl));
		});
	}

	const html = $derived(item ? cleanForReading(item.content || item.summary) : '');
	const showHero = $derived(
		!!item && !item.videoUrl && !!item.imageUrl && !contentHasImage(html, item.imageUrl)
	);
</script>

<ResponsiveModal
	open={item !== null}
	onOpenChange={(v) => !v && (item = null)}
	headed
	title={item?.title ?? ''}
	description={item
		? `${item.feedTitle}${item.publishedAt ? ` · ${timeAgo(item.publishedAt)} ago` : ''}`
		: undefined}
	class="sm:max-w-xl"
>
	{#if item}
		{#if item.videoUrl}
			{#if item.videoType?.startsWith('audio/')}
				<audio controls preload="metadata" src={item.videoUrl} class="w-full"></audio>
			{:else}
				<!-- svelte-ignore a11y_media_has_caption -->
				<video controls preload="metadata" src={item.videoUrl} class="w-full rounded-lg"></video>
			{/if}
		{:else if showHero}
			<!-- Many feeds carry the preview image only here and not in the content
			     HTML, so it is shown only when the body does not already embed it. -->
			<img
				src={item.imageUrl}
				alt=""
				class="max-h-72 w-full rounded-lg object-cover"
				loading="lazy"
				onerror={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')}
			/>
		{/if}
		<article
			class="prose-sm space-y-3 text-sm leading-relaxed [&_a]:underline [&_iframe]:aspect-video [&_iframe]:w-full [&_iframe]:rounded-lg [&_img]:rounded-lg [&_video]:w-full [&_video]:rounded-lg"
		>
			<!-- eslint-disable-next-line svelte/no-at-html-tags — sanitized server-side AND client-side -->
			{@html html}
		</article>
		{#if item.link}
			<div class="flex justify-end">
				<Button variant="outline" size="sm" class="gap-1.5" href={item.link} target="_blank">
					<ExternalLink class="size-3.5" /> Open original
				</Button>
			</div>
		{/if}
	{/if}
</ResponsiveModal>
