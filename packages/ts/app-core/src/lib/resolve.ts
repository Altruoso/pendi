import { resolve } from '$app/paths';
import type { Pathname } from '$app/types';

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
