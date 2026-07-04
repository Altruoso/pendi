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
