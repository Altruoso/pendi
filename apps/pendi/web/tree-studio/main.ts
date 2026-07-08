// Tree Studio — a standalone, cross-origin-isolated page. It shapes a FloraSynth
// tree and bakes it, then hands the bundle back to the app via IndexedDB. The
// heavy wasm engine runs in a Web Worker (see ./worker.ts) so a slow grow never
// freezes the studio; only the THREE preview renders on this thread.
import {
	type BakedStage,
	type BakedTree,
	type FloraParams,
	type PresetMeta,
	type TreeSpec,
	PRESETS,
	TreeRenderer,
	decodeBakedTree,
	defaultSpec,
	encodeBakedTree,
	exportTreeGlb,
	presetOr,
	writeHandoff
} from '@pendi/florasynth';
import { LIBRARY_TREE_MAX_BYTES } from '@pendi/types';
import { Knob } from './knob';
import { TreeEngine, type TreeEngineClient } from './engine-client';
import { TreeEngineNative, isTauri } from './engine-client-native';

// Keep the growth limit low enough that a baked lifecycle bundle stays under the
// library's per-object cap with margin. Bundle size climbs steeply with the cap:
// a Dogwood bakes to ~9 MB at 24 yr, ~16 MB at 30 yr, ~23 MB at 36 yr, ~42 MB at
// 60 yr — and denser species run heavier. 36 yr still fits the 25 MB cap for most
// species; the save guard below is the real backstop (it stops + tells you when a
// particular tree runs over), this just keeps the knob in a usually-saveable range.
const MAX_GROWTH_LIMIT_YEARS = 36;

const TEXTURE_BASE = '/tree-studio/textures/';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Full-stage loading overlay. The wasm engine plus the first grow take a beat, and
// a blank canvas reads as "stuck", so keep a spinner + the live status message up
// until the first tree renders, then fade it out for good.
const loaderEl = $('loader');
const loaderText = $('loaderText');
let loaderActive = true;
const status = (msg: string) => {
	$('status').textContent = msg;
	if (loaderActive) loaderText.textContent = msg;
};
function hideLoader() {
	if (!loaderActive) return;
	loaderActive = false;
	loaderEl.classList.add('hidden');
}
function loaderFailed(msg: string) {
	loaderActive = false;
	loaderEl.classList.add('error');
	loaderText.textContent = msg;
	$('status').textContent = msg;
}

const params = new URLSearchParams(location.search);
const returnUrl = params.get('return') || '/';
// Launched from the native app (the mobile web handoff): the save must tag the
// handoff so the consuming web page hands the tree back to the app instead of
// planting it on the browser's own board.
const appOrigin = params.get('app') === '1';

let spec: TreeSpec = readInitialSpec();
let engine: TreeEngineClient | null = null;
let renderer: TreeRenderer | null = null;
const paramCache = new Map<string, FloraParams>();

// A planted tree always starts as a sapling; `previewAge` is a studio-only scrubber
// for viewing the tree at any age up to the growth limit. It never leaves the studio.
let previewAge = Math.round(spec.growthCapYears);

