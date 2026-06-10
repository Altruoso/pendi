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
	meal: 'bg-kind-meal/15 text-kind-meal',
	connection: 'bg-kind-connection/15 text-kind-connection',
	personal: 'bg-kind-personal/15 text-kind-personal'
};

/** Left-edge energy accent. */
export const ENERGY_BORDER: Record<EnergyLevel, string> = {
	low: 'border-l-energy-low',
	medium: 'border-l-energy-medium',
	high: 'border-l-energy-high'
};

/** One lucide icon per kind, one weight. */
export const KIND_ICON: Record<TimeKind, Component> = {
	work: Briefcase,
	rest: Moon,
	movement: Footprints,
	meal: Utensils,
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
