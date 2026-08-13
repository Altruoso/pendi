// The neutral contract lives in @pendi/widget-sdk; the catalog SPECIALIZES it
// for Pendi. The catalog's own modules already re-export the specific SDK
// symbols they use (WidgetSize/PlacedWidget via types; SIZE_SPANS etc via sizes;
// Dashboard*/GRID_BY_TYPE via dashboards), so we don't blanket re-export the SDK
// here — that would clash the SDK's generic WidgetProps/WidgetType with Pendi's
// specialized aliases. Third-party widgets target @pendi/widget-sdk directly.
export * from './types.js';
export * from './sizes.js';
export * from './asset-url.js';
export * from './dashboards.svelte.js';
export * from './registry.js';
export { default as WidgetBoard } from './board.svelte';
// The shared widget frame — measured box + tier + scaled padding + a header that
// truncates and suppresses itself on a phone tile. Opt-in; see widget-shell.svelte.
export { default as WidgetShell } from './widget-shell.svelte';
// Its chrome AS NUMBERS (padding, border, header) — for a widget that keeps a
// bespoke frame but must reserve the same room, and for the tests that reconstruct
// the box `children` really receives.
export * from './shell-metrics.js';
// The shared library-media picker (strip + grid + upload), reused by the
// Showcase config AND the app's Settings › Appearance background picker.
export { default as MediaLibraryPicker } from './media-library-picker.svelte';
// The your-day timeline surface. On a board it is the your-day widget's detail
// page (reached by tapping the tile); the app ALSO renders it standalone as the
// whole of Simple Today, by handing it no `onClose`. One surface, two hosts —
// the two can't drift, which is the entire reason Simple isn't its own component.
export { default as YourDayTimeline } from './impl/your-day/detail.svelte';
// The "This day" digest body + its pure filter, shared with the app's journal page.
export { default as DayContext } from './impl/day-digest/day-context.svelte';
export { default as TrackerMini } from './impl/heatmap/tracker-mini.svelte';
// The expanded row trend (Trackers manager): TrackerMini's bigger sibling.
export { default as TrackerTrend } from './impl/heatmap/tracker-trend.svelte';
// The tracker create/edit modal + reusable-group manager, reused by the Life › You
// tracker-management listing (`manage` mode drops the widget-placement chrome).
export { default as TrackerConfig } from './impl/heatmap/config.svelte';
export { default as GroupManager } from './impl/heatmap/group-manager.svelte';
export * from './impl/day-digest/digest-data.js';
// The focal-project rule (ONE project, today's layer) + the fulfillment-row
// resolver, exported so any surface that wants "today's project" reads the same
// answer instead of deriving a second one.
export * from './impl/project/focal.js';
// How a widget says WHEN: the register-aware slot-vs-window reader, shared so no
// two surfaces describe one block differently.
export * from './rough.js';
