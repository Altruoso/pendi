import { redirect } from '@sveltejs/kit';

// The native shell hosts the profile wizard at /welcome/profile (the web shell
// uses /onboarding). Shared @pendi/app-core pages — today's "Set up my profile"
// CTA and the OAuth new-user return — link to /onboarding, so alias it to the
// native route here instead of 404ing.
export const load = () => {
	throw redirect(307, '/welcome/profile');
};
