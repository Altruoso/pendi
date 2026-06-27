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

/** The growth ages we bake, from startYears → cap stepping by growthPerTapYears. */
export function stageYears(spec: TreeSpec): number[] {
  const ys: number[] = [];
  const start = Math.max(1, Math.round(spec.startYears));
  const cap = Math.max(start, Math.round(spec.growthCapYears));
  const step = Math.max(1, Math.round(spec.growthPerTapYears));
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
  const branches: MeshData = mesh
    ? copyMesh(mesh)
    : {
        vertexData: new Float32Array(),
        indices: new Uint32Array(),
        vertexCount: 0,
        indexCount: 0,
      };
  const stage: BakedStage = { years: fs.get_age(tree), branches };
  fs.free_tree(tree);
  return stage;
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
