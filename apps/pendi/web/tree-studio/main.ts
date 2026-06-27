// Tree Studio — a standalone, cross-origin-isolated page. It runs the FloraSynth
// wasm engine (which needs SharedArrayBuffer, hence the isolation), lets the user
// shape a tree, then bakes every growth stage + a thumbnail and hands the bundle
// back to the app via IndexedDB. The rest of the app never loads the wasm.
import {
	type BakedTree,
	type FloraModule,
	type FloraParams,
	type PresetMeta,
	type TreeSpec,
	PRESETS,
	TreeRenderer,
	bakeTree,
	defaultSpec,
	encodeBakedTree,
	growMesh,
	presetOr,
	writeHandoff
} from '@pendi/florasynth';
import { Knob } from './knob';

const TEXTURE_BASE = '/tree-studio/textures/';
const ENGINE_URL = '/tree-studio/engine.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (msg: string) => ($('status').textContent = msg);

const params = new URLSearchParams(location.search);
const returnUrl = params.get('return') || '/';

let spec: TreeSpec = readInitialSpec();
let fs: FloraModule | null = null;
let renderer: TreeRenderer | null = null;
const paramCache = new Map<string, FloraParams>();
let regenToken = 0;

function readInitialSpec(): TreeSpec {
	const raw = params.get('spec');
	if (raw) {
		try {
			return { ...defaultSpec(), ...JSON.parse(atob(raw)) } as TreeSpec;
		} catch {
			/* fall through */
		}
	}
	return defaultSpec();
}

async function presetParams(presetId: string): Promise<FloraParams> {
	const hit = paramCache.get(presetId);
	if (hit) return hit;
	const res = await fetch(`/tree-studio/presets/${presetId}.json`);
	const json = (await res.json()) as { parameters: FloraParams };
	paramCache.set(presetId, json.parameters);
	return json.parameters;
}

const knobs: Record<string, Knob> = {};

function bindControls() {
	const species = $<HTMLSelectElement>('species');
	species.innerHTML = PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
	species.value = spec.presetId;
	species.addEventListener('change', () => {
		spec = { ...spec, presetId: species.value };
		regenerate();
	});

	const seed = $<HTMLInputElement>('seed');
	seed.value = String(spec.seed);
	seed.addEventListener('change', () => {
		spec = { ...spec, seed: Math.max(0, Math.round(Number(seed.value) || 0)) };
		regenerate();
	});
	$('reseed').addEventListener('click', () => {
		const v = Math.floor(Math.random() * 100000);
		spec = { ...spec, seed: v };
		seed.value = String(v);
		regenerate();
	});

	// The light is a full-circle compass (drag the sun around the tree); the rest
	// are arc knobs. Light + foliage update live; geometry regrows on release.
	knobs.lightAngle = new Knob({
		label: 'Light',
		mode: 'angle',
		min: 0,
		max: 360,
		step: 5,
		value: spec.lightAngleDeg,
		format: (v) => `${v}°`,
		onInput: (v) => {
			spec = { ...spec, lightAngleDeg: v };
			renderer?.setLightAngle(v);
		}
	});
	knobs.startYears = new Knob({
		label: 'Starting age',
		min: 1,
		max: 40,
		step: 1,
		value: spec.startYears,
		format: (v) => `${v} yr`,
		onInput: (v) => {
			spec = { ...spec, startYears: v };
			if (spec.growthCapYears < v) {
				spec = { ...spec, growthCapYears: v };
				knobs.cap?.setValue(v);
			}
		},
		onCommit: () => regenerate()
	});
	knobs.cap = new Knob({
		label: 'Growth limit',
		min: 4,
		max: 60,
		step: 1,
		value: spec.growthCapYears,
		format: (v) => `${v} yr`,
		onInput: (v) => {
			spec = { ...spec, growthCapYears: v };
		},
		onCommit: () => regenerate()
	});
	knobs.perTap = new Knob({
		label: 'Per watering',
		min: 1,
		max: 10,
		step: 1,
		value: spec.growthPerTapYears,
		format: (v) => `${v} yr`,
		onInput: (v) => {
			spec = { ...spec, growthPerTapYears: v };
		},
		onCommit: () => regenerate()
	});
	knobs.foliageDensity = new Knob({
		label: 'Foliage',
		min: 0,
		max: 1,
		step: 0.05,
		value: spec.foliageDensity,
		format: (v) => v.toFixed(2),
		onInput: (v) => {
			spec = { ...spec, foliageDensity: v };
			rerenderFoliage();
		}
	});
	knobs.foliageSize = new Knob({
		label: 'Leaf size',
		min: 0.2,
		max: 1.4,
		step: 0.05,
		value: spec.foliageSize,
		format: (v) => v.toFixed(2),
		onInput: (v) => {
			spec = { ...spec, foliageSize: v };
			rerenderFoliage();
		}
	});
	$('knobs').append(
		knobs.lightAngle.el,
		knobs.startYears.el,
		knobs.cap.el,
		knobs.perTap.el,
		knobs.foliageDensity.el,
		knobs.foliageSize.el
	);

	$('regen').addEventListener('click', regenerate);
	$('save').addEventListener('click', save);
}

