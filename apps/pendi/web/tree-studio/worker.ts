// Tree Studio engine worker — runs the FloraSynth pthreads wasm OFF the main
// thread so a heavy grow can never freeze the UI. It loads the emscripten module
// (which itself spawns nested pthread workers) once, then answers grow/bake
// requests, streaming progress and transferring baked geometry back by buffer.
import { bakeTree, growMeshProgressive } from '@pendi/florasynth';
import type { BakedStage, FloraModule, FloraParams, TreeSpec } from '@pendi/florasynth';

const ENGINE_URL = '/tree-studio/engine.js';
let enginePromise: Promise<FloraModule> | null = null;
function engine(): Promise<FloraModule> {
	enginePromise ??= import(/* @vite-ignore */ ENGINE_URL) as unknown as Promise<FloraModule>;
	return enginePromise;
}

interface GrowReq {
	type: 'grow';
	id: number;
	params: FloraParams;
	spec: TreeSpec;
	years: number;
	stepYears?: number;
	budgetMsPerStep?: number;
	budgetMsTotal?: number;
}
interface BakeReq {
	type: 'bake';
	id: number;
	params: FloraParams;
	spec: TreeSpec;
	budgetMsPerStage?: number;
}

const post = (msg: unknown, transfer: Transferable[] = []) =>
	(self as unknown as Worker).postMessage(msg, transfer);

const meshBuffers = (s: BakedStage): Transferable[] => [
	s.branches.vertexData.buffer,
	s.branches.indices.buffer
];

// Warm the wasm engine up the moment the worker spawns — opening the studio means
// the user is about to grow a tree, so don't wait for the first request. The page
// is told via a 'ready' message so it can reflect warm-up state.
engine().then(
	() => post({ type: 'ready' }),
	(err) => post({ type: 'ready', error: String((err as Error)?.message ?? err) })
);

self.onmessage = async (e: MessageEvent<GrowReq | BakeReq>) => {
	const m = e.data;
	try {
		const fs = await engine();
		if (m.type === 'grow') {
			const stage = await growMeshProgressive(fs, m.params, m.spec, m.years, {
				stepYears: m.stepYears,
				budgetMsPerStep: m.budgetMsPerStep,
				budgetMsTotal: m.budgetMsTotal,
				onProgress: (done, total) => post({ type: 'progress', id: m.id, done, total })
			});
			post({ type: 'grown', id: m.id, stage }, meshBuffers(stage));
		} else {
			const baked = await bakeTree(fs, m.params, m.spec, {
				budgetMsPerStage: m.budgetMsPerStage,
				onStage: (done, total) => post({ type: 'progress', id: m.id, done, total })
			});
			post({ type: 'baked', id: m.id, baked }, baked.stages.flatMap(meshBuffers));
		}
	} catch (err) {
		const e2 = err as Error;
		post({
			type: 'error',
			id: m.id,
			name: e2?.name ?? 'Error',
			message: String(e2?.message ?? err)
		});
	}
};
