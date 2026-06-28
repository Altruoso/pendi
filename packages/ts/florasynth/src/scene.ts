import * as THREE from "three";
import type { BakedStage, TreeSpec } from "./types.js";

// Pure THREE builders shared by every surface that draws a baked tree — the
// imperative studio renderer (render.ts) and the Threlte widget/expanded view
// (@pendi/widgets). Keeping the geometry + foliage sampling here means the wasm
// studio and the declarative widget can never drift apart. No framework here,
// just THREE math.

/**
 * Branch geometry from a baked stage's interleaved vertex data (8 floats/vertex:
 * position(3), normal(3), uv(2)) plus its index buffer. Bounding box/sphere are
 * computed so callers can frame the camera and sample the canopy.
 */
export function buildBranchGeometry(stage: BakedStage): THREE.BufferGeometry {
  const inter = new THREE.InterleavedBuffer(stage.branches.vertexData, 8);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    "position",
    new THREE.InterleavedBufferAttribute(inter, 3, 0),
  );
  geo.setAttribute("normal", new THREE.InterleavedBufferAttribute(inter, 3, 3));
  geo.setAttribute("uv", new THREE.InterleavedBufferAttribute(inter, 2, 6));
  geo.setIndex(new THREE.BufferAttribute(stage.branches.indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Deterministic per-leaf transforms for the instanced foliage, sampled from the
 * upper ~68% of the branch vertices. Pure: returns the matrices and the caller
 * supplies the material + InstancedMesh, so this works for both the imperative
 * renderer and a declarative `<T.InstancedMesh>`. `seed` drives a stable PRNG, so
 * the same spec always lays out the same leaves.
 */
export function buildLeafMatrices(
  stage: BakedStage,
  spec: TreeSpec,
  maxLeaves: number,
  bbox: THREE.Box3,
): THREE.Matrix4[] {
  const verts = stage.branches.vertexData;
  const vcount = stage.branches.vertexCount;
  const yMin = bbox.min.y;
  const height = bbox.max.y - yMin || 1;
  const yThresh = yMin + height * 0.32; // foliage rides the upper ~68%
  const candidates: number[] = [];
  for (let i = 0; i < vcount; i++) {
    if (verts[i * 8 + 1] > yThresh) candidates.push(i);
  }
  const density = clamp(spec.foliageDensity ?? 0.5, 0, 1);
  const want = Math.min(maxLeaves, Math.floor(candidates.length * density));
  if (want <= 0) return [];

  const out: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const size = spec.foliageSize ?? 0.6;
  const rnd = mulberry32(spec.seed * 2654435761);
  const stepF = candidates.length / want;
  for (let k = 0; k < want; k++) {
    const vi = candidates[Math.floor(k * stepF)];
    pos.set(verts[vi * 8], verts[vi * 8 + 1], verts[vi * 8 + 2]);
    e.set(rnd() * Math.PI, rnd() * Math.PI * 2, rnd() * Math.PI);
    q.setFromEuler(e);
    const s = size * (0.7 + rnd() * 0.6);
    scl.set(s, s, s);
    out.push(new THREE.Matrix4().compose(pos, q, scl));
  }
  return out;
}

/** Where to put the sun: azimuth in degrees → a directional-light position on a
 *  sphere of `radius`, biased overhead. */
export function lightPosition(deg: number, radius: number): THREE.Vector3 {
  const a = (deg * Math.PI) / 180;
  const r = radius * 3;
  return new THREE.Vector3(Math.cos(a) * r, r, Math.sin(a) * r);
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
