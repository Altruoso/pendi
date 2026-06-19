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

type AppCorePathname =
	| '/'
	| '/login'
	| '/onboarding'
	| '/forgot-password'
	| '/reset'
	| '/chat'
	| '/chat/pendi'
	| '/chat/availability'
	| '/reader'
	| '/goals'
	| '/circle'
	| '/settings'
	| '/settings/profile'
	| '/settings/essentials'
	| '/settings/commitments'
	| '/settings/amenities'
	| '/settings/goals'
	| '/settings/appearance'
	| '/settings/notifications'
	| '/settings/health'
	| '/settings/advanced'
	| '/settings/about'
	| '/settings/account'
	| '/privacy'
	| '/terms';

export {};
