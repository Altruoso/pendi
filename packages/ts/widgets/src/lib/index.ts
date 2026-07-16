// The neutral contract lives in @pendi/widget-sdk; the catalog SPECIALIZES it
// for Pendi. The catalog's own modules already re-export the specific SDK
// symbols they use (WidgetSize/PlacedWidget via types; SIZE_SPANS etc via sizes;
// Dashboard*/GRID_BY_TYPE via dashboards), so we don't blanket re-export the SDK
// here — that would clash the SDK's generic WidgetProps/WidgetType with Pendi's
// specialized aliases. Third-party widgets target @pendi/widget-sdk directly.
export * from './types.js';
export * from './sizes.js';
export * from './dashboards.svelte.js';
export * from './registry.js';
export { default as WidgetBoard } from './board.svelte';
// The "This day" digest body + its pure filter, shared with the app's journal page.
export { default as DayContext } from './impl/day-digest/day-context.svelte';
export { default as TrackerMini } from './impl/heatmap/tracker-mini.svelte';
// The tracker create/edit modal + reusable-group manager, reused by the Life › You
// tracker-management listing (`manage` mode drops the widget-placement chrome).
export { default as TrackerConfig } from './impl/heatmap/config.svelte';
export { default as GroupManager } from './impl/heatmap/group-manager.svelte';
export * from './impl/day-digest/digest-data.js';
