import type { Component } from 'svelte';
import type { TimeKind } from '@pendi/types';

// Contract shared by every illustration kit.
//
// A kit is a swappable set of spot illustrations covering the six kinds a day is
// made of, plus a backing shape. Two kits exist so the brand direction stays an
// open question a prop can answer, rather than a rewrite:
//
//   retro-warm  — the direction docs/brand/Pendi_Logo_Design_Brief.md recommends
//                 (Mark B): concentric loops, low-chroma retro palette, composed
//                 rounded forms, value contrast doing the separating, no outline.
//   pendulum    — an extension of Mark A, the icon shipping today: inked cartoon,
//                 espresso outlines, offset double-outline fills.
//
// Every piece is a self-contained inline SVG on a "0 0 100 100" viewBox so they
// compose on one canvas at any scale.

export type KitName = 'retro-warm' | 'pendulum';

/** The kit covers exactly the kinds a day is made of. Tied to the canonical
 *  TimeKind rather than restated, because the theme tokens are named after those
 *  values — an invented key silently produces `var(--kind-<nonsense>)`, which
 *  resolves to nothing and takes the whole colour with it. */
export type SpotKey = TimeKind;

export type SpotProps = {
	size?: number;
	class?: string;
};

/** Where we are in the arc of a day. The brand brief calls the warm-to-cool
 *  dawn-to-dusk arc "a latent 'arc of a day' idea worth rescuing in a quieter
 *  form" — the backdrop is where it gets rescued. */
export type Daypart = 'dawn' | 'day' | 'dusk' | 'night';

export type BackdropProps = SpotProps & {
	daypart?: Daypart;
};

export type IllustrationKit = {
	name: KitName;
	/** Large, low-contrast shape sat behind the cluster to carry visual mass.
	 *  Reads `daypart` so the same slot is a sun at noon and a moon at midnight. */
	backdrop: Component<BackdropProps>;
	spots: Record<SpotKey, Component<SpotProps>>;
};

/** Local-clock daypart. Boundaries chosen to match how the product already talks
 *  about a day, not astronomical twilight. */
export function daypartForHour(hour: number): Daypart {
	if (hour >= 5 && hour < 9) return 'dawn';
	if (hour >= 9 && hour < 17) return 'day';
	if (hour >= 17 && hour < 21) return 'dusk';
	return 'night';
}

export const SPOT_KEYS: SpotKey[] = ['work', 'rest', 'movement', 'break', 'connection', 'personal'];

/**
 * Where each kind sits on the rosette, in degrees.
 *
 * ONE source, because two surfaces draw this ring: the welcome splash, whose
 * dots gather inward and then bloom back out along the radius they arrived on,
 * and the app's loader, which is that same first act held still. They were two
 * hand-written copies for exactly one commit, and the copies had already
 * drifted 30 degrees apart — the ring looked right in isolation and put every
 * kind's colour somewhere different.
 *
 * The splash keeps its own radius and scale per kind: those vary on purpose
 * (six identical objects evenly spaced is the sparsest arrangement possible,
 * and it is why the first cut read as empty), and they belong to the bloom,
 * not to the ring.
 */
export const SPOT_ANGLES: Record<SpotKey, number> = {
	work: 210,
	rest: 270,
	movement: 330,
	break: 30,
	connection: 90,
	personal: 150
};

export const SPOT_LABELS: Record<SpotKey, string> = {
	work: 'Work',
	rest: 'Rest',
	movement: 'Movement',
	connection: 'People',
	break: 'Breaks',
	personal: 'You'
};

/** What fits inside a chip. The chips render at different scales, so the longest
 *  labels overflowed their circles at the smaller sizes — these are sized to the
 *  narrowest chip, while SPOT_LABELS stays the full word for screen readers. */
export const SPOT_CHIP_LABELS: Record<SpotKey, string> = {
	work: 'Work',
	rest: 'Rest',
	movement: 'Move',
	break: 'Break',
	connection: 'People',
	personal: 'You'
};
