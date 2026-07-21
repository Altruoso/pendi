import type { IllustrationKit } from '../kit.js';

import backdrop from './backdrop.svelte';
import work from './work.svelte';
import rest from './rest.svelte';
import movement from './movement.svelte';
import breakSpot from './break.svelte';
import connection from './connection.svelte';
import personal from './personal.svelte';

// Pendulum — an extension of Mark A, the icon shipping today: inked cartoon props
// in espresso outline with the mark's signature offset double-outline fills.
const pendulum: IllustrationKit = {
	name: 'pendulum',
	backdrop,
	spots: { work, rest, movement, break: breakSpot, connection, personal }
};

export default pendulum;
