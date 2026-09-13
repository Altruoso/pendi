import { abs, COMPARISON_CHECKED } from '$lib/site';
import { AUDIENCES } from '$lib/content/audiences';
import { RIVALS } from '$lib/content/compare';

/**
 * Generated rather than hand-written.
 *
 * The previous static/sitemap.xml listed one URL and had to be edited by hand
 * whenever a route was added, which is the failure mode where a page exists,
 * is linked, and is still absent from the file a crawler reads first. Deriving
 * it from the same arrays the pages are built from makes that impossible.
 *
 * `changefreq` and `priority` are omitted deliberately: Google ignores both.
 * `lastmod` it does read, so it is the only hint worth stating.
 */
export const prerender = true;

const LAST_MODIFIED = COMPARISON_CHECKED;

export function GET() {
	const urls = [
		'/',
		'/faq',
		'/support',
		'/compare',
		...RIVALS.map((r) => `/compare/${r.slug}`),
		...AUDIENCES.map((a) => `/for/${a.slug}`)
	];

	const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
	.map(
		(u) => `\t<url>\n\t\t<loc>${abs(u)}</loc>\n\t\t<lastmod>${LAST_MODIFIED}</lastmod>\n\t</url>`
	)
	.join('\n')}
</urlset>
`;

	return new Response(body, {
		headers: { 'content-type': 'application/xml; charset=utf-8' }
	});
}