function readInitialSpec(): TreeSpec {
	const raw = params.get('spec');
	if (raw) {
		try {
			const parsed = { ...defaultSpec(), ...JSON.parse(atob(raw)) } as TreeSpec;
			// start age is fixed at the minimum; cap stays within the saveable range
			return {
				...parsed,
				startYears: 1,
				growthCapYears: Math.min(parsed.growthCapYears, MAX_GROWTH_LIMIT_YEARS)
			};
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
	// Preview age scrubs the studio view from sapling up to the growth limit. It's
	// view-only (never saved): set the age, release, and the preview regrows to it.
	knobs.previewAge = new Knob({
		label: 'Preview age',
		min: 1,
		max: Math.round(spec.growthCapYears),
		step: 1,
		value: previewAge,
		format: (v) => `${Math.round(v)} yr`,
		onInput: (v) => {
			previewAge = Math.round(v);
		},
		onCommit: () => regenerate()
	});
	knobs.cap = new Knob({
		label: 'Growth limit',
		min: 4,
		max: MAX_GROWTH_LIMIT_YEARS,
		step: 1,
		value: Math.min(spec.growthCapYears, MAX_GROWTH_LIMIT_YEARS),
		format: (v) => `${v} yr`,
		// The cap is just the upper bound on age (used when baking the full lifecycle
		// on save). It doesn't change the tree at a given age, so it only regrows the
		// preview when it drags the preview age down with it.
		onInput: (v) => {
			spec = { ...spec, growthCapYears: v };
			if (knobs.previewAge?.setMax(v)) {
				previewAge = Math.round(knobs.previewAge.value);
				regenerate();
			}
		}
	});
	// Growth per watering is fractional (≤ 0.5 yr) so the tree grows slowly as it's
	// watered. It only affects tap-to-water in the widget, not this preview, so
	// there's no regrow on change.
	knobs.perTap = new Knob({
		label: 'Per watering',
		min: 0.05,
		max: 0.5,
		step: 0.05,
		value: spec.growthPerTapYears,
		format: (v) => `${v.toFixed(2)} yr`,
		onInput: (v) => {
			spec = { ...spec, growthPerTapYears: v };
		}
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
		knobs.previewAge.el,
		knobs.cap.el,
		knobs.perTap.el,
		knobs.foliageDensity.el,
		knobs.foliageSize.el
	);

	$('regen').addEventListener('click', regenerate);
	$('save').addEventListener('click', save);
	$('export').addEventListener('click', exportToDevice);
	$('exportGlb').addEventListener('click', exportGlb);
	$('import').addEventListener('click', () => $<HTMLInputElement>('importFile').click());
	$<HTMLInputElement>('importFile').addEventListener('change', onImportFile);
}

/** Adopt a spec (e.g. from an imported .tree), normalize it like a fresh load,
 *  sync every control to it, and regrow. */
function adoptSpec(next: TreeSpec) {
	spec = {
		...defaultSpec(),
		...next,
		startYears: 1,
		growthCapYears: Math.min(next.growthCapYears, MAX_GROWTH_LIMIT_YEARS)
	};
	previewAge = Math.round(spec.growthCapYears);
	currentPreset = presetOr(spec.presetId);
	$<HTMLSelectElement>('species').value = spec.presetId;
	$<HTMLInputElement>('seed').value = String(spec.seed);
	knobs.lightAngle?.setValue(spec.lightAngleDeg);
	knobs.cap?.setValue(spec.growthCapYears);
	knobs.previewAge?.setMax(Math.round(spec.growthCapYears));
	knobs.previewAge?.setValue(previewAge);
	knobs.perTap?.setValue(spec.growthPerTapYears);
	knobs.foliageDensity?.setValue(spec.foliageDensity);
	knobs.foliageSize?.setValue(spec.foliageSize);
	regenerate();
}

const slugify = (s: string) =>
	s
		.replace(/[^a-z0-9]+/gi, '-')
		.replace(/^-+|-+$/g, '')
		.toLowerCase() || 'tree';

function downloadBlob(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.rel = 'noopener';
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Bake the full lifecycle and download it as a standard .glb (every growth stage as
// a named node, laid out as a growth strip) — a real 3D asset for Blender / viewers,
// distinct from the internal .tree bundle.
async function exportGlb() {
	if (!engine) return;
	const btn = $<HTMLButtonElement>('exportGlb');
	btn.disabled = true;
	try {
		const p = await presetParams(spec.presetId);
		const baked = await engine.bake(p, spec, {
			budgetMsPerStage: 4000,
			budgetMsTotal: 20000,
			onProgress: (done, total) => status(`Baking stage ${done}/${total}…`)
		});
		status('Building GLB…');
		const glb = await exportTreeGlb(baked, currentPreset, { textureBaseUrl: TEXTURE_BASE });
		downloadBlob(
			new Blob([glb], { type: 'model/gltf-binary' }),
			`${slugify(currentPreset.name)}.glb`
		);
		status('Exported a .glb to your device.');
	} catch (err) {
		status(
			err instanceof Error && err.name === 'TreeTooHeavyError'
				? 'This tree is too heavy to export. Try a lower growth limit.'
				: `Could not export GLB: ${String(err)}`
		);
	} finally {
		btn.disabled = false;
	}
}

// Bake the full lifecycle and download it as a self-contained .tree file (spec +
// every growth stage). No 25 MB cap here: that's the library object limit, not a
// local file. Re-open it with "Open a file".
async function exportToDevice() {
	if (!engine) return;
	const btn = $<HTMLButtonElement>('export');
	btn.disabled = true;
	try {
		const p = await presetParams(spec.presetId);
		const baked = await engine.bake(p, spec, {
			budgetMsPerStage: 4000,
			budgetMsTotal: 20000,
			onProgress: (done, total) => status(`Baking stage ${done}/${total}…`)
		});
		downloadBlob(
			new Blob([encodeBakedTree(baked)], { type: 'application/octet-stream' }),
			`${slugify(currentPreset.name)}.tree`
		);
		status('Saved to your device.');
	} catch (err) {
		status(
			err instanceof Error && err.name === 'TreeTooHeavyError'
				? 'This tree is too heavy to bake. Try a lower growth limit.'
				: `Could not save to device: ${String(err)}`
		);
	} finally {
		btn.disabled = false;
	}
}

// Open a .tree file: decode it (validates the magic), adopt its spec, and regrow.
async function onImportFile(e: Event) {
	const input = e.currentTarget as HTMLInputElement;
	const file = input.files?.[0];
	input.value = ''; // let the same file be re-opened later
	if (!file) return;
	status(`Opening ${file.name}…`);
	try {
		const baked = decodeBakedTree(await file.arrayBuffer());
		adoptSpec(baked.spec);
		status(`Opened ${file.name}.`);
	} catch {
		status('That is not a Pendi tree file.');
	}
}

let currentPreset: PresetMeta = presetOr(spec.presetId);

let foliageTimer = 0;
function rerenderFoliage() {
	if (!lastStage || !renderer) return;
	clearTimeout(foliageTimer);
	foliageTimer = window.setTimeout(() => renderer!.setTree(lastStage!, currentPreset, spec), 120);
}

let lastStage: BakedStage | null = null;
let regenTimer = 0;

function regenerate() {
	clearTimeout(regenTimer);
	regenTimer = window.setTimeout(doRegenerate, 180);
}

// The grow progress bar (a thin top-edge bar over the stage).
const progress = $('progress');
const progressBar = $('progressBar');
function showProgress() {
	progressBar.style.width = '0%';
	progress.classList.add('active');
}
function setProgress(done: number, total: number) {
	progressBar.style.width = `${Math.round((done / Math.max(1, total)) * 100)}%`;
}
function hideProgress() {
	progressBar.style.width = '100%';
	progress.classList.remove('active');
}

// The engine runs in a worker, so the main thread never blocks. We still grow one
// at a time: if the spec changes mid-grow (e.g. a new random seed) we discard the
// in-flight result and re-grow with the latest spec.
let growing = false;
let pending = false;

function doRegenerate() {
	pending = true;
	if (growing) return;
	void runGrowLoop();
}

async function runGrowLoop() {
	if (!engine || !renderer) return;
	growing = true;
	try {
		while (pending) {
			pending = false;
			await growOnce();
		}
	} finally {
		growing = false;
		hideProgress();
	}
}

async function growOnce() {
	if (!engine || !renderer) return;
	const mySpec = spec; // snapshot — `spec` may change mid-grow
	currentPreset = presetOr(mySpec.presetId);
	// Preview the tree at the chosen preview age (never beyond the growth limit).
	const target = Math.max(1, Math.min(Math.round(mySpec.growthCapYears), Math.round(previewAge)));
	status(`Growing to ${target} yr…`);
	showProgress();
	try {
		const p = await presetParams(mySpec.presetId);
		const stage = await engine.grow(p, mySpec, target, {
			stepYears: Math.max(1, Math.ceil(target / 40)),
			budgetMsPerStep: 4000,
			budgetMsTotal: 12000,
			onProgress: (done, total) => {
				if (pending) return;
				setProgress(done, total);
				status(`Growing to ${total} yr… (${done}/${total})`);
			}
		});
		if (pending) return; // superseded — runGrowLoop will grow the latest spec
		lastStage = stage;
		renderer.setTree(stage, currentPreset, mySpec);
		hideLoader(); // first tree is on screen — fade the loading overlay away
		status(
			`${currentPreset.name} · age ${stage.years} yr · ${stage.branches.vertexCount.toLocaleString()} verts`
		);
	} catch (err) {
		status(
			err instanceof Error && err.name === 'TreeTooHeavyError'
				? 'That tree grows too heavy to preview. Try a lower growth limit or another seed.'
				: `Could not grow tree: ${String(err)}`
		);
		// If the very first grow failed, stop the loader spinner but keep the message.
		if (loaderActive) loaderEl.classList.add('error');
	}
}

async function save() {
	if (!engine) return;
	const saveBtn = $<HTMLButtonElement>('save');
	saveBtn.disabled = true;
	try {
		const p = await presetParams(spec.presetId);
		let baked: BakedTree;
		try {
			baked = await engine.bake(p, spec, {
				budgetMsPerStage: 4000,
				budgetMsTotal: 20000,
				onProgress: (done, total) => status(`Baking stage ${done}/${total}…`)
			});
		} catch {
			status('This tree is too heavy to save smoothly. Try a lower growth limit.');
			saveBtn.disabled = false;
			return;
		}
		// Bake bundles grow fast with the cap (a dense, mature tree balloons). The
		// library rejects anything over its per-object cap, so check here and give an
		// actionable message instead of letting the upload fail with an opaque 400.
		const blob = encodeBakedTree(baked);
		if (blob.byteLength > LIBRARY_TREE_MAX_BYTES) {
			const mb = Math.ceil(blob.byteLength / (1024 * 1024));
			const limitMb = Math.floor(LIBRARY_TREE_MAX_BYTES / (1024 * 1024));
			status(
				`This tree is too detailed to save (${mb} MB, limit ${limitMb} MB). Lower the growth limit or pick a lighter species.`
			);
			saveBtn.disabled = false;
			return;
		}
		status('Rendering thumbnail…');
		const thumb = await renderThumbnail(baked, currentPreset);
		const handoff = {
			name: currentPreset.name,
			spec,
			blob,
			thumbnail: thumb,
			createdAt: new Date().toISOString(),
			...(appOrigin ? { origin: 'app' as const } : {})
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
	// Native (Tauri) runs the engine over FFI, which needs neither a Worker nor
	// SharedArrayBuffer; only the web wasm engine requires cross-origin isolation.
	const native = isTauri();
	if (!native && !self.crossOriginIsolated) {
		loaderFailed('This page needs cross-origin isolation to run the tree engine.');
		return;
	}
	// Spawn the engine first so it warms up while we set up the THREE preview —
	// opening the studio means a grow is coming. Grow once it reports ready.
	status('Warming up the engine…');
	const onReady = (error?: string) => {
		if (error) loaderFailed(`Engine failed to load: ${error}`);
		else doRegenerate();
	};
	engine = native ? new TreeEngineNative({ onReady }) : new TreeEngine({ onReady });

	const canvas = $<HTMLCanvasElement>('preview');
	renderer = new TreeRenderer(canvas, {
		textureBaseUrl: TEXTURE_BASE,
		background: 0xeef3ee,
		autoRotate: true,
		preserveDrawingBuffer: true
	});
	window.addEventListener('resize', () => renderer?.resize());
}

boot();
