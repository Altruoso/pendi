import type { PendiRepositories } from '@pendi/data';
import {
	createReader,
	mapRawItems,
	type FetchedFeed,
	type NormalizedFeed,
	type NormalizedRawItem,
	type ReaderPorts
} from '@pendi/reader';
import type {
	CreateReaderFolderRequest,
	FeedItem,
	FeedRecommendation,
	FeedSubscription,
	ReaderFolder,
	ReaderState,
	SubscribeFeedRequest
} from '@pendi/types';
import { LOCAL_USER } from './local-core';

/**
 * The on-device RSS/Atom reader — the SAME `@pendi/reader` orchestration the
 * hosted `FeedsService` runs, wired here to @pendi/data repos + a WebView
 * `DOMParser` transport. The reader is deterministic (no AI, no server), so it
 * must work fully offline: this closes the "AI is a feature, never a gate" gap
 * where subscribe/refresh/items were server-only on-device.
 *
 * The one thing the server can't share is the tokenizer: `rss-parser` needs
 * Node http, which native Vite can't bundle, so `fetchAndParse` fetches through
 * the Tauri host fetch (CORS-free) and walks the XML with `DOMParser`, building
 * the same `NormalizedRawItem[]` the server hands to `mapRawItems`. Sanitization
 * is the identity here — the reader UI scrubs every feed body with DOMPurify at
 * render time, so on-device never ships the heavy `sanitize-html`.
 */
