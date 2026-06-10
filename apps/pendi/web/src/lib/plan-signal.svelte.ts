// Cross-page "the plan changed" signal — the chat bumps it after a mutating
// tool runs; the Today page rebuilds when it changes.
export const planSignal = $state({ version: 0 });

export function bumpPlanSignal(): void {
	planSignal.version += 1;
}
