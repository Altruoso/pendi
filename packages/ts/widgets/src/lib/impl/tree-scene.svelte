<script lang="ts">
	// The Threlte scene for a baked tree: branch mesh + instanced foliage + light,
	// framed to the tree's bounding sphere. Two modes:
	//   - tile (interactive=false): a calm auto-rotating preview, no input capture
	//     so the parent's click-to-expand still fires.
	//   - expanded (interactive=true): OrbitControls — drag/pinch to orbit + zoom +
	//     pan on touch and mouse, arrow keys to orbit, +/- to zoom.
	// Geometry/foliage come from @pendi/florasynth's shared builders, so a widget
	// renders the exact tree the studio baked.
	import * as THREE from 'three';
	import { T, useThrelte, useTask } from '@threlte/core';
	import { OrbitControls } from '@threlte/extras';
	import { OrbitControls as OrbitControlsImpl } from 'three/examples/jsm/controls/OrbitControls.js';
	import {
		buildBranchGeometry,
		buildLeafMatrices,
		lightPosition,
		type BakedStage,
		type PresetMeta,
		type TreeSpec
	} from '@pendi/florasynth';

	interface Props {
		stage: BakedStage;
		spec: TreeSpec;
		preset: PresetMeta;
		/** Where bark/foliage textures are served, e.g. "/florasynth/textures/". */
		textureBaseUrl: string;
		/** Hand the camera to OrbitControls (expanded view) vs. a passive preview. */
		interactive?: boolean;
		/** Slowly spin (tile preview). Ignored when interactive. */
		autoRotate?: boolean;
		maxLeaves?: number;
	}
	let {
		stage,
		spec,
		preset,
		textureBaseUrl,
		interactive = false,
		autoRotate = true,
		maxLeaves = 4000
	}: Props = $props();

	const { invalidate } = useThrelte();
	const base = $derived(textureBaseUrl.replace(/\/?$/, '/'));

	// Per-scene texture cache; re-render once each texture lands. Deliberately a
	// plain Map, not SvelteMap — it's an internal load cache, not reactive state.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const texCache = new Map<string, THREE.Texture>();
	function tex(file: string, srgb: boolean): THREE.Texture {
		const key = file + (srgb ? '#s' : '');
		let t = texCache.get(key);
		if (!t) {
			t = new THREE.TextureLoader().load(base + file, () => invalidate());
			if (srgb) t.colorSpace = THREE.SRGBColorSpace;
			t.anisotropy = 4;
			texCache.set(key, t);
		}
		return t;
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

	// Framing from the branch bounding sphere (headroom already baked into radius).
	const sphere = $derived(geometry.boundingSphere ?? new THREE.Sphere(new THREE.Vector3(), 1));
	const frameRadius = $derived(sphere.radius * 1.3);
	const dist = $derived(frameRadius / Math.sin((42 * Math.PI) / 180 / 2));
	const camPos = $derived<[number, number, number]>([
		sphere.center.x + dist * 0.55,
		sphere.center.y + frameRadius * 0.15,
		sphere.center.z + dist * 0.84
	]);
	const sun = $derived(lightPosition(spec.lightAngleDeg, frameRadius));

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
		for (const t of texCache.values()) t.dispose();
		texCache.clear();
	});

	// Auto-rotate the tile preview (no controls there). Runs every frame but only
	// asks for a render while actually spinning, so a still tile stays cheap.
	let spin = $state<THREE.Group>();
	useTask(
		(delta: number) => {
			if (!interactive && autoRotate && spin) {
				spin.rotation.y += delta * 0.3;
				invalidate();
			}
		},
		{ autoInvalidate: false }
	);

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
			oc.target.set(sphere.center.x, sphere.center.y, sphere.center.z);
			oc.update();
		} else {
			c.lookAt(sphere.center);
		}
		invalidate();
		// Only freeze the expanded camera once OrbitControls is actually wired.
		if (interactive && oc) framed = true;
	});

	// Keyboard look-around for the expanded view: arrows orbit, +/- dolly.
	$effect(() => {
		if (!interactive) return;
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
					s.phi = Math.min(Math.PI - 0.15, s.phi + rot);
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
		/>
	{/if}
</T.PerspectiveCamera>

<T.HemisphereLight args={[0xffffff, 0x5a6b4a, 0.85]} />
<T.DirectionalLight color={0xfff2d8} intensity={1.25} position={[sun.x, sun.y, sun.z]} />

<T.Group bind:ref={spin}>
	<T.Mesh {geometry} material={barkMat} />
	{#if foliage}
		<T is={foliage} />
	{/if}
</T.Group>
