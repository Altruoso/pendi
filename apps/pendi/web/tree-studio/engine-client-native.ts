// Native engine client: the studio's drop-in for the wasm worker when it runs in
// the Tauri (Apple WKWebView) shell, whose SharedArrayBuffer support is too weak
// for the pthreads wasm. Instead of a Worker, it invokes the Rust `tree_bake`
// command (FloraSynth via FFI, see src-tauri/src/tree.rs), which returns the
// geometry as a little-endian blob this decodes into baked stages. Output is
// byte-identical to the wasm path, so the baked widget renders the same.
import {
	type BakedStage,
	type BakedTree,
	type FloraParams,
	type TreeSpec,
	stageYears
} from '@pendi/florasynth';
import type { BakeOpts, GrowOpts, TreeEngineClient } from './engine-client';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function tauriInvoke(): Invoke | null {
	const g = globalThis as unknown as { __TAURI__?: { core?: { invoke?: Invoke } } };
	return g.__TAURI__?.core?.invoke ?? null;
}

/** True when running inside the Tauri shell (so the native engine is available). */
export function isTauri(): boolean {
	return tauriInvoke() !== null;
}

/** Parse the `tree_bake` blob: [stageCount u32] then per stage [age i32]
 *  [vertexCount u32][indexCount u32][vertex f32 ...][index u32 ...]. */
function decodeStages(buf: ArrayBuffer): BakedStage[] {
	const dv = new DataView(buf);
	let off = 0;
	const count = dv.getUint32(off, true);
	off += 4;
	const stages: BakedStage[] = [];
	for (let i = 0; i < count; i++) {
		const years = dv.getInt32(off, true);
		off += 4;
		const vertexCount = dv.getUint32(off, true);
		off += 4;
		const indexCount = dv.getUint32(off, true);
		off += 4;
		const vBytes = vertexCount * 8 * 4;
		const vertexData = new Float32Array(buf.slice(off, off + vBytes));
		off += vBytes;
		const iBytes = indexCount * 4;
		const indices = new Uint32Array(buf.slice(off, off + iBytes));
		off += iBytes;
		stages.push({ years, branches: { vertexData, indices, vertexCount, indexCount } });
	}
	return stages;
}

const emptyStage = (years: number): BakedStage => ({
	years,
	branches: {
		vertexData: new Float32Array(),
		indices: new Uint32Array(),
		vertexCount: 0,
		indexCount: 0
	}
});

export class TreeEngineNative implements TreeEngineClient {
	constructor(opts: { onReady?: (error?: string) => void } = {}) {
		// The dylib loads lazily on the first grow, so the engine is ready at once;
		// surface a clear error if the Tauri bridge somehow isn't present.
		queueMicrotask(() => opts.onReady?.(isTauri() ? undefined : 'Native tree engine unavailable.'));
	}

	private async run(
		params: FloraParams,
		spec: TreeSpec,
		stages: number[],
		onProgress?: (done: number, total: number) => void
	): Promise<BakedStage[]> {
		const invoke = tauriInvoke();
		if (!invoke) throw new Error('Native tree engine unavailable');
		// The wasm session merges params + paramOverrides before create(); do the
		// same here so the native engine receives the final FloraSynth params.
		const merged = { ...params, ...(spec.paramOverrides ?? {}) };
		onProgress?.(0, stages.length);
		const buf = (await invoke('tree_bake', {
			params: JSON.stringify(merged),
			seed: spec.seed,
			stages
		})) as ArrayBuffer;
		const decoded = decodeStages(buf);
		onProgress?.(stages.length, stages.length);
		return decoded;
	}

	async grow(
		params: FloraParams,
		spec: TreeSpec,
		years: number,
		opts: GrowOpts = {}
	): Promise<BakedStage> {
		const target = Math.max(1, Math.round(years));
		const [stage] = await this.run(params, spec, [target], opts.onProgress);
		return stage ?? emptyStage(target);
	}

	async bake(params: FloraParams, spec: TreeSpec, opts: BakeOpts = {}): Promise<BakedTree> {
		const stages = await this.run(params, spec, stageYears(spec), opts.onProgress);
		return { spec, stages };
	}
}
