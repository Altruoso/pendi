import type {
  BakedStage,
  BakedTree,
  FloraModule,
  FloraParams,
  MeshData,
  TreeSpec,
} from "./types.js";

function copyMesh(m: MeshData): MeshData {
  return {
    vertexData: m.vertexData.slice(),
    indices: m.indices.slice(),
    vertexCount: m.vertexCount,
    indexCount: m.indexCount,
  };
}

/** Most keyframes we bake — bounds the bundle well under LIBRARY_TREE_MAX_BYTES. */
export const MAX_BAKED_STAGES = 12;

/**
 * The growth ages we bake — integer-year keyframes from startYears → cap. This is
 * deliberately decoupled from growthPerTapYears: that value is fractional (≤ 0.5)
 * and drives tap-to-water in the widget, which advances a continuous age and snaps
 * to the nearest baked keyframe. Baking one mesh per fractional tap would explode
 * the bundle, so we cap the keyframe count and let the widget interpolate by snap.
 */
export function stageYears(spec: TreeSpec): number[] {
  const start = Math.max(1, Math.round(spec.startYears));
  const cap = Math.max(start, Math.round(spec.growthCapYears));
  const step = Math.max(1, Math.ceil((cap - start) / MAX_BAKED_STAGES));
  const ys: number[] = [];
  for (let y = start; y < cap; y += step) ys.push(y);
  ys.push(cap);
  return ys;
}

export interface BakeOptions {
  /** Called after each stage with (done, total) for progress UI. */
  onStage?: (done: number, total: number, ms: number) => void;
  /** Throw if any single stage exceeds this budget (heavy-tree guard). */
  budgetMsPerStage?: number;
  /** Throw if the whole bake exceeds this (bounds the worst case). */
  budgetMsTotal?: number;
}

function emptyMesh(): MeshData {
  return {
    vertexData: new Float32Array(),
    indices: new Uint32Array(),
    vertexCount: 0,
    indexCount: 0,
  };
}

export interface GrowProgressOptions {
  /** Reported after each chunk with (yearsGrown, targetYears). */
  onProgress?: (grown: number, target: number) => void;
  /** Awaited between chunks so the browser can repaint (e.g. requestAnimationFrame). */
  yieldStep?: () => Promise<void>;
  /** Years grown per chunk. Lower = smoother progress, more yields. Default 1. */
  stepYears?: number;
  /** Throw TreeTooHeavyError if any single chunk exceeds this (runaway-seed guard). */
  budgetMsPerStep?: number;
  /** Throw TreeTooHeavyError if the whole grow exceeds this (bounds the worst case). */
  budgetMsTotal?: number;
  /** Polled before each chunk; return true to stop early (e.g. a newer request). */
  shouldAbort?: () => boolean;
}

/**
 * A reusable grow context. FloraSynth's wasm can only grow a freshly `create`d tree
 * ONCE per module instance — creating a second tree to grow it deadlocks the worker.
 * So a session keeps a SINGLE tree + simulation and resets it (set_properties +
 * clear + set_seed + init) before every grow. All grows sharing a wasm module must
 * go through one session (the studio worker holds exactly one).
 */
export class TreeSession {
  private tree: number | null = null;
  private sim = 0;

  constructor(private readonly fs: FloraModule) {}

  /** Point the persistent tree at this spec and reset it, ready to grow from age 0. */
  private prepare(params: FloraParams, spec: TreeSpec): number {
    const merged = { ...params, ...(spec.paramOverrides ?? {}) } as FloraParams;
    if (this.tree === null) {
      this.tree = this.fs.create(merged);
      this.sim = this.fs.simulation_create();
      this.fs.simulation_add_tree(this.sim, this.tree);
    } else {
      this.fs.set_properties(this.tree, JSON.stringify(merged));
    }
    this.fs.clear(this.tree);
    this.fs.set_seed(this.tree, spec.seed);
    this.fs.init(this.tree);
    return this.tree;
  }

