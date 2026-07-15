import { resolve } from '$app/paths';
import type { Pathname, ResolvedPathname } from '$app/types';

/**
 * `resolve()` for a dynamically chosen app route. TypeScript's tuple-union
 * distribution inside resolve()'s generic stops correlating once the
 * AppCorePathname union passes 25 route literals, so passing the WIDE
 * `Pathname` type (a nav list's `href`) fails to type-check even though every
 * member is valid. The union is already enforced where the routes are
 * declared, so this shim keeps that safety and sidesteps the distribution.
 * Literal calls (`resolve('/settings')`) should keep using `resolve` directly.
 */
export function resolvePath(p: Pathname): string {
	return (resolve as unknown as (route: Pathname) => string)(p);
}

/**
 * Append a query/hash suffix to an already-`resolve()`d path without losing
 * the `ResolvedPathname` type the navigation lint trusts. `resolve()` itself
 * has no query support, and a template literal around it widens back to
 * `string` — the base path DID go through resolve(), so the brand is truthful.
 */
export function withSearch(path: ResolvedPathname, suffix: string): ResolvedPathname {
	return `${path}${suffix}` as ResolvedPathname;
}
