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
}

/**
 * Bake the branch geometry for every growth stage. One simulation is reused and
 * grown incrementally (year-stepping is deterministic, so stepped growth equals
 * growing straight to the cap). Mesh views are copied out of the wasm heap before
 * the next grow can realloc it.
 */
export async function bakeTree(
  fs: FloraModule,
  params: FloraParams,
  spec: TreeSpec,
  opts: BakeOptions = {},
): Promise<BakedTree> {
  const ages = stageYears(spec);
  const merged = { ...params, ...(spec.paramOverrides ?? {}) } as FloraParams;
  const tree = fs.create(merged);
  fs.set_seed(tree, spec.seed);
  fs.init(tree);
  const sim = fs.simulation_create();
  fs.simulation_add_tree(sim, tree);

  const stages: BakedStage[] = [];
  let grown = 0;
  try {
    for (let i = 0; i < ages.length; i++) {
      const t0 = nowMs();
      const delta = ages[i] - grown;
      if (delta > 0) {
        await fs.simulation_grow_single(sim, tree, delta);
        grown = ages[i];
      }
      await fs.configure_mesh(tree);
      const mesh = fs.get_mesh(tree, "branches");
      const ms = nowMs() - t0;
      if (opts.budgetMsPerStage && ms > opts.budgetMsPerStage) {
        throw new TreeTooHeavyError(ages[i], ms);
      }
      if (mesh)
        stages.push({ years: fs.get_age(tree), branches: copyMesh(mesh) });
      opts.onStage?.(i + 1, ages.length, ms);
    }
  } finally {
    fs.free_tree(tree);
  }
  return { spec, stages };
}

function emptyMesh(): MeshData {
  return {
    vertexData: new Float32Array(),
    indices: new Uint32Array(),
    vertexCount: 0,
    indexCount: 0,
  };
}

/** Generate a single stage grown to `years` — used for the studio's live preview. */
export async function growMesh(
  fs: FloraModule,
  params: FloraParams,
  spec: TreeSpec,
  years: number,
): Promise<BakedStage> {
  const merged = { ...params, ...(spec.paramOverrides ?? {}) } as FloraParams;
  const tree = fs.create(merged);
  fs.set_seed(tree, spec.seed);
  fs.init(tree);
  const sim = fs.simulation_create();
  fs.simulation_add_tree(sim, tree);
  if (years > 0) await fs.simulation_grow_single(sim, tree, years);
  await fs.configure_mesh(tree);
  const mesh = fs.get_mesh(tree, "branches");
  const branches: MeshData = mesh ? copyMesh(mesh) : emptyMesh();
  const stage: BakedStage = { years: fs.get_age(tree), branches };
  fs.free_tree(tree);
  return stage;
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
 * Grow a single preview stage to `years`, but in small year-chunks that yield to
 * the event loop between them. Year-stepping is deterministic, so the final mesh
 * is identical to growing straight to `years` (see {@link bakeTree}) — this just
 * keeps the UI responsive and lets a progress bar advance instead of the page
 * freezing on one long blocking grow.
 */
export async function growMeshProgressive(
  fs: FloraModule,
  params: FloraParams,
  spec: TreeSpec,
  years: number,
  opts: GrowProgressOptions = {},
): Promise<BakedStage> {
  const merged = { ...params, ...(spec.paramOverrides ?? {}) } as FloraParams;
  const tree = fs.create(merged);
  fs.set_seed(tree, spec.seed);
  fs.init(tree);
  const sim = fs.simulation_create();
  fs.simulation_add_tree(sim, tree);

  const target = Math.max(0, Math.round(years));
  const step = Math.max(1, Math.round(opts.stepYears ?? 1));
  const startedAt = nowMs();
  try {
    let grown = 0;
    while (grown < target) {
      if (opts.shouldAbort?.()) break;
      const t0 = nowMs();
      const delta = Math.min(step, target - grown);
      await fs.simulation_grow_single(sim, tree, delta);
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
    await fs.configure_mesh(tree);
    const mesh = fs.get_mesh(tree, "branches");
    const branches: MeshData = mesh ? copyMesh(mesh) : emptyMesh();
    return { years: fs.get_age(tree), branches };
  } finally {
    fs.free_tree(tree);
  }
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
