<script lang="ts">
	// The Threlte scene for a baked tree: branch mesh + instanced foliage + light,
	// framed to the tree's bounding sphere. When `interactive`, OrbitControls drives
	// the camera (drag/pinch to orbit + zoom on touch and mouse; arrow keys + -/+
	// when `keyboard`); a `onTap` lets the tile water on a tap (vs. a drag orbit).
	// Watering (`rainKey` ticks) plays a short droplet rain burst. Geometry/foliage
	// come from @pendi/florasynth's shared builders, so a widget renders the exact
	// tree the studio baked.
	import * as THREE from 'three';
	import { T, useThrelte, useTask } from '@threlte/core';
	import { OrbitControls } from '@threlte/extras';
	import { OrbitControls as OrbitControlsImpl } from 'three/examples/jsm/controls/OrbitControls.js';
	import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
	import {
		buildBranchGeometry,
		buildLeafMatrices,
		lightPosition,
		type BakedStage,
		type PresetMeta,
		type TreeSpec
	} from '@pendi/florasynth';
	import { skyPreset, groundPreset } from '../../tree-env.js';
	import { createTextureCache } from './textures.js';

	interface Props {
		stage: BakedStage;
		spec: TreeSpec;
		preset: PresetMeta;
		/** Where bark/foliage textures are served, e.g. "/florasynth/textures/". A
		 *  DIRECTORY, and never a stamped one — the epoch goes on `assetVersion`. */
		textureBaseUrl: string;
		/** The static-asset cache epoch (`ctx.assetVersion`), passed as the NUMBER it
		 *  is rather than pre-applied to `textureBaseUrl`: a query parameter belongs
		 *  on the finished FILE url, which is what this scene composes. A base stamped
		 *  on top of this prop is no longer fatal — the file is spliced in ahead of the
		 *  query — but it comes back double-stamped (`…/bark_color2.jpg?v=3&v=3`), a
		 *  second cache key for the same bytes. It WAS fatal: the scene used to append the file
		 *  after the base's `?`, requesting `/florasynth/textures/?v=3/bark_color2.jpg`
		 *  — the bare directory, 403 in production. Undefined until an admin has ever
		 *  bumped the epoch; the urls are bare until then. */
		assetVersion?: number;
		/** Hand the camera to OrbitControls (drag/pinch/keys to look around). */
		interactive?: boolean;
		/** Slowly spin. Off by default — both surfaces are user-driven now. */
		autoRotate?: boolean;
		/** Listen for arrow/+- keys (a global listener) — only the single fullscreen
		 *  view sets this; tiles don't, so N tiles don't all grab the arrow keys. */
		keyboard?: boolean;
		maxLeaves?: number;
		/** A tap (pointer down+up without a drag) on the canvas — the tile wires this
		 *  to watering, so a tap waters while a drag orbits. */
		onTap?: () => void;
		/** Ticks up on each watering — drives a short falling-rain burst over the
		 *  tree. The initial value never rains; only changes do. */
		rainKey?: number;
		/** Environment: sky + ground preset ids (see tree-env.ts). */
		sky?: string;
		ground?: string;
		/** Poly Haven overrides: equirect HDRI as the sky + a PBR diffuse for the
		 *  ground. When set they replace the gradient sky / flat ground colour. */
		skyHdrUrl?: string;
		groundTexUrl?: string;
	}
	let {
		stage,
		spec,
		preset,
		textureBaseUrl,
		assetVersion,
		interactive = false,
		autoRotate = false,
		keyboard = false,
		maxLeaves = 4000,
		onTap,
		rainKey,
		sky,
		ground,
		skyHdrUrl,
		groundTexUrl
	}: Props = $props();

	const { invalidate, dom, scene } = useThrelte();

	// Per-scene texture cache; re-render once each texture lands. It lives in
	// textures.ts (keyed by the resolved url, so a late epoch is a miss and the
	// miss is the re-fetch) and takes the loader as a callback, which is what lets
	// a test assert the urls this scene really requests.
	const textures = createTextureCache<THREE.Texture>((url, srgb) => {
		const t = new THREE.TextureLoader().load(url, () => invalidate());
		if (srgb) t.colorSpace = THREE.SRGBColorSpace;
		t.anisotropy = 4;
		return t;
	});
	// Reading both props HERE, on every call, is deliberate: `tex` runs inside
	// `$derived.by`, so this is what makes barkMat/foliage depend on the base and
	// the epoch. The old shape read them only on a cache miss, so a material built
	// from a cached texture tracked neither and could never rebuild.
	function tex(file: string, srgb: boolean): THREE.Texture {
		return textures.get({ base: textureBaseUrl, file, version: assetVersion, srgb });
	}

	// Branch geometry — rebuilt only when the baked stage changes (tap-to-water).
	const geometry = $derived(buildBranchGeometry(stage));

	const barkMat = $derived.by(() => {
		const mat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
		const bark = tex(preset.bark, true);
		bark.wrapS = bark.wrapT = THREE.RepeatWrapping;
		bark.repeat.set(1, 10);
		mat.map = bark;
		if (preset.barkNormal) {
			const n = tex(preset.barkNormal, false);
			n.wrapS = n.wrapT = THREE.RepeatWrapping;
			n.repeat.set(1, 10);
			mat.normalMap = n;
		}
		return mat;
	});

	const foliage = $derived.by(() => {
		const bbox = geometry.boundingBox;
		if (!bbox) return null;
		const matrices = buildLeafMatrices(stage, spec, maxLeaves, bbox);
		if (!matrices.length) return null;
		const mat = new THREE.MeshStandardMaterial({
			map: tex(preset.foliage, true),
			alphaTest: 0.4,
			side: THREE.DoubleSide,
			roughness: 0.8
		});
		const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, matrices.length);
		for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
		mesh.instanceMatrix.needsUpdate = true;
		return mesh;
	});

	// Framing: distance from the bounding sphere (headroom baked into radius), but
	// the focus point is a STABLE, deterministic spot — horizontally centered on the
	// tree's extent, at a fixed fraction of its height — not the bounding-sphere
	// center, which drifts with branch asymmetry and would re-aim the camera at a
	// different spot each time the tree re-mounts (e.g. after a studio round-trip).
	const sphere = $derived(geometry.boundingSphere ?? new THREE.Sphere(new THREE.Vector3(), 1));
	const frameRadius = $derived(sphere.radius * 1.3);
	const dist = $derived(frameRadius / Math.sin((42 * Math.PI) / 180 / 2));
	const focus = $derived.by(() => {
		const bb = geometry.boundingBox;
		if (!bb) return sphere.center.clone();
		return new THREE.Vector3(
			(bb.min.x + bb.max.x) / 2,
			bb.min.y + (bb.max.y - bb.min.y) * 0.42,
			(bb.min.z + bb.max.z) / 2
		);
	});
	const camPos = $derived<[number, number, number]>([
		focus.x + dist * 0.55,
		focus.y + frameRadius * 0.15,
		focus.z + dist * 0.84
	]);
	const sun = $derived(lightPosition(spec.lightAngleDeg, frameRadius));

	// Environment: a gradient sky dome (drawn as a background — no depth) and a
	// ground disc at the tree's base. Both come from editable presets (tree-env.ts).
	const skyP = $derived(skyPreset(sky));
	const groundP = $derived(groundPreset(ground));
	const groundY = $derived(geometry.boundingBox ? geometry.boundingBox.min.y : 0);
	const skyMat = new THREE.ShaderMaterial({
		uniforms: { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() } },
		vertexShader:
			'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
		fragmentShader:
			'uniform vec3 top; uniform vec3 bottom; varying vec3 vDir; void main(){ float t = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, t), 1.0); }',
		side: THREE.BackSide,
		depthWrite: false,
		depthTest: false
	});
	$effect(() => {
		skyMat.uniforms.top.value.set(skyP.top);
		skyMat.uniforms.bottom.value.set(skyP.bottom);
		invalidate();
	});
	$effect(() => () => skyMat.dispose());

	// A Poly Haven HDRI, when chosen, becomes the equirect sky + image-based light:
	// it owns scene.background (so the gradient dome is hidden) and scene.environment
	// (ambient tint on the tree). Clearing it returns to the gradient dome.
	function clearSky() {
		const bg = scene.background as THREE.Texture | null;
		if (bg && bg.isTexture) bg.dispose();
		scene.background = null;
		scene.environment = null;
		invalidate();
	}
	// Guard on the URL so this only (re)loads when the HDRI actually changes. A
	// config change from watering re-fires the effect with the SAME url; without
	// the guard its cleanup would null scene.background every tap → a sky flash.
	let appliedHdrUrl: string | null | undefined = undefined;
	$effect(() => {
		const url = skyHdrUrl ?? null;
		if (url === appliedHdrUrl) return;
		appliedHdrUrl = url;
		if (!url) {
			clearSky();
			return;
		}
		let cancelled = false;
		new RGBELoader().load(
			url,
			(texture) => {
				if (cancelled) {
					texture.dispose();
					return;
				}
				texture.mapping = THREE.EquirectangularReflectionMapping;
				const prev = scene.background as THREE.Texture | null;
				scene.background = texture;
				scene.environment = texture;
				if (prev && prev.isTexture && prev !== texture) prev.dispose();
				invalidate();
			},
			undefined,
			() => {} // load failed (offline / CORS) → keep the gradient dome
		);
		// Only cancel the in-flight load on re-run; never null the background here
		// (that's what caused the flash). The unmount cleanup below releases it.
		return () => {
			cancelled = true;
		};
	});
	$effect(() => () => clearSky());

	// A Poly Haven PBR diffuse for the ground disc, tiled across it. null → the flat
	// preset colour. URL-guarded for the same reason (no reload / flash on watering).
	let groundTex = $state<THREE.Texture | null>(null);
	let appliedGroundUrl: string | null | undefined = undefined;
	$effect(() => {
		const url = groundTexUrl ?? null;
		if (url === appliedGroundUrl) return;
		appliedGroundUrl = url;
		const prev = groundTex;
		if (!url) {
			groundTex = null;
		} else {
			const t = new THREE.TextureLoader().load(url, () => invalidate());
			t.colorSpace = THREE.SRGBColorSpace;
			t.wrapS = t.wrapT = THREE.RepeatWrapping;
			t.repeat.set(6, 6);
			t.anisotropy = 4;
			groundTex = t;
		}
		prev?.dispose();
		invalidate();
	});
	$effect(() => () => groundTex?.dispose());

	// Watering rain: a short burst of droplets falling through the tree's own space
	// (so it falls in perspective). `rainKey` ticking up starts a burst; between
	// bursts the points are unmounted, so it costs nothing. A soft round sprite
	// makes the drops read as water, not blocky squares.
	const RAIN_COUNT = 320;
	const RAIN_DURATION = 1.7; // seconds
	const dropTex = makeDropTexture();
	const rainMat = new THREE.PointsMaterial({
		map: dropTex,
		color: 0x6aa6e8,
		size: 0.3,
		sizeAttenuation: true,
		transparent: true,
		opacity: 0,
		depthWrite: false
	});
	// Scale the drops with the tree so they read clearly at any size (the old fixed
	// 0.08 was invisible on a grown tree).
	$effect(() => {
		rainMat.size = Math.max(0.22, frameRadius * 0.09);
	});
	const rain = $derived.by(() => {
		const bbox = geometry.boundingBox;
		if (!bbox) return null;
		const spread = frameRadius * 1.25;
		const bottom = bbox.min.y - frameRadius * 0.1;
		const range = bbox.max.y + frameRadius * 0.5 - bottom;
		const pos = new Float32Array(RAIN_COUNT * 3);
		const vel = new Float32Array(RAIN_COUNT);
		for (let i = 0; i < RAIN_COUNT; i++) {
			pos[i * 3] = sphere.center.x + (Math.random() * 2 - 1) * spread;
			pos[i * 3 + 1] = bottom + Math.random() * range;
			pos[i * 3 + 2] = sphere.center.z + (Math.random() * 2 - 1) * spread;
			vel[i] = range * (0.6 + Math.random() * 0.7);
		}
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
		return { geo, pos, vel, bottom, range };
	});
	$effect(() => {
		rainMat.size = Math.max(0.01, frameRadius * 0.025);
	});

	let rainActive = $state(false);
	let rainT = RAIN_DURATION + 1;
	let lastRainKey = -1;
	$effect(() => {
		const k = rainKey ?? 0;
		if (k === lastRainKey) return;
		const first = lastRainKey === -1;
		lastRainKey = k;
		if (!first && k > 0) {
			rainT = 0;
			rainActive = true;
			invalidate();
		}
	});

	$effect(() => {
		const r = rain;
		return () => r?.geo.dispose();
	});
	$effect(() => () => {
		rainMat.dispose();
		dropTex.dispose();
	});

	// Dispose GPU resources when their input changes, and on unmount — Svelte's
	// $derived recomputation doesn't free the old THREE objects. One effect per
	// resource so a stage change can't dispose a material that didn't change.
	$effect(() => {
		const g = geometry;
		return () => g.dispose();
	});
	$effect(() => {
		const m = barkMat;
		return () => m.dispose();
	});
	$effect(() => {
		const f = foliage;
		return () => {
			if (f) {
				f.geometry.dispose();
				(f.material as THREE.Material).dispose();
			}
		};
	});
	$effect(() => () => {
		for (const t of textures.values()) t.dispose();
		textures.clear();
	});

	// Auto-rotate the tile preview (no controls there). Runs every frame but only
	// asks for a render while actually spinning, so a still tile stays cheap.
	let spin = $state<THREE.Group>();
	useTask(
		(delta: number) => {
			let dirty = false;
			if (!interactive && autoRotate && spin) {
				spin.rotation.y += delta * 0.3;
				dirty = true;
			}
			if (rainActive) {
				const r = rain;
				if (r) {
					rainT += delta;
					for (let i = 0; i < RAIN_COUNT; i++) {
						let y = r.pos[i * 3 + 1] - r.vel[i] * delta;
						if (y < r.bottom) y += r.range; // recycle to the top
						r.pos[i * 3 + 1] = y;
					}
					r.geo.attributes.position.needsUpdate = true;
					// Fade in fast, hold, fade out — peak opacity ~0.6.
					const t = rainT / RAIN_DURATION;
					const peak = 0.6;
					rainMat.opacity =
						t >= 1
							? 0
							: t < 0.18
								? (t / 0.18) * peak
								: t > 0.6
									? (1 - (t - 0.6) / 0.4) * peak
									: peak;
					if (rainT >= RAIN_DURATION) rainActive = false;
				} else {
					rainActive = false;
				}
				dirty = true;
			}
			if (dirty) invalidate();
		},
		{ autoInvalidate: false }
	);

	// A soft round droplet sprite (a radial gradient on a small canvas), so rain
	// points render as water rather than blocky squares.
	function makeDropTexture(): THREE.Texture {
		const c = document.createElement('canvas');
		c.width = c.height = 32;
		const ctx = c.getContext('2d')!;
		const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
		g.addColorStop(0, 'rgba(186,222,255,0.95)');
		g.addColorStop(0.5, 'rgba(110,170,235,0.55)');
		g.addColorStop(1, 'rgba(80,140,215,0)');
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, 32, 32);
		return new THREE.CanvasTexture(c);
	}

	// Frame the camera. The tile reframes on every growth stage; the expanded view
	// frames once and then OrbitControls owns the camera (so watering won't snap
	// the user's orbit back).
	let cam = $state<THREE.PerspectiveCamera>();
	let controls = $state<OrbitControlsImpl>();
	let framed = false;
	$effect(() => {
		const c = cam;
		if (!c) return;
		if (interactive && framed) return;
		c.position.set(camPos[0], camPos[1], camPos[2]);
		c.near = Math.max(0.01, frameRadius * 0.05);
		c.far = frameRadius * 60;
		c.updateProjectionMatrix();
		const oc = controls;
		if (oc) {
			oc.target.set(focus.x, focus.y, focus.z);
			oc.update();
		} else {
			c.lookAt(focus);
		}
		invalidate();
		// Only freeze the expanded camera once OrbitControls is actually wired.
		if (interactive && oc) framed = true;
	});

	// Keyboard look-around for the fullscreen view: arrows orbit, +/- dolly.
	$effect(() => {
		if (!interactive || !keyboard) return;
		const c = cam;
		const oc = controls;
		if (!c || !oc) return;
		const onKey = (e: KeyboardEvent) => {
			const rot = 0.12;
			const zoom = 0.88;
			const target = oc.target;
			const offset = c.position.clone().sub(target);
			const s = new THREE.Spherical().setFromVector3(offset);
			switch (e.key) {
				case 'ArrowLeft':
					s.theta += rot;
					break;
				case 'ArrowRight':
					s.theta -= rot;
					break;
				case 'ArrowUp':
					s.phi = Math.max(0.15, s.phi - rot);
					break;
				case 'ArrowDown':
					// Match OrbitControls' maxPolarAngle — never dip below the floor.
					s.phi = Math.min(Math.PI / 2 - 0.05, s.phi + rot);
					break;
				case '+':
				case '=':
					s.radius *= zoom;
					break;
				case '-':
				case '_':
					s.radius /= zoom;
					break;
				default:
					return;
			}
			e.preventDefault();
			offset.setFromSpherical(s);
			c.position.copy(target).add(offset);
			c.lookAt(target);
			oc.update();
			invalidate();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	// Tap-to-water: a pointerup close to its pointerdown (not a drag) fires onTap.
	// Lives next to OrbitControls — a drag orbits, a tap waters.
	$effect(() => {
		if (!onTap || !dom) return;
		let sx = 0,
			sy = 0,
			st = 0,
			id = -1;
		const down = (e: PointerEvent) => {
			sx = e.clientX;
			sy = e.clientY;
			st = e.timeStamp;
			id = e.pointerId;
		};
		const up = (e: PointerEvent) => {
			if (e.pointerId !== id) return;
			if (Math.hypot(e.clientX - sx, e.clientY - sy) < 6 && e.timeStamp - st < 350) onTap?.();
		};
		dom.addEventListener('pointerdown', down);
		dom.addEventListener('pointerup', up);
		return () => {
			dom.removeEventListener('pointerdown', down);
			dom.removeEventListener('pointerup', up);
		};
	});
</script>

<T.PerspectiveCamera bind:ref={cam} makeDefault fov={42}>
	{#if interactive}
		<OrbitControls
			bind:ref={controls}
			enableDamping
			dampingFactor={0.08}
			{autoRotate}
			autoRotateSpeed={0.5}
			enablePan
			minDistance={frameRadius * 0.35}
			maxDistance={frameRadius * 8}
			maxPolarAngle={Math.PI / 2 - 0.05}
		/>
	{/if}
</T.PerspectiveCamera>

<T.HemisphereLight args={[0xffffff, 0x5a6b4a, 0.85]} />
<T.DirectionalLight color={0xfff2d8} intensity={1.25} position={[sun.x, sun.y, sun.z]} />

<!-- Gradient sky dome (background, depth-less) — hidden when an HDRI owns the
     scene background — + ground disc at the tree's base. -->
{#if !skyHdrUrl}
	<T.Mesh
		material={skyMat}
		renderOrder={-1}
		position={[focus.x, focus.y, focus.z]}
		scale={frameRadius * 25}
	>
		<T.SphereGeometry args={[1, 24, 16]} />
	</T.Mesh>
{/if}

{#if groundP.color || groundTexUrl}
	<!-- Keyed only on whether a texture EXISTS, so the material recompiles when a
	     map appears/disappears (USE_MAP) — but texture↔texture swaps and watering
	     update reactively without a remount (no flash). -->
	{#key !!groundTexUrl}
		<T.Mesh position={[focus.x, groundY, focus.z]} rotation={[-Math.PI / 2, 0, 0]}>
			<T.CircleGeometry args={[frameRadius * 7, 48]} />
			<T.MeshStandardMaterial
				map={groundTex}
				color={groundTex ? '#ffffff' : groundP.color}
				roughness={1}
				metalness={0}
			/>
		</T.Mesh>
	{/key}
{/if}

<T.Group bind:ref={spin}>
	<T.Mesh {geometry} material={barkMat} />
	{#if foliage}
		<T is={foliage} />
	{/if}
</T.Group>

{#if rainActive && rain}
	<T.Points geometry={rain.geo} material={rainMat} />
{/if}
