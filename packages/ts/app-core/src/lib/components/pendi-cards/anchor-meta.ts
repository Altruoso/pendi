// Shared per-anchor vocabulary for the chat's rich cards: which icon marks
// each Life anchor and the human word the removed/updated chips use.
import type { ChatCardAnchor } from '@pendi/types';
import {
	Bell,
	CalendarClock,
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
	profile: { icon: User, noun: 'about you' }
};

/** Anchors whose manual surface receives a life-intent hand-off today: the
 *  Life sections consume these (todos/reminders via the Todos page; profile
 *  and quotas land on their owning sub-tab; `project` lands on the Projects
 *  page with that project expanded, and its Life doorway opens the editor when
 *  no id is named). The preview card's "Edit in form" offers itself only for
 *  these — `block` and `settings` still have no consuming editor, so an intent
 *  for either would go nowhere. */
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
