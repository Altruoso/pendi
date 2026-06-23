// Friendly labels for the settings editors. The engine owns the *science*
// (energy demand, default window) per GoalCategory; these are just the words and
// glyphs the user sees. Kept here so onboarding and the settings sub-pages agree.
import type {
	GoalCategory,
	TimeWindow,
	CommitmentType,
	Weekday,
	AmenityCategory
} from '@pendi/types';
import {
	Dumbbell,
	GraduationCap,
	Palette,
	Gamepad2,
	BookOpen,
	Users,
	Coffee,
	ListTodo,
	Sparkles,
	Briefcase,
	School,
	CalendarClock,
	Home,
	Trees,
	MonitorSmartphone,
	type Icon as LucideIcon
} from '@lucide/svelte';

export const GOAL_CATEGORIES: { v: GoalCategory; l: string; icon: typeof LucideIcon }[] = [
	{ v: 'exercise', l: 'Exercise', icon: Dumbbell },
	{ v: 'practice', l: 'Practice', icon: GraduationCap },
	{ v: 'create', l: 'Create', icon: Palette },
	{ v: 'play', l: 'Video games', icon: Gamepad2 },
	{ v: 'read', l: 'Read', icon: BookOpen },
	{ v: 'social', l: 'Social', icon: Users },
	{ v: 'relax', l: 'Relax', icon: Coffee },
	{ v: 'chores', l: 'Chores', icon: ListTodo },
	{ v: 'other', l: 'Other', icon: Sparkles }
];

export const GOAL_LABEL: Record<GoalCategory, string> = Object.fromEntries(
	GOAL_CATEGORIES.map((c) => [c.v, c.l])
) as Record<GoalCategory, string>;

export const WINDOWS: { v: TimeWindow; l: string }[] = [
	{ v: 'anytime', l: 'Anytime' },
	{ v: 'morning', l: 'Morning' },
	{ v: 'midday', l: 'Midday' },
	{ v: 'afternoon', l: 'Afternoon' },
	{ v: 'evening', l: 'Evening' }
];
export const WINDOW_LABEL: Record<TimeWindow, string> = Object.fromEntries(
	WINDOWS.map((w) => [w.v, w.l])
) as Record<TimeWindow, string>;

export const COMMITMENT_TYPES: { v: CommitmentType; l: string; icon: typeof LucideIcon }[] = [
	{ v: 'work', l: 'Work', icon: Briefcase },
	{ v: 'school', l: 'School', icon: School },
	{ v: 'class', l: 'Class / tuition', icon: GraduationCap },
	{ v: 'appointment', l: 'Appointment', icon: CalendarClock },
	{ v: 'other', l: 'Other', icon: CalendarClock }
];
export const COMMITMENT_LABEL: Record<CommitmentType, string> = Object.fromEntries(
	COMMITMENT_TYPES.map((c) => [c.v, c.l])
) as Record<CommitmentType, string>;

export const WEEKDAYS: { v: Weekday; l: string }[] = [
	{ v: 'MO', l: 'Mon' },
	{ v: 'TU', l: 'Tue' },
	{ v: 'WE', l: 'Wed' },
	{ v: 'TH', l: 'Thu' },
	{ v: 'FR', l: 'Fri' },
	{ v: 'SA', l: 'Sat' },
	{ v: 'SU', l: 'Sun' }
];

export const cadenceText = (n: number): string =>
	n >= 7 ? 'daily' : n >= 3 ? 'a few times a week' : 'weekly';

export const AMENITY_CATEGORIES: { v: AmenityCategory; l: string; icon: typeof LucideIcon }[] = [
	{ v: 'home', l: 'Home', icon: Home },
	{ v: 'fitness', l: 'Fitness', icon: Dumbbell },
	{ v: 'outdoor', l: 'Outdoors', icon: Trees },
	{ v: 'tech', l: 'Tech', icon: MonitorSmartphone },
	{ v: 'game', l: 'Games', icon: Gamepad2 },
	{ v: 'other', l: 'Other', icon: Sparkles }
];
export const AMENITY_ICON: Record<AmenityCategory, typeof LucideIcon> = Object.fromEntries(
	AMENITY_CATEGORIES.map((c) => [c.v, c.icon])
) as Record<AmenityCategory, typeof LucideIcon>;
export const AMENITY_LABEL: Record<AmenityCategory, string> = Object.fromEntries(
	AMENITY_CATEGORIES.map((c) => [c.v, c.l])
) as Record<AmenityCategory, string>;
