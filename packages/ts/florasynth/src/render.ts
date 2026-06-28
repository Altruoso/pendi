import * as THREE from "three";
import type { BakedStage, PresetMeta, TreeSpec } from "./types.js";
import {
  buildBranchGeometry,
  buildLeafMatrices,
  lightPosition,
} from "./scene.js";

export interface TreeRendererOptions {
  /** Base url where bark/foliage textures are served, e.g. "/florasynth/textures/". */
  textureBaseUrl: string;
  /** Scene background colour (0xRRGGBB), or null for transparent. */
  background?: number | null;
  /** Slowly spin the tree. */
  autoRotate?: boolean;
  /** Needed if you want to read the canvas back into a thumbnail. */
  preserveDrawingBuffer?: boolean;
  /** Hard ceiling on instanced leaf cards (lower for low-end devices). */
  maxLeaves?: number;
}

/**
 * Framework-agnostic THREE renderer for a baked tree. Used by the home widget,
 * the library viewer, and the studio preview. It only ever renders baked branch
 * geometry plus our own instanced-leaf foliage — never the wasm engine.
 */
export class TreeRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.01, 2000);
  private dirLight: THREE.DirectionalLight;
  private group: THREE.Group | null = null;
  private texCache = new Map<string, THREE.Texture>();
  private base: string;
  private maxLeaves: number;
  private autoRotate: boolean;
  private raf = 0;
  private frameRadius = 3;
  private disposed = false;

  constructor(
    private canvas: HTMLCanvasElement,
    opts: TreeRendererOptions,
  ) {
    this.base = opts.textureBaseUrl.replace(/\/?$/, "/");
    this.maxLeaves = opts.maxLeaves ?? 4000;
    this.autoRotate = !!opts.autoRotate;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: opts.background == null,
      preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
    });
    this.renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
    if (opts.background != null)
      this.scene.background = new THREE.Color(opts.background);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x5a6b4a, 0.85));
    this.dirLight = new THREE.DirectionalLight(0xfff2d8, 1.25);
    this.scene.add(this.dirLight);
    this.resize();
  }

  /** Re-read canvas client size; call on container resize. */
  resize(): void {
    const w = this.canvas.clientWidth || this.canvas.width || 300;
    const h = this.canvas.clientHeight || this.canvas.height || 300;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  private tex(file: string, srgb: boolean): THREE.Texture {
    const key = file + (srgb ? "#s" : "");
    let t = this.texCache.get(key);
    if (!t) {
      t = new THREE.TextureLoader().load(this.base + file, () => this.render());
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      this.texCache.set(key, t);
    }
    return t;
  }

  /** Swap in a baked stage. Disposes the previous tree's GPU resources. */
  setTree(stage: BakedStage, preset: PresetMeta, spec: TreeSpec): void {
    if (this.disposed) return;
    if (this.group) {
      this.scene.remove(this.group);
      disposeObject(this.group);
    }
    const group = new THREE.Group();

    // Branches (bark) — shared builder so the studio and the widget match.
    const geo = buildBranchGeometry(stage);

    const barkMat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    const bark = this.tex(preset.bark, true);
    bark.wrapS = bark.wrapT = THREE.RepeatWrapping;
    bark.repeat.set(1, 10);
    barkMat.map = bark;
    if (preset.barkNormal) {
      const n = this.tex(preset.barkNormal, false);
      n.wrapS = n.wrapT = THREE.RepeatWrapping;
      n.repeat.set(1, 10);
      barkMat.normalMap = n;
    }
    group.add(new THREE.Mesh(geo, barkMat));

    const bbox = geo.boundingBox as THREE.Box3;
    const leaves = this.buildFoliage(stage, bbox, preset, spec);
    if (leaves) group.add(leaves);

    this.group = group;
    this.scene.add(group);

    const sphere = geo.boundingSphere as THREE.Sphere;
    this.frameRadius = sphere.radius * 1.3; // headroom for foliage overhang
    this.frameCamera(sphere.center);
    this.setLightAngle(spec.lightAngleDeg);
    this.render();
    if (this.autoRotate) this.startAutoRotate();
  }

  private buildFoliage(
    stage: BakedStage,
    bbox: THREE.Box3,
    preset: PresetMeta,
    spec: TreeSpec,
  ): THREE.InstancedMesh | null {
    const matrices = buildLeafMatrices(stage, spec, this.maxLeaves, bbox);
    if (!matrices.length) return null;

    const leafTex = this.tex(preset.foliage, true);
    const mat = new THREE.MeshStandardMaterial({
      map: leafTex,
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      roughness: 0.8,
    });
    const mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      mat,
      matrices.length,
    );
    for (let k = 0; k < matrices.length; k++) mesh.setMatrixAt(k, matrices[k]);
    mesh.instanceMatrix.needsUpdate = true;
    return mesh;
  }

  /** Sun azimuth in degrees → directional light position. */
  setLightAngle(deg: number): void {
    this.dirLight.position.copy(lightPosition(deg, this.frameRadius));
    this.render();
  }

  private frameCamera(center: THREE.Vector3): void {
    const fovV = (this.camera.fov * Math.PI) / 180;
    const aspect = this.camera.aspect || 1;
    const fovH = 2 * Math.atan(Math.tan(fovV / 2) * aspect);
    const limiting = aspect >= 1 ? fovV : fovH;
    const dist = this.frameRadius / Math.sin(limiting / 2);
    this.camera.near = Math.max(0.01, dist - this.frameRadius * 2);
    this.camera.far = dist + this.frameRadius * 4;
    this.camera.position.set(
      center.x + dist * 0.55,
      center.y + this.frameRadius * 0.15,
      center.z + dist * 0.84,
    );
    this.camera.lookAt(center);
    this.camera.updateProjectionMatrix();
    if (this.group) this.group.position.set(0, 0, 0);
    this.orbitCenter.copy(center);
  }

  private orbitCenter = new THREE.Vector3();

  startAutoRotate(): void {
    if (this.raf) return;
    const tick = () => {
      if (this.disposed) return;
      if (this.group) this.group.rotateOnAxis(UP, 0.004);
      this.render();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stopAutoRotate(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  render(): void {
    if (this.disposed) return;
    this.renderer.render(this.scene, this.camera);
  }

  /** Capture the current frame as a PNG blob (needs preserveDrawingBuffer). */
  async captureBlob(): Promise<Blob> {
    this.render();
    return new Promise((res, rej) =>
      this.canvas.toBlob(
        (b) => (b ? res(b) : rej(new Error("toBlob failed"))),
        "image/png",
      ),
    );
  }

  dispose(): void {
    this.disposed = true;
    this.stopAutoRotate();
    if (this.group) disposeObject(this.group);
    for (const t of this.texCache.values()) t.dispose();
    this.texCache.clear();
    this.renderer.dispose();
  }
}

const UP = new THREE.Vector3(0, 1, 0);

function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) mat.dispose();
  });
}
