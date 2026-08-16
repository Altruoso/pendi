import type { Component } from 'svelte';
import {
	Briefcase,
	Moon,
	Footprints,
	Utensils,
	Users,
	BookOpen,
	Dumbbell,
	GraduationCap,
	Palette,
	Gamepad2,
	Coffee,
	ListTodo,
	Sparkles
} from '@lucide/svelte';
import type { TimeKind, EnergyLevel, GoalCategory } from '@pendi/types';

/** Calm, theme-aware tints per kind of time. Static strings so Tailwind keeps them. */
export const KIND_CLASS: Record<TimeKind, string> = {
	work: 'bg-kind-work/15 text-kind-work',
	rest: 'bg-kind-rest/15 text-kind-rest',
	movement: 'bg-kind-movement/15 text-kind-movement',
	break: 'bg-kind-break/15 text-kind-break',
	connection: 'bg-kind-connection/15 text-kind-connection',
	personal: 'bg-kind-personal/15 text-kind-personal'
};

/**
 * Left-edge energy accent.
 *
 * The MARK members: a 4px edge is a graphical object carrying meaning on its
 * own, so it owes 3:1 against the surface it is drawn on, and the raw scale
 * does not pay it — `--energy-medium` measures 2.00:1 on Dawn, the faintest
 * mark in the product. The `-mark` sibling is the same hue and chroma moved in
 * lightness only, and on the 15 of 21 theme × level pairings that already
 * cleared the floor it resolves to the identical colour.
 */
export const ENERGY_BORDER: Record<EnergyLevel, string> = {
	low: 'border-l-energy-low-mark',
	medium: 'border-l-energy-medium-mark',
	high: 'border-l-energy-high-mark'
};

/** One lucide icon per kind, one weight. */
export const KIND_ICON: Record<TimeKind, Component> = {
	work: Briefcase,
	rest: Moon,
	movement: Footprints,
	// Utensils stays the break glyph: most breaks are meals (the three the day
	// is seeded with), and the icon is keyed by TimeKind, which is deliberately
	// coarser than BreakKind — it can't know a coffee from a dinner.
	break: Utensils,
	connection: Users,
	personal: BookOpen
};

/** Goal-category icon — drives the timeline glyph when a block is a goal. */
export const GOAL_ICON: Record<GoalCategory, Component> = {
	exercise: Dumbbell,
	practice: GraduationCap,
	create: Palette,
	play: Gamepad2,
	read: BookOpen,
	social: Users,
	relax: Coffee,
	chores: ListTodo,
	other: Sparkles
};
