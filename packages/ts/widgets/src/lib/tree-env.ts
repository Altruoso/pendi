// The tree widget's editable environment: a sky (vertical gradient backdrop) and
// a ground disc, plus the per-tap watering amount. These ride on the placement's
// config (TreeWidgetConfig), so each placed tree keeps its own scene. Built-in
// presets ship here; user-downloaded Poly Haven HDRI/PBR layer on top later via
// the config's `skyHdrUrl` / `groundTexUrl`.

export interface SkyPreset {
	id: string;
	name: string;
	/** Colour at the top of the dome and at the horizon (hex). */
	top: string;
	bottom: string;
}

export const SKY_PRESETS: SkyPreset[] = [
	{ id: 'day', name: 'Clear day', top: '#6fb1e8', bottom: '#e2f1ff' },
	{ id: 'meadow', name: 'Meadow', top: '#9fd3ff', bottom: '#eafbe8' },
	{ id: 'dawn', name: 'Dawn', top: '#f0a06a', bottom: '#fde3c4' },
	{ id: 'dusk', name: 'Dusk', top: '#4a3f6e', bottom: '#f0936b' },
	{ id: 'overcast', name: 'Overcast', top: '#9aa7b3', bottom: '#dbe1e6' },
	{ id: 'night', name: 'Night', top: '#0c1430', bottom: '#2c3a5e' }
];

export interface GroundPreset {
	id: string;
	name: string;
	/** Disc colour (hex), or '' for no ground at all. */
	color: string;
}

export const GROUND_PRESETS: GroundPreset[] = [
	{ id: 'grass', name: 'Grass', color: '#6a9a4a' },
	{ id: 'meadow', name: 'Meadow', color: '#83b35a' },
	{ id: 'soil', name: 'Soil', color: '#6b4f3a' },
	{ id: 'sand', name: 'Sand', color: '#d8c79a' },
	{ id: 'stone', name: 'Stone', color: '#8c8c88' },
	{ id: 'snow', name: 'Snow', color: '#eaf0f4' },
	{ id: 'none', name: 'None', color: '' }
];

export const DEFAULT_SKY = 'meadow';
export const DEFAULT_GROUND = 'grass';

export function skyPreset(id: string | undefined): SkyPreset {
	return SKY_PRESETS.find((s) => s.id === id) ?? SKY_PRESETS.find((s) => s.id === DEFAULT_SKY)!;
}

export function groundPreset(id: string | undefined): GroundPreset {
	return (
		GROUND_PRESETS.find((g) => g.id === id) ?? GROUND_PRESETS.find((g) => g.id === DEFAULT_GROUND)!
	);
}

/** Watering amount per tap (years of growth), shared range with the studio knob. */
export const WATER_PER_TAP_MIN = 0.05;
export const WATER_PER_TAP_MAX = 0.5;
