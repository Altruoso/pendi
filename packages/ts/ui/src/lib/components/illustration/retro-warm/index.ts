import type { IllustrationKit } from '../kit.js';

import backdrop from './backdrop.svelte';
import work from './work.svelte';
import rest from './rest.svelte';
import movement from './movement.svelte';
import breakSpot from './break.svelte';
import connection from './connection.svelte';
import personal from './personal.svelte';

// Retro-warm — the direction docs/brand/Pendi_Logo_Design_Brief.md recommends.
// Concentric rounded bands, the low-chroma 1970s-modern palette, amber as the
// warm keynote in every piece, and value contrast (never hue alone, never an
// outline) doing all the separating.
const retroWarm: IllustrationKit = {
	name: 'retro-warm',
	backdrop,
	spots: {
		work,
		rest,
		movement,
		break: breakSpot,
		connection,
		personal
	}
};

export default retroWarm;
