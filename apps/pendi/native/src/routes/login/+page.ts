import { redirect } from '@sveltejs/kit';

// The native shell funnels all sign-in through /welcome (the web shell uses
// /login). Shared @pendi/app-core pages link to /login for their logged-out
// states, so alias it to the native funnel here instead of 404ing.
export const load = () => {
	throw redirect(307, '/welcome');
};
