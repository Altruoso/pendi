import {
	CalendarClock,
	HeartPulse,
	ListTodo,
	ImageIcon,
	TreePine,
	CloudSun,
	Quote as QuoteIcon,
	Sparkles,
	NotebookPen,
	Grid3x3,
	FolderKanban
} from '@lucide/svelte';
import type { WidgetType } from './types.js';
import { ALL_SIZES } from './sizes.js';
import YourDayWidget from './impl/your-day/your-day.widget.svelte';
import YourDayDetail from './impl/your-day/detail.svelte';
import WellbeingWidget from './impl/wellbeing/wellbeing.widget.svelte';
import WellbeingDetail from './impl/wellbeing/detail.svelte';
import TodosWidget from './impl/todos/todos.widget.svelte';
import MediaWidget from './impl/media/media.widget.svelte';
import TreeWidget from './impl/tree/tree.widget.svelte';
import WeatherWidget from './impl/weather/weather.widget.svelte';
import MotivatorWidget from './impl/motivator/motivator.widget.svelte';
import MakeRoomWidget from './impl/make-room/make-room.widget.svelte';
import DayDigestWidget from './impl/day-digest/day-digest.widget.svelte';
import HeatmapWidget from './impl/heatmap/heatmap.widget.svelte';
import ProjectWidget from './impl/project/project.widget.svelte';

/**
 * The widget catalog. Adding a new widget type = one entry here + a component;
 * the layout model + board need no changes (future types — chat quick-link,
 * show/game progress — slot in the same way, reading their per-placement config).
 *
 * First-party widgets are EXEMPLARY: each supports every size ({@link ALL_SIZES})
 * and renders well at each via the `shapeOf(size)` + `pixelDensity(cw,ch)` model.
 */
export const WIDGETS: Record<string, WidgetType> = {
	'your-day': {
		id: 'your-day',
		title: 'Your day',
		description: 'A live preview that opens the full timeline.',
		icon: CalendarClock,
		allowedSizes: ALL_SIZES,
		defaultSize: 'wide',
		component: YourDayWidget,
		detail: YourDayDetail
	},
	wellbeing: {
		id: 'wellbeing',
		title: 'Wellbeing',
		description: 'The daily balance donut vs your ideal.',
		icon: HeartPulse,
		allowedSizes: ALL_SIZES,
		defaultSize: 'tall',
		component: WellbeingWidget,
		detail: WellbeingDetail
	},
	todos: {
		id: 'todos',
		title: 'On your plate',
		description: 'Your to-dos and focus sessions.',
		icon: ListTodo,
		allowedSizes: ALL_SIZES,
		defaultSize: 'tall',
		component: TodosWidget
	},
	media: {
		id: 'media',
		title: 'Showcase',
		description: 'A photo, video, or slideshow of your choosing.',
		icon: ImageIcon,
		allowedSizes: ALL_SIZES,
		defaultSize: 'block',
		component: MediaWidget,
		configurable: true
	},
	tree: {
		id: 'tree',
		title: 'Tree',
		description: 'A living 3D tree you grow by watering it.',
		icon: TreePine,
		allowedSizes: ALL_SIZES,
		defaultSize: 'block',
		component: TreeWidget,
		configurable: true
	},
	weather: {
		id: 'weather',
		title: 'Weather',
		description: "The day's conditions, with notable stretches. Holds more than one place.",
		icon: CloudSun,
		allowedSizes: ALL_SIZES,
		defaultSize: 'wide',
		component: WeatherWidget,
		configurable: true
	},
	motivator: {
		id: 'motivator',
		title: 'Motivator',
		description: 'A warm line to set the tone, with a tap for another.',
		icon: QuoteIcon,
		allowedSizes: ALL_SIZES,
		defaultSize: 'wide',
		component: MotivatorWidget,
		configurable: true
	},
	'make-room': {
		id: 'make-room',
		title: 'Make room',
		description: 'Ways to round out the day: keep, plan, or skip.',
		icon: Sparkles,
		allowedSizes: ALL_SIZES,
		defaultSize: 'block',
		component: MakeRoomWidget
	},
	'day-digest': {
		id: 'day-digest',
		title: 'This day',
		description: "Reminders, episodes, feeds, and the day's journal.",
		icon: NotebookPen,
		allowedSizes: ALL_SIZES,
		defaultSize: 'panel',
		component: DayDigestWidget
	},
	project: {
		id: 'project',
		title: 'Project time',
		// One project, deliberately: a concrete plan is a single-goal instrument,
		// and a portfolio roll-up is the standing scoreboard the evidence rules
		// out (docs/WELLBEING_EVIDENCE.md §4.3, §4.4).
		description: "Today's one project session and the step it's for.",
		icon: FolderKanban,
		allowedSizes: ALL_SIZES,
		defaultSize: 'wide',
		component: ProjectWidget
	},
	heatmap: {
		id: 'heatmap',
		title: 'Tracker',
		description: 'A heatmap of anything you log — episodes, hours, habits.',
		icon: Grid3x3,
		allowedSizes: ALL_SIZES,
		defaultSize: 'block',
		component: HeatmapWidget,
		configurable: true
	}
};

export const widgetType = (id: string): WidgetType | undefined => WIDGETS[id];
export const allWidgetTypes = (): WidgetType[] => Object.values(WIDGETS);
export const KNOWN_TYPES: ReadonlySet<string> = new Set(Object.keys(WIDGETS));
