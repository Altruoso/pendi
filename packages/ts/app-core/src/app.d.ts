// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

// app-core is a route-less library: its pages and components are mounted by the
// web and native shells, which own the real route table. SvelteKit therefore
// generates `Pathname` as just `"/"` here, so `resolve()` on any shell route
// (e.g. `/settings/health`) would fail type-checking. Declare the routes the
// shells provide so `resolve(...)` stays type-safe in this package.
declare module '$app/types' {
	export interface AppTypes {
		Pathname(): AppCorePathname;
	}
}

// Maintained unicode emoji dataset (auto-generated from Unicode CLDR), lazy-loaded
// for the emoji pickers. Typed here so the dynamic JSON import stays type-safe.
declare module 'unicode-emoji-json/data-by-group.json' {
	const data: {
		name: string;
		slug: string;
		emojis: { emoji: string; name: string; slug: string; skin_tone_support: boolean }[];
	}[];
	export default data;
}

type AppCorePathname =
	| '/'
	| '/login'
	| '/welcome'
	| '/onboarding'
	| '/forgot-password'
	| '/reset'
	| '/social'
	| '/social/pendi'
	| '/social/availability'
	| `/social/f/${string}`
	| `/social/c/${string}`
	| '/reader'
	| '/todos'
	| '/projects'
	| '/life'
	| '/circle'
	| '/share'
	| '/settings'
	| '/settings/profile'
	| '/settings/appearance'
	| '/settings/notifications'
	| '/settings/health'
	| '/settings/library'
	| '/settings/integrations'
	| '/settings/advanced'
	| '/settings/about'
	| '/settings/account'
	| '/settings/subscription'
	| '/privacy'
	| '/terms';

export {};
