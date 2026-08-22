// Pendi's widget catalog, specializing the neutral @pendi/widget-sdk contract.
// Deliberately NOT a blanket re-export of the SDK: its generic
// WidgetProps/WidgetType would clash with Pendi's specialized aliases. Each module
// below re-exports the SDK symbols it uses; third-party widgets target the SDK.
export * from './types.js';
export * from './sizes.js';
export * from './asset-url.js';
export * from './dashboards.svelte.js';
export * from './registry.js';
export { default as WidgetBoard } from './board.svelte';
export { default as WidgetShell } from './widget-shell.svelte';
export * from './shell-metrics.js';
// Also the app's Settings › Appearance background picker, not just the Showcase.
export { default as MediaLibraryPicker } from './media-library-picker.svelte';
// The your-day widget's detail page AND, handed no `onClose`, the whole of Simple
// Today — one surface with two hosts, so the two cannot drift.
export { default as YourDayTimeline } from './impl/your-day/detail.svelte';
// The "This day" digest body + its pure filter, shared with the app's journal page.
export { default as DayContext } from './impl/day-digest/day-context.svelte';
export { default as TrackerMini } from './impl/heatmap/tracker-mini.svelte';
export { default as TrackerTrend } from './impl/heatmap/tracker-trend.svelte';
// Also the Life › You tracker-management listing, whose `manage` mode drops the
// widget-placement chrome.
export { default as TrackerConfig } from './impl/heatmap/config.svelte';
export { default as GroupManager } from './impl/heatmap/group-manager.svelte';
export * from './impl/day-digest/digest-data.js';
// Exported so every surface wanting "today's project" reads one answer.
export * from './impl/project/focal.js';
export * from './rough.js';
