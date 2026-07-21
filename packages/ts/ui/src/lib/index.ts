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
