// Shared Svelte UI component library for Pendi.
//
// shadcn-svelte components are exposed as subpath exports — import them directly,
// e.g. `import { Button } from "@pendi/ui/button"` or
// `import * as Calendar from "@pendi/ui/calendar"`. Add more with
// `pnpm --filter @pendi/ui add <component>`.
//
// This entry re-exports the cross-cutting helpers and Pendi's composed components.

export { cn } from './utils.js';
export { default as DayPlanCalendar } from './components/day-plan-calendar.svelte';
export { default as DayTimeline } from './components/day-timeline.svelte';
export { default as EnergyCurve } from './components/energy-curve.svelte';
export { default as LayeredTimeline } from './components/layered-timeline.svelte';
export type { DayPlanCalendarEntry } from './components/day-plan-calendar.svelte';
export type { LayeredNode } from './components/layered-timeline.svelte';
// Canonical kind/energy types live in @pendi/types; re-exported for convenience.
export type { TimeKind, EnergyLevel } from '@pendi/types';
export { default as Loader } from './components/loader.svelte';
export { default as PendiMark } from './components/pendi-mark.svelte';
export { default as WelcomeSplash } from './components/welcome-splash.svelte';
export type {
	IllustrationKit,
	KitName,
	SpotKey,
	SpotProps
} from './components/illustration/kit.js';
export { SPOT_ANGLES, SPOT_KEYS, SPOT_LABELS } from './components/illustration/kit.js';