let currentPreset: PresetMeta = presetOr(spec.presetId);

let foliageTimer = 0;
function rerenderFoliage() {
	if (!lastStage || !renderer) return;
	clearTimeout(foliageTimer);
	foliageTimer = window.setTimeout(() => renderer!.setTree(lastStage!, currentPreset, spec), 120);
}

let lastStage: Awaited<ReturnType<typeof growMesh>> | null = null;
let regenTimer = 0;

function regenerate() {
	clearTimeout(regenTimer);
	regenTimer = window.setTimeout(doRegenerate, 180);
}

async function doRegenerate() {
	if (!fs || !renderer) return;
	const token = ++regenToken;
	currentPreset = presetOr(spec.presetId);
	status('Growing…');
	try {
		const t0 = performance.now();
		const p = await presetParams(spec.presetId);
		const stage = await growMesh(fs, p, spec, spec.growthCapYears);
		if (token !== regenToken) return; // superseded
		lastStage = stage;
		renderer.setTree(stage, currentPreset, spec);
		status(
			`${currentPreset.name} · ${stage.years} yr · ${stage.branches.vertexCount.toLocaleString()} verts · ${Math.round(performance.now() - t0)} ms`
		);
	} catch (err) {
		status(`Could not grow tree: ${String(err)}`);
	}
}

async function save() {
	if (!fs) return;
	const saveBtn = $<HTMLButtonElement>('save');
	saveBtn.disabled = true;
	try {
		const p = await presetParams(spec.presetId);
		let baked: BakedTree;
		try {
			baked = await bakeTree(fs, p, spec, {
				budgetMsPerStage: 3000,
				onStage: (done, total) => status(`Baking stage ${done}/${total}…`)
			});
		} catch (err) {
			status(`This tree is too heavy to save smoothly (${String(err)}). Try a lower growth limit.`);
			saveBtn.disabled = false;
			return;
		}
		status('Rendering thumbnail…');
		const thumb = await renderThumbnail(baked, currentPreset);
		const handoff = {
			name: currentPreset.name,
			spec,
			blob: encodeBakedTree(baked),
			thumbnail: thumb,
			createdAt: new Date().toISOString()
		};
		await writeHandoff(handoff);
		status('Saved. Returning…');
		location.href = returnUrl;
	} catch (err) {
		status(`Save failed: ${String(err)}`);
		saveBtn.disabled = false;
	}
}

async function renderThumbnail(baked: BakedTree, preset: PresetMeta): Promise<Blob> {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 512;
	const r = new TreeRenderer(canvas, {
		textureBaseUrl: TEXTURE_BASE,
		background: 0xf6f1e7,
		preserveDrawingBuffer: true
	});
	r.setTree(baked.stages[baked.stages.length - 1], preset, baked.spec);
	// Give textures a beat to decode before capture.
	await new Promise((res) => setTimeout(res, 350));
	const blob = await r.captureBlob();
	r.dispose();
	return blob;
}

async function boot() {
	bindControls();
	const canvas = $<HTMLCanvasElement>('preview');
	renderer = new TreeRenderer(canvas, {
		textureBaseUrl: TEXTURE_BASE,
		background: 0xeef3ee,
		autoRotate: true,
		preserveDrawingBuffer: true
	});
	window.addEventListener('resize', () => renderer?.resize());
	if (!self.crossOriginIsolated) {
		status('This page needs cross-origin isolation to run the tree engine.');
		return;
	}
	status('Loading engine…');
	try {
		fs = (await import(/* @vite-ignore */ ENGINE_URL)) as unknown as FloraModule;
	} catch (err) {
		status(`Engine failed to load: ${String(err)}`);
		return;
	}
	await doRegenerate();
}

boot();
