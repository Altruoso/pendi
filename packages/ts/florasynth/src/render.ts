import * as THREE from "three";
import type { BakedStage, PresetMeta, TreeSpec } from "./types.js";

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

    // Branches (bark).
    const verts = stage.branches.vertexData;
    const inter = new THREE.InterleavedBuffer(verts, 8);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.InterleavedBufferAttribute(inter, 3, 0),
    );
    geo.setAttribute(
      "normal",
      new THREE.InterleavedBufferAttribute(inter, 3, 3),
    );
    geo.setAttribute("uv", new THREE.InterleavedBufferAttribute(inter, 2, 6));
    geo.setIndex(new THREE.BufferAttribute(stage.branches.indices, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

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
    const leaves = this.buildFoliage(
      verts,
      stage.branches.vertexCount,
      bbox,
      preset,
      spec,
    );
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
    verts: Float32Array,
    vcount: number,
    bbox: THREE.Box3,
    preset: PresetMeta,
    spec: TreeSpec,
  ): THREE.InstancedMesh | null {
    const yMin = bbox.min.y;
    const height = bbox.max.y - yMin || 1;
    const yThresh = yMin + height * 0.32; // foliage rides the upper ~68%
    const candidates: number[] = [];
    for (let i = 0; i < vcount; i++) {
      if (verts[i * 8 + 1] > yThresh) candidates.push(i);
    }
    const density = clamp(spec.foliageDensity ?? 0.5, 0, 1);
    const want = Math.min(
      this.maxLeaves,
      Math.floor(candidates.length * density),
    );
    if (want <= 0) return null;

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
      want,
    );
    const m = new THREE.Matrix4();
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
      m.compose(pos, q, scl);
      mesh.setMatrixAt(k, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    return mesh;
  }

  /** Sun azimuth in degrees → directional light position. */
  setLightAngle(deg: number): void {
    const a = (deg * Math.PI) / 180;
    const r = this.frameRadius * 3;
    this.dirLight.position.set(Math.cos(a) * r, r, Math.sin(a) * r);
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

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
