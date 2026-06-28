// Main-thread client for the engine worker. Keeps the UI responsive: grows/bakes
// run in the worker, progress streams back, and a stall watchdog terminates +
// respawns the worker if a runaway seed stops reporting progress (so a heavy
// tree surfaces a "too heavy" message instead of hanging the studio).
import type { BakedStage, BakedTree, FloraParams, TreeSpec } from '@pendi/florasynth';

export type ProgressCb = (done: number, total: number) => void;
export interface GrowOpts {
	stepYears?: number;
	budgetMsPerStep?: number;
	budgetMsTotal?: number;
	onProgress?: ProgressCb;
}
export interface BakeOpts {
	budgetMsPerStage?: number;
	budgetMsTotal?: number;
	onProgress?: ProgressCb;
}

/** The engine contract main.ts depends on, implemented by both the worker (wasm)
 *  client and the native (FFI) client, so it can pick one per platform. */
export interface TreeEngineClient {
	grow(params: FloraParams, spec: TreeSpec, years: number, opts?: GrowOpts): Promise<BakedStage>;
	bake(params: FloraParams, spec: TreeSpec, opts?: BakeOpts): Promise<BakedTree>;
}

interface Pending {
	resolve: (v: unknown) => void;
	reject: (e: Error) => void;
	onProgress?: ProgressCb;
}

// No worker message for this long ⇒ assume the current grow is stuck.
const STALL_MS = 15000;

function tooHeavy(): Error {
	const e = new Error('too heavy');
	e.name = 'TreeTooHeavyError';
	return e;
}

export class TreeEngine implements TreeEngineClient {
	private worker!: Worker;
	private seq = 0;
	private pending = new Map<number, Pending>();
	private stallTimer = 0;
	private onReady?: (error?: string) => void;

	/** onReady fires once the worker has warmed the wasm engine (or failed to). */
	constructor(opts: { onReady?: (error?: string) => void } = {}) {
		this.onReady = opts.onReady;
		this.spawn();
	}

	private spawn() {
		this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		this.worker.onmessage = (e) => this.onMessage(e.data as Record<string, unknown>);
		this.worker.onerror = () => this.failAll(new Error('The tree engine crashed.'));
	}

	private onMessage(m: Record<string, unknown>) {
		if (m.type === 'ready') {
			this.onReady?.(m.error as string | undefined);
			return;
		}
		const p = this.pending.get(m.id as number);
		if (!p) return;
		if (m.type === 'progress') {
			this.armStall();
			p.onProgress?.(m.done as number, m.total as number);
			return;
		}
		this.pending.delete(m.id as number);
		if (this.pending.size === 0) this.disarmStall();
		if (m.type === 'error') {
			const err = new Error(m.message as string);
			err.name = (m.name as string) || 'Error';
			p.reject(err);
		} else {
			p.resolve(m.type === 'grown' ? m.stage : m.baked);
		}
	}

	private armStall() {
		clearTimeout(this.stallTimer);
		this.stallTimer = self.setTimeout(() => {
			this.worker.terminate();
			this.spawn();
			this.failAll(tooHeavy());
		}, STALL_MS);
	}
	private disarmStall() {
		clearTimeout(this.stallTimer);
	}
	private failAll(err: Error) {
		this.disarmStall();
		for (const p of this.pending.values()) p.reject(err);
		this.pending.clear();
	}

	private send<T>(msg: Record<string, unknown>, onProgress?: ProgressCb): Promise<T> {
		const id = ++this.seq;
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
			this.armStall();
			this.worker.postMessage({ ...msg, id });
		});
	}

	grow(
		params: FloraParams,
		spec: TreeSpec,
		years: number,
		opts: GrowOpts = {}
	): Promise<BakedStage> {
		return this.send(
			{
				type: 'grow',
				params,
				spec,
				years,
				stepYears: opts.stepYears,
				budgetMsPerStep: opts.budgetMsPerStep,
				budgetMsTotal: opts.budgetMsTotal
			},
			opts.onProgress
		);
	}

	bake(params: FloraParams, spec: TreeSpec, opts: BakeOpts = {}): Promise<BakedTree> {
		return this.send(
			{
				type: 'bake',
				params,
				spec,
				budgetMsPerStage: opts.budgetMsPerStage,
				budgetMsTotal: opts.budgetMsTotal
			},
			opts.onProgress
		);
	}
}
