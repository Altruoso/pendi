import { CalendarClock, HeartPulse, ListTodo, ImageIcon, TreePine } from '@lucide/svelte';
import type { WidgetType } from './types.js';
import YourDayWidget from './impl/your-day.widget.svelte';
import WellbeingWidget from './impl/wellbeing.widget.svelte';
import TodosWidget from './impl/todos.widget.svelte';
import MediaWidget from './impl/media.widget.svelte';
import TreeWidget from './impl/tree.widget.svelte';

/**
 * The widget catalog. Adding a new widget type = one entry here + a component;
 * the layout model + board need no changes (future types — chat quick-link,
 * show/game progress — slot in the same way, reading their per-placement config).
 */
export const WIDGETS: Record<string, WidgetType> = {
	'your-day': {
		id: 'your-day',
		title: 'Your day',
		description: 'A live preview that opens the full timeline.',
		icon: CalendarClock,
		allowedSizes: ['wide', 'banner', 'block', 'panel'],
		defaultSize: 'wide',
		component: YourDayWidget
	},
	wellbeing: {
		id: 'wellbeing',
		title: 'Wellbeing',
		description: 'The daily balance donut vs your ideal.',
		icon: HeartPulse,
		allowedSizes: ['tile', 'tall', 'wide', 'block', 'tower', 'panel', 'canvas'],
		defaultSize: 'tall',
		component: WellbeingWidget
	},
	todos: {
		id: 'todos',
		title: 'On your plate',
		description: 'Your to-dos and focus sessions.',
		icon: ListTodo,
		allowedSizes: ['tall', 'block', 'panel', 'wide', 'tower'],
		defaultSize: 'tall',
		component: TodosWidget
	},
	media: {
		id: 'media',
		title: 'Showcase',
		description: 'A photo, video, or slideshow of your choosing.',
		icon: ImageIcon,
		allowedSizes: ['tile', 'wide', 'tall', 'block', 'banner', 'column', 'panel', 'tower', 'canvas'],
		defaultSize: 'block',
		component: MediaWidget,
		configurable: true
	},
	tree: {
		id: 'tree',
		title: 'Tree',
		description: 'A living 3D tree you grow by watering it.',
		icon: TreePine,
		allowedSizes: ['tile', 'tall', 'block', 'tower', 'panel', 'canvas'],
		defaultSize: 'block',
		component: TreeWidget,
		configurable: true
	}
};

export const widgetType = (id: string): WidgetType | undefined => WIDGETS[id];
export const allWidgetTypes = (): WidgetType[] => Object.values(WIDGETS);
export const KNOWN_TYPES: ReadonlySet<string> = new Set(Object.keys(WIDGETS));
