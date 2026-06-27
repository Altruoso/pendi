// Tree Studio engine worker — runs the FloraSynth pthreads wasm OFF the main
// thread so a slow grow can't freeze the UI. It loads the emscripten module once
// and keeps a single TreeSession: the wasm can only grow a freshly created tree
// once, so every grow reuses + resets one tree (see TreeSession). Requests are
// processed strictly one at a time, since that one tree is shared state.
import { TreeSession } from '@pendi/florasynth';
import type { BakedStage, FloraModule, FloraParams, TreeSpec } from '@pendi/florasynth';

const ENGINE_URL = '/tree-studio/engine.js';
let sessionPromise: Promise<TreeSession> | null = null;
function session(): Promise<TreeSession> {
	sessionPromise ??= (
		import(/* @vite-ignore */ ENGINE_URL) as unknown as Promise<FloraModule>
	).then((fs) => new TreeSession(fs));
	return sessionPromise;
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
	budgetMsTotal?: number;
}

const post = (msg: unknown, transfer: Transferable[] = []) =>
	(self as unknown as Worker).postMessage(msg, transfer);

const meshBuffers = (s: BakedStage): Transferable[] => [
	s.branches.vertexData.buffer,
	s.branches.indices.buffer
];

// Warm the engine up the moment the worker spawns — opening the studio means a
// grow is coming. The page reflects warm-up state from the 'ready' message.
session().then(
	() => post({ type: 'ready' }),
	(err) => post({ type: 'ready', error: String((err as Error)?.message ?? err) })
);

// Strictly serialize requests: the session shares one tree, so two interleaved
// grows would corrupt it. handle() never rejects (it posts errors), so the chain
// keeps draining.
let chain: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<GrowReq | BakeReq>) => {
	const m = e.data;
	chain = chain.then(() => handle(m));
};

async function handle(m: GrowReq | BakeReq): Promise<void> {
	try {
		const s = await session();
		if (m.type === 'grow') {
			const stage = await s.growTo(m.params, m.spec, m.years, {
				stepYears: m.stepYears,
				budgetMsPerStep: m.budgetMsPerStep,
				budgetMsTotal: m.budgetMsTotal,
				onProgress: (done, total) => post({ type: 'progress', id: m.id, done, total })
			});
			post({ type: 'grown', id: m.id, stage }, meshBuffers(stage));
		} else {
			const baked = await s.bake(m.params, m.spec, {
				budgetMsPerStage: m.budgetMsPerStage,
				budgetMsTotal: m.budgetMsTotal,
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
}
