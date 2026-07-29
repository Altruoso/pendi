import { error } from '@sveltejs/kit';
import { RIVALS, RIVAL_BY_SLUG } from '$lib/content/compare';

export const entries = () => RIVALS.map((r) => ({ slug: r.slug }));

export const prerender = true;

export function load({ params }) {
	const rival = RIVAL_BY_SLUG.get(params.slug);
	if (!rival) error(404, 'Not found');
	return { rival };
}
