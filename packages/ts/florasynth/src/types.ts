import type { TreeSpec } from "@pendi/types";

/** FloraSynth raw parameters — the numeric/bool knobs that come from a preset. */
export type FloraParams = Record<string, number | boolean>;

// The tree recipe is the wire contract, so it lives in @pendi/types; we re-export
// it here so consumers can import everything tree-related from @pendi/florasynth.
export type { TreeSpec };

export interface MeshData {
  /** Interleaved, 8 floats per vertex: position(3), normal(3), uv(2). */
  vertexData: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  indexCount: number;
}

/**
 * One baked growth stage: the branch geometry at a given age. Foliage is derived
 * at render time (sampled from canopy vertices), so it is not stored per stage.
 */
export interface BakedStage {
  years: number;
  branches: MeshData;
}

export interface BakedTree {
  spec: TreeSpec;
  stages: BakedStage[];
}

export interface PresetMeta {
  id: string;
  name: string;
  /** Bark diffuse texture filename (served under the texture base url). */
  bark: string;
  /** Optional bark normal-map filename. */
  barkNormal?: string;
  /** Foliage (leaf-card) diffuse texture filename. */
  foliage: string;
}

/**
 * The slice of the vendored FloraSynth wasm module (`engine.js`) we use. The
 * module is only loaded inside the isolated tree studio (or via native FFI on
 * desktop); the renderer/codec never touch it.
 */
export interface FloraModule {
  create(properties: FloraParams | string): number;
  set_seed(tree: number, seed: number): void;
  set_properties(tree: number, properties: string): void;
  init(tree: number): void;
  clear(tree: number): void;
  free_tree(tree: number): void;
  get_age(tree: number): number;
  configure_mesh(tree: number): Promise<void>;
  get_mesh(tree: number, type?: string): MeshData | null;
  simulation_create(): number;
  simulation_add_tree(sim: number, tree: number): void;
  simulation_grow_single(
    sim: number,
    tree: number,
    years: number,
    cb?: ((y: number) => void) | null,
  ): Promise<void>;
}
