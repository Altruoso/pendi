// Cross-page "the plan changed" signal — the chat bumps it after a mutating
// tool runs; the Today page rebuilds when it changes. Now a view over the
// generalized life-signal (which also names touched Life anchors), kept so
// existing consumers never churned.
import { bumpLifeSignal, lifeSignal } from './life-signal.svelte.js';

export const planSignal = {
	get version() {
		return lifeSignal.version;
	}
};

export function bumpPlanSignal(): void {
	bumpLifeSignal(['plan']);
}
