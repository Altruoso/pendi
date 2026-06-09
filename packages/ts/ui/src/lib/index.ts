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
export type {
	DayPlanCalendarEntry,
	EnergyLevel,
	TimeKind
} from './components/day-plan-calendar.svelte';