export function makeLocalReader(repos: PendiRepositories, fetchImpl: typeof globalThis.fetch) {
	// ── XML → NormalizedRawItem helpers (RSS 2.0 / RDF + Atom) ─────────────────

	/** Direct-child elements whose qualified OR local name matches. */
	const childrenNamed = (parent: Element, name: string): Element[] =>
		Array.from(parent.children).filter((c) => c.tagName === name || c.localName === name);

	/** Trimmed text of the first matching direct child, if non-empty. */
	const childText = (parent: Element, name: string): string | undefined => {
		const el = childrenNamed(parent, name)[0];
		return el?.textContent?.trim() || undefined;
	};

	/** Trimmed attribute value, if non-empty. */
	const attr = (el: Element | undefined, name: string): string | undefined =>
		el?.getAttribute(name)?.trim() || undefined;

	/** Media RSS elements by qualified name, falling back to a namespace match
	 *  (namespaced `getElementsByTagName('media:…')` works under application/xml,
	 *  but some feeds declare the prefix differently). */
	const mediaEls = (scope: Element, local: string): Element[] => {
		const byName = Array.from(scope.getElementsByTagName(`media:${local}`));
		if (byName.length) return byName;
		return Array.from(scope.getElementsByTagNameNS('*', local)).filter((e) => e.prefix === 'media');
	};

	const mediaThumbs = (scope: Element): { $?: { url?: string } }[] =>
		mediaEls(scope, 'thumbnail')
			.map((e) => ({ $: { url: attr(e, 'url') } }))
			.filter((m) => m.$.url);

	const mediaContents = (
		scope: Element
	): { $?: { url?: string; medium?: string; type?: string } }[] =>
		mediaEls(scope, 'content')
			.map((e) => ({
				$: { url: attr(e, 'url'), medium: attr(e, 'medium'), type: attr(e, 'type') }
			}))
			.filter((m) => m.$.url);

	const mediaGroupDesc = (scope: Element): string | undefined => {
		const group = mediaEls(scope, 'group')[0];
		if (!group) return undefined;
		return mediaEls(group, 'description')[0]?.textContent?.trim() || undefined;
	};

	/** Atom link: prefer rel="alternate", then a rel-less link, then the first. */
	const atomLink = (parent: Element): string | undefined => {
		const links = childrenNamed(parent, 'link');
		const chosen =
			links.find((l) => l.getAttribute('rel') === 'alternate') ??
			links.find((l) => !l.getAttribute('rel')) ??
			links[0];
		return attr(chosen, 'href');
	};

	const rssItemToRaw = (el: Element): NormalizedRawItem => {
		const description = childText(el, 'description');
		const raw: NormalizedRawItem = {
			guid: childText(el, 'guid'),
			link: childText(el, 'link'),
			title: childText(el, 'title'),
			pubDate: childText(el, 'pubDate'),
			// `content` carries the body html; `contentSnippet` feeds the summary
			// fallback (mirrors how rss-parser fills these from <description>).
			content: description,
			contentSnippet: description,
			'content:encoded': childText(el, 'content:encoded')
		};
		const enclosureEl = childrenNamed(el, 'enclosure')[0];
		if (enclosureEl) {
			raw.enclosure = { url: attr(enclosureEl, 'url'), type: attr(enclosureEl, 'type') };
		}
		const thumbs = mediaThumbs(el);
		if (thumbs.length) raw.mediaThumbnail = thumbs;
		const contents = mediaContents(el);
		if (contents.length) raw.mediaContent = contents;
		const groupDesc = mediaGroupDesc(el);
		if (groupDesc) raw.mediaGroup = { 'media:description': [groupDesc] };
		const itunesHref = attr(childrenNamed(el, 'itunes:image')[0], 'href');
		if (itunesHref) raw.itunesImage = { $: { href: itunesHref } };
		return raw;
	};

	const atomEntryToRaw = (el: Element): NormalizedRawItem => {
		const id = childText(el, 'id');
		const raw: NormalizedRawItem = {
			id,
			guid: id,
			link: atomLink(el),
			title: childText(el, 'title'),
			// Atom dates are RFC3339; Date.parse handles them via toIso.
			pubDate: childText(el, 'published') ?? childText(el, 'updated'),
			content: childrenNamed(el, 'content')[0]?.textContent?.trim() || undefined,
			summary: childrenNamed(el, 'summary')[0]?.textContent?.trim() || undefined
		};
		const thumbs = mediaThumbs(el);
		if (thumbs.length) raw.mediaThumbnail = thumbs;
		const contents = mediaContents(el);
		if (contents.length) raw.mediaContent = contents;
		const groupDesc = mediaGroupDesc(el);
		if (groupDesc) raw.mediaGroup = { 'media:description': [groupDesc] };
		return raw;
	};

	const parseFeedMeta = (scope: Element | null, isAtom: boolean): NormalizedFeed => {
		if (!scope) return {};
		const title = childText(scope, 'title');
		if (isAtom) return { title, link: atomLink(scope) };
		const imageUrl = childText(childrenNamed(scope, 'image')[0] ?? scope, 'url');
		return {
			title,
			link: childText(scope, 'link'),
			...(imageUrl ? { image: { url: imageUrl } } : {})
		};
	};

	/** Fetch + tokenize a feed with the WebView DOMParser (no Node http). Throws
	 *  a friendly Error on unparseable/non-feed XML (mirrors the server's
	 *  BadRequest message, minus the Nest type). */
	const fetchAndParse = async (url: string): Promise<FetchedFeed> => {
		const xml = await fetchImpl(url).then((r) => r.text());
		const doc = new DOMParser().parseFromString(xml, 'application/xml');
		const parseError = doc.getElementsByTagName('parsererror')[0];
		if (parseError) {
			const detail = parseError.textContent?.trim().split('\n')[0] ?? 'unparseable XML';
			throw new Error(`That doesn't look like a working RSS/Atom feed (${detail}).`);
		}
		const root = doc.documentElement;
		const isAtom = root?.localName === 'feed';
		const channel = doc.getElementsByTagName('channel')[0] ?? null;
		const itemEls = Array.from(
			isAtom ? doc.getElementsByTagName('entry') : doc.getElementsByTagName('item')
		);
		if (!isAtom && !channel && itemEls.length === 0) {
			throw new Error("That doesn't look like a working RSS/Atom feed (no channel or feed root).");
		}
		const meta = parseFeedMeta(isAtom ? root : channel, isAtom);
		const title = meta.title?.trim() || new URL(url).hostname;
		const raws = itemEls.map((el) => (isAtom ? atomEntryToRaw(el) : rssItemToRaw(el)));
		// Render-time DOMPurify handles safety, so sanitize is the identity here.
		const items = mapRawItems(raws, url, title, (h) => h);
		return {
			feed: {
				url,
				title,
				siteUrl: meta.link,
				imageUrl: meta.image?.url
			},
			items
		};
	};

	// ── Shared orchestration over @pendi/data repos ────────────────────────────

	const ports: ReaderPorts = {
		feeds: {
			upsertByUrl: (feed) => repos.feeds.upsertByUrl(feed),
			byIds: (ids) => repos.feeds.byIds(ids),
			patch: (feedId, data) => repos.feeds.patch(feedId, data)
		},
		items: {
			insertMany: (feedId, list) => repos.feedItems.insertMany(feedId, list),
			latestFor: (ids, limit, before) => repos.feedItems.latestFor(ids, limit, before)
		},
		subs: {
			upsert: (userId, feedId, extra) => repos.feedSubs.upsert(userId, feedId, extra),
			listFor: (userId) => repos.feedSubs.listFor(userId)
		},
		folders: { listFor: (userId) => repos.readerFolders.listFor(userId) },
		reads: {
			guidsFor: (userId) => repos.itemReads.guidsFor(userId),
			markMany: (userId, guids) => repos.itemReads.markMany(userId, guids)
		},
		// No fetch cache on-device, so bustCache is a no-op — always a live fetch.
		fetchAndParse: (feedUrl) => fetchAndParse(feedUrl),
		now: () => new Date().toISOString()
	};

	const reader = createReader(ports);

	// Curated starter feeds so the discover tab is never empty without a server /
	// key (the hosted door matches these to the profile via @pendi/presets).
	const RECOMMENDATIONS: FeedRecommendation[] = [
		{
			id: 'hacker-news',
			title: 'Hacker News',
			url: 'https://hnrss.org/frontpage',
			blurb: 'Startups, programming, and the tech front page.',
			tags: ['tech', 'startups']
		},
		{
			id: 'the-verge',
			title: 'The Verge',
			url: 'https://www.theverge.com/rss/index.xml',
			blurb: 'Technology, science, art, and culture.',
			tags: ['tech', 'culture']
		},
		{
			id: 'ars-technica',
			title: 'Ars Technica',
			url: 'https://feeds.arstechnica.com/arstechnica/index',
			blurb: 'In-depth technology news and analysis.',
			tags: ['tech', 'science']
		},
		{
			id: 'nasa',
			title: 'NASA Breaking News',
			url: 'https://www.nasa.gov/feed/',
			blurb: 'Missions, discoveries, and the view from space.',
			tags: ['science', 'space']
		},
		{
			id: 'bbc-news',
			title: 'BBC News',
			url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
			blurb: 'World news from the BBC.',
			tags: ['news', 'world']
		},
		{
			id: 'npr-news',
			title: 'NPR News',
			url: 'https://feeds.npr.org/1001/rss.xml',
			blurb: 'National and world coverage from NPR.',
			tags: ['news', 'world']
		},
		{
			id: 'wired',
			title: 'Wired',
			url: 'https://www.wired.com/feed/rss',
			blurb: 'How technology is shaping the future.',
			tags: ['tech', 'culture']
		},
		{
			id: 'smashing-magazine',
			title: 'Smashing Magazine',
			url: 'https://www.smashingmagazine.com/feed/',
			blurb: 'Design and development for the web.',
			tags: ['design', 'web']
		}
	];

	return {
		getReaderState: (): Promise<ReaderState> => reader.readerState(LOCAL_USER),
		getFeedItems: (query?: {
			feedId?: string;
			unreadOnly?: boolean;
			limit?: number;
			before?: { publishedAt: string; guid: string };
		}): Promise<FeedItem[]> => reader.itemsFor(LOCAL_USER, query),
		refreshFeeds: async (): Promise<{ added: number }> => ({
			added: await reader.refreshFor(LOCAL_USER)
		}),
		subscribeFeed: ({ url, folderId }: SubscribeFeedRequest): Promise<FeedSubscription> =>
			reader.subscribeByUrl(LOCAL_USER, url, folderId),
		markFeedItemsRead: (guids: string[] | 'all'): Promise<void> =>
			reader.markRead(LOCAL_USER, guids),

		// ── Folder / subscription CRUD — wired straight to the repos (the same
		//    operations the hosted controller performs directly, no service) ──────
		unsubscribeFeed: (feedId: string): Promise<void> => repos.feedSubs.remove(LOCAL_USER, feedId),
		updateSubscription: (
			feedId: string,
			patch: { folderId?: string | null; order?: number }
		): Promise<void> => repos.feedSubs.patch(LOCAL_USER, feedId, patch),
		reorderSubscriptions: async (folderId: string | null, feedIds: string[]): Promise<void> => {
			for (let i = 0; i < feedIds.length; i++) {
				await repos.feedSubs.patch(LOCAL_USER, feedIds[i], { folderId, order: i });
			}
		},
		createFolder: async ({ name }: CreateReaderFolderRequest): Promise<ReaderFolder> => {
			const existing = await repos.readerFolders.listFor(LOCAL_USER);
			const folder: ReaderFolder = { id: crypto.randomUUID(), name, order: existing.length };
			await repos.readerFolders.upsert(LOCAL_USER, folder);
			return folder;
		},
		renameFolder: (id: string, { name }: CreateReaderFolderRequest): Promise<void> =>
			repos.readerFolders.patch(LOCAL_USER, id, { name }),
		deleteFolder: async (id: string): Promise<void> => {
			// Its feeds drop back to the top level, then the folder goes.
			await repos.feedSubs.clearFolder(LOCAL_USER, id);
			await repos.readerFolders.remove(LOCAL_USER, id);
		},
		reorderFolders: async (ids: string[]): Promise<void> => {
			for (let i = 0; i < ids.length; i++) {
				await repos.readerFolders.patch(LOCAL_USER, ids[i], { order: i });
			}
		},
		getFeedRecommendations: async (): Promise<FeedRecommendation[]> => RECOMMENDATIONS
	};
}

export type LocalReader = ReturnType<typeof makeLocalReader>;
