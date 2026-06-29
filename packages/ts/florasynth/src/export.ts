import * as THREE from "three";
import type { BakedTree, PresetMeta } from "./types.js";
import { buildBranchGeometry, buildLeafMatrices } from "./scene.js";

export interface ExportTreeGlbOptions {
  /** Base url where bark/foliage textures are served, e.g. "/florasynth/textures/". */
  textureBaseUrl: string;
  /** Hard ceiling on instanced leaf cards per stage (keeps the file sane). */
  maxLeaves?: number;
  /** Binary GLB (default) vs glTF JSON. */
  binary?: boolean;
}

/**
 * Export a baked tree to a single glTF asset capturing ALL growth stages — each
 * stage a named node ("stage_0_1yr", "stage_1_2yr", …) laid out left → right as a
 * "growth strip", so the file opens to a legible progression and a 3D tool can
 * isolate or animate any stage. Reuses the same geometry/foliage builders the live
 * renderers use (so the export matches what's on screen); the materials mirror
 * render.ts (MeshStandardMaterial → glTF PBR: bark tiled, foliage alpha-tested).
 * Foliage is an InstancedMesh (compact; written as EXT_mesh_gpu_instancing). Returns
 * the GLB ArrayBuffer, or the glTF JSON bytes when `binary` is false.
 */
export async function exportTreeGlb(
  baked: BakedTree,
  preset: PresetMeta,
  opts: ExportTreeGlbOptions,
): Promise<ArrayBuffer> {
  const base = opts.textureBaseUrl.replace(/\/?$/, "/");
  const maxLeaves = opts.maxLeaves ?? 4000;
  const loader = new THREE.TextureLoader();
  const load = async (file: string, srgb: boolean): Promise<THREE.Texture> => {
    const t = await loader.loadAsync(base + file);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };

  // Preload textures once (await so GLTFExporter can read decoded image data) and
  // share across stages — the exporter dedupes a material/image used more than once.
  const bark = await load(preset.bark, true);
  bark.repeat.set(1, 10);
  const barkNormal = preset.barkNormal
    ? await load(preset.barkNormal, false)
    : null;
  if (barkNormal) barkNormal.repeat.set(1, 10);
  const foliage = await load(preset.foliage, true);

  const barkMat = new THREE.MeshStandardMaterial({
    roughness: 0.95,
    map: bark,
    ...(barkNormal ? { normalMap: barkNormal } : {}),
  });
  const foliageMat = new THREE.MeshStandardMaterial({
    map: foliage,
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    roughness: 0.8,
  });

  const root = new THREE.Group();
  root.name = preset.name || "Tree";
  let cursorX = 0;
  baked.stages.forEach((stage, i) => {
    const geo = buildBranchGeometry(stage);
    const node = new THREE.Group();
    node.name = `stage_${i}_${formatYears(stage.years)}`;
    node.add(new THREE.Mesh(geo, barkMat));

    const bbox = geo.boundingBox as THREE.Box3;
    const matrices = buildLeafMatrices(stage, baked.spec, maxLeaves, bbox);
    if (matrices.length) {
      const mesh = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(1, 1),
        foliageMat,
        matrices.length,
      );
      for (let k = 0; k < matrices.length; k++)
        mesh.setMatrixAt(k, matrices[k]);
      mesh.instanceMatrix.needsUpdate = true;
      node.add(mesh);
    }

    // Side-by-side layout: shift each stage to sit just right of the previous one,
    // centred on its own footprint — a left → right growth strip.
    const width = bbox.max.x - bbox.min.x || 1;
    node.position.x = cursorX - (bbox.min.x + bbox.max.x) / 2 + width / 2;
    cursorX += width * 1.4; // a 40% gap between stages
    root.add(node);
  });

  const { GLTFExporter } = await import(
    "three/examples/jsm/exporters/GLTFExporter.js"
  );
  const out = await new GLTFExporter().parseAsync(root, {
    binary: opts.binary !== false,
  });
  if (out instanceof ArrayBuffer) return out;
  // glTF JSON → bytes.
  return new TextEncoder().encode(JSON.stringify(out)).buffer as ArrayBuffer;
}

/** A short, filename/node-safe age label, e.g. 1 → "1yr", 2.5 → "2.5yr". */
function formatYears(years: number): string {
  const r = Math.round(years * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1)}yr`;
}