  /**
   * Grow to `years` in small year-chunks that yield to the event loop between them.
   * Year-stepping is deterministic, so the final mesh equals growing straight there;
   * chunking just lets a progress bar advance and respects the budgets.
   */
  async growTo(
    params: FloraParams,
    spec: TreeSpec,
    years: number,
    opts: GrowProgressOptions = {},
  ): Promise<BakedStage> {
    const tree = this.prepare(params, spec);
    const target = Math.max(0, Math.round(years));
    const step = Math.max(1, Math.round(opts.stepYears ?? 1));
    const startedAt = nowMs();
    let grown = 0;
    while (grown < target) {
      if (opts.shouldAbort?.()) break;
      const t0 = nowMs();
      const delta = Math.min(step, target - grown);
      await this.fs.simulation_grow_single(this.sim, tree, delta);
      grown += delta;
      const ms = nowMs() - t0;
      if (opts.budgetMsPerStep && ms > opts.budgetMsPerStep) {
        throw new TreeTooHeavyError(grown, ms);
      }
      if (opts.budgetMsTotal && nowMs() - startedAt > opts.budgetMsTotal) {
        throw new TreeTooHeavyError(grown, nowMs() - startedAt);
      }
      opts.onProgress?.(grown, target);
      if (opts.yieldStep) await opts.yieldStep();
    }
    await this.fs.configure_mesh(tree);
    const mesh = this.fs.get_mesh(tree, "branches");
    const branches: MeshData = mesh ? copyMesh(mesh) : emptyMesh();
    return { years: this.fs.get_age(tree), branches };
  }

  /**
   * Bake the branch geometry for every growth keyframe (start → cap). One grow is
   * reused incrementally; mesh views are copied out of the wasm heap before the
   * next grow can realloc it.
   */
  async bake(
    params: FloraParams,
    spec: TreeSpec,
    opts: BakeOptions = {},
  ): Promise<BakedTree> {
    const tree = this.prepare(params, spec);
    const ages = stageYears(spec);
    const stages: BakedStage[] = [];
    let grown = 0;
    const startedAt = nowMs();
    for (let i = 0; i < ages.length; i++) {
      const t0 = nowMs();
      const delta = ages[i] - grown;
      if (delta > 0) {
        await this.fs.simulation_grow_single(this.sim, tree, delta);
        grown = ages[i];
      }
      await this.fs.configure_mesh(tree);
      const mesh = this.fs.get_mesh(tree, "branches");
      const ms = nowMs() - t0;
      if (opts.budgetMsPerStage && ms > opts.budgetMsPerStage) {
        throw new TreeTooHeavyError(ages[i], ms);
      }
      if (opts.budgetMsTotal && nowMs() - startedAt > opts.budgetMsTotal) {
        throw new TreeTooHeavyError(ages[i], nowMs() - startedAt);
      }
      if (mesh) {
        stages.push({ years: this.fs.get_age(tree), branches: copyMesh(mesh) });
      }
      opts.onStage?.(i + 1, ages.length, ms);
    }
    return { spec, stages };
  }
}

// One-shot helpers. Each creates a fresh session, so they are only safe for a
// SINGLE grow per wasm module instance — the studio worker holds a long-lived
// TreeSession instead. Kept for the package's public API and tests.
export function growMesh(
  fs: FloraModule,
  params: FloraParams,
  spec: TreeSpec,
  years: number,
): Promise<BakedStage> {
  return new TreeSession(fs).growTo(params, spec, years);
}

export function growMeshProgressive(
  fs: FloraModule,
  params: FloraParams,
  spec: TreeSpec,
  years: number,
  opts: GrowProgressOptions = {},
): Promise<BakedStage> {
  return new TreeSession(fs).growTo(params, spec, years, opts);
}

export function bakeTree(
  fs: FloraModule,
  params: FloraParams,
  spec: TreeSpec,
  opts: BakeOptions = {},
): Promise<BakedTree> {
  return new TreeSession(fs).bake(params, spec, opts);
}

export class TreeTooHeavyError extends Error {
  constructor(
    readonly years: number,
    readonly ms: number,
  ) {
    super(`Tree stage at ${years}y took ${Math.round(ms)}ms (over budget)`);
    this.name = "TreeTooHeavyError";
  }
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
