import { error } from '@sveltejs/kit';
import { AUDIENCES, AUDIENCE_BY_SLUG } from '$lib/content/audiences';

/**
 * `entries` makes the prerenderer independent of link discovery. The footer
 * happens to link every one of these today, which is enough for the crawler,
 * but a footer is a layout decision and the build should not silently drop
 * pages when someone changes one.
 */
export const entries = () => AUDIENCES.map((a) => ({ slug: a.slug }));

export const prerender = true;

export function load({ params }) {
	const audience = AUDIENCE_BY_SLUG.get(params.slug);
	if (!audience) error(404, 'Not found');
	return { audience };
}
