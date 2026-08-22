// Shared per-anchor vocabulary for the chat's rich cards: which icon marks each
// Life anchor, and the human word its chips use.
import type { ChatCardAnchor } from '@pendi/types';
import {
	Bell,
	CalendarClock,
	ChartColumn,
	Clapperboard,
	Clock,
	FolderKanban,
	Gauge,
	Goal,
	GraduationCap,
	Home,
	ListChecks,
	Repeat,
	Settings2,
	Timer,
	User,
	Waves,
	type Icon as IconType
} from '@lucide/svelte';

export const ANCHOR_META: Record<ChatCardAnchor, { icon: typeof IconType; noun: string }> = {
	commitment: { icon: CalendarClock, noun: 'commitment' },
	amenity: { icon: Home, noun: 'amenity' },
	practice: { icon: Repeat, noun: 'practice' },
	rhythm: { icon: Waves, noun: 'rhythm' },
	media: { icon: Clapperboard, noun: 'library item' },
	pursuit: { icon: Goal, noun: 'pursuit' },
	exam: { icon: GraduationCap, noun: 'exam plan' },
	todo: { icon: ListChecks, noun: 'to-do' },
	reminder: { icon: Bell, noun: 'reminder' },
	quotas: { icon: Gauge, noun: 'quotas' },
	block: { icon: Clock, noun: 'time block' },
	project: { icon: FolderKanban, noun: 'project' },
	settings: { icon: Settings2, noun: 'settings' },
	profile: { icon: User, noun: 'about you' },
	tracker: { icon: ChartColumn, noun: 'tracker' },
	focus: { icon: Timer, noun: 'focus timer' }
};

/** Anchors whose manual surface actually receives a life-intent hand-off, which is
 *  what the preview card's "Edit in form" offers itself for. `block`, `settings`,
 *  `tracker` and `focus` have no consuming editor, so an intent for one goes
 *  nowhere — they join the list the day a surface receives the hand-off, not the
 *  day somebody wants the button. */
export const FORM_EDIT_ANCHORS: ReadonlySet<ChatCardAnchor> = new Set<ChatCardAnchor>([
	'commitment',
	'amenity',
	'practice',
	'rhythm',
	'media',
	'pursuit',
	'exam',
	'todo',
	'reminder',
	'quotas',
	'project',
	'profile'
]);
