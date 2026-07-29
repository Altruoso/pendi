/**
 * JSON-LD node builders.
 *
 * Why this exists: the landing shipped with zero structured data, so Google had
 * nothing to attach the string "Pendi" to. Without an Organization/WebSite pair
 * the SERP falls back to rendering the bare host ("pendi.io") as the site name,
 * and without a SoftwareApplication node the page is just prose about a product
 * rather than a described product. Both are cheap to state and expensive to
 * omit when two same-named products already rank above you.
 *
 * Everything is keyed by a stable `@id` so nodes can reference each other
 * instead of being restated. `@id` values are URLs with a fragment, which is the
 * convention Google's own examples use.
 */
import { ORIGIN, PUBLISHER, DEMO_VIDEO, abs, APP_URL, DISCORD_URL } from '$lib/site';

export const ID = {
	org: `${ORIGIN}/#organization`,
	site: `${ORIGIN}/#website`,
	app: `${ORIGIN}/#software`,
	video: `${ORIGIN}/#demo-video`
} as const;

type Node = Record<string, unknown>;

/**
 * Altruoso as the publisher, Pendi as the brand it publishes. Kept separate on
 * purpose: conflating them would claim the company is the app, and the app's
 * reviews/offers would attach to the wrong entity.
 */
export function organization(): Node {
	return {
		'@type': 'Organization',
		'@id': ID.org,
		name: PUBLISHER.name,
		url: PUBLISHER.url,
		logo: abs('/icon-512.png'),
		brand: { '@type': 'Brand', name: 'Pendi', logo: abs('/icon-512.png') },
		sameAs: [DISCORD_URL, 'https://www.producthunt.com/products/pendi-a-day-actually-worth-living']
	};
}

/**
 * `name` here is what Google uses for the site-name line above the blue link.
 * `alternateName` catches the ways people actually type it.
 */
export function website(): Node {
	return {
		'@type': 'WebSite',
		'@id': ID.site,
		url: abs('/'),
		name: 'Pendi',
		alternateName: ['Pendi App', 'Pendi day planner', 'pendi.io'],
		description:
			'Pendi is an AI day planner that places your whole day against a circadian energy model rather than an empty grid.',
		inLanguage: 'en',
		publisher: { '@id': ID.org }
	};
}

/**
 * The product itself. `featureList` is the machine-readable version of what the
 * page says in prose; `offers` states the free tier explicitly, because "is it
 * free" is the single most common qualifier people add to an app-name query.
 */
export function softwareApplication(): Node {
	return {
		'@type': 'SoftwareApplication',
		'@id': ID.app,
		name: 'Pendi',
		alternateName: 'Pendi day planner',
		applicationCategory: 'ProductivityApplication',
		applicationSubCategory: 'Day planner and daily schedule app',
		operatingSystem: 'Web, iOS, Android, macOS, Windows, Linux',
		url: abs('/'),
		installUrl: APP_URL,
		softwareHelp: abs('/faq'),
		inLanguage: 'en',
		image: abs('/og.png'),
		screenshot: [abs('/og.png')],
		author: { '@id': ID.org },
		publisher: { '@id': ID.org },
		offers: {
			'@type': 'Offer',
			price: '0',
			priceCurrency: 'USD',
			availability: 'https://schema.org/InStock',
			description:
				'Free to start. The deterministic scheduling engine runs with no AI keys configured; the AI layer is an optional paid add-on and every AI touch is opt-in.'
		},
		featureList: [
			'Two-process circadian energy model (Borbely) that predicts alertness across the day and places demanding work at your peaks',
			'Whole-day planning: sleep, meals, wind-down, movement and rest are first-class blocks, not leftovers',
			'Plain-language edits that move real blocks and show every action taken',
			'Weather drawn on the timeline, cross-checked across forecast models, with indoor substitutions',
			'Project planning with PERT three-point estimates, a single pooled CCPM buffer, and a P50/P85 finish range from a 5,000-iteration Monte Carlo',
			'Attention-style dials: activation scaffolds, transition buffers, and load shaping without labels or diagnoses',
			'Show, anime, manga and game tracking with backlogs sized in real minutes',
			'Built-in RSS reader whose feed list stays on your device',
			'Opt-in free/busy sharing with friends and group project splitting',
			'Subscribable .ics feed of your standing schedule',
			'No streaks, no guilt, no manufactured urgency'
		],
		isAccessibleForFree: true,
		accessibilityFeature: [
			'highContrastDisplay',
			'displayTransformability',
			'alternativeText',
			'readingOrder'
		]
	};
}

/** The demo. Google is already showing a video block for this query set. */
export function videoObject(): Node {
	return {
		'@type': 'VideoObject',
		'@id': ID.video,
		name: DEMO_VIDEO.name,
		description: DEMO_VIDEO.description,
		thumbnailUrl: [abs('/demo-poster.jpg')],
		uploadDate: DEMO_VIDEO.uploadDate,
		duration: DEMO_VIDEO.duration,
		embedUrl: `https://www.youtube-nocookie.com/embed/${DEMO_VIDEO.id}`,
		contentUrl: `https://www.youtube.com/watch?v=${DEMO_VIDEO.id}`,
		publisher: { '@id': ID.org },
		about: { '@id': ID.app }
	};
}

export function webPage(opts: {
	path: string;
	title: string;
	description: string;
	/** ISO date. Omit on pages with no meaningful revision date. */
	modified?: string;
}): Node {
	return {
		'@type': 'WebPage',
		'@id': `${abs(opts.path)}#webpage`,
		url: abs(opts.path),
		name: opts.title,
		description: opts.description,
		isPartOf: { '@id': ID.site },
		about: { '@id': ID.app },
		inLanguage: 'en',
		...(opts.modified ? { dateModified: opts.modified } : {})
	};
}

export type Faq = { q: string; a: string };

export function faqPage(path: string, items: Faq[]): Node {
	return {
		'@type': 'FAQPage',
		'@id': `${abs(path)}#faq`,
		mainEntity: items.map((f) => ({
			'@type': 'Question',
			name: f.q,
			acceptedAnswer: { '@type': 'Answer', text: f.a }
		}))
	};
}

export function breadcrumbs(trail: { name: string; path: string }[]): Node {
	return {
		'@type': 'BreadcrumbList',
		itemListElement: trail.map((t, i) => ({
			'@type': 'ListItem',
			position: i + 1,
			name: t.name,
			item: abs(t.path)
		}))
	};
}

/** Used by the /compare and /for index pages so the set reads as a set. */
export function itemList(name: string, entries: { name: string; path: string }[]): Node {
	return {
		'@type': 'ItemList',
		name,
		itemListElement: entries.map((e, i) => ({
			'@type': 'ListItem',
			position: i + 1,
			name: e.name,
			url: abs(e.path)
		}))
	};
}

/**
 * Serialize a graph for injection into a <script type="application/ld+json">.
 *
 * `<` is escaped to its unicode form so a "</script>" appearing anywhere inside
 * a string value cannot close the tag early. This is the whole reason the
 * serialization is centralised rather than inlined at each call site.
 */
export function jsonLd(nodes: Node[]): string {
	return JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes }).replace(
		/</g,
		'\\u003c'
	);
}
