// The cross-page "the plan changed" signal: the chat bumps it after a mutating tool
// runs, and the Today page rebuilds. A view over the broader life-signal, which also
// names touched Life anchors.
import { bumpLifeSignal, lifeSignal } from './life-signal.svelte.js';

export const planSignal = {
	get version() {
		return lifeSignal.version;
	}
};

export function bumpPlanSignal(): void {
	bumpLifeSignal(['plan']);
}
