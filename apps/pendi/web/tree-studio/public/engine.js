import FlorasynthModule from './florasynth.js';

let Module;
let fs = {};

async function loadFlorasynth() {
	if (Module) return fs;
	Module = await FlorasynthModule();

	// -----------------------------
	// Low-level C bindings
	// -----------------------------
	const _fs = {
		// Tree management
		florasynth_tree_create: Module.cwrap('florasynth_tree_create', 'number', ['string']),
		florasynth_tree_set_properties: Module.cwrap('florasynth_tree_set_properties', 'void', [
			'number',
			'string'
		]),
		florasynth_tree_set_seed: Module.cwrap('florasynth_tree_set_seed', 'void', [
			'number',
			'number'
		]),
		florasynth_tree_set_starting_position: Module.cwrap(
			'florasynth_tree_set_starting_position',
			'void',
			['number', 'number', 'number', 'number']
		),
		florasynth_tree_set_starting_direction: Module.cwrap(
			'florasynth_tree_set_starting_direction',
			'void',
			['number', 'number', 'number', 'number', 'number']
		),
		florasynth_tree_init: Module.cwrap('florasynth_tree_init', 'void', ['number']),
		florasynth_tree_clear: Module.cwrap('florasynth_tree_clear', 'void', ['number']),
		// Tree mesh
		florasynth_tree_configure_mesh: Module.cwrap('florasynth_tree_configure_mesh', 'void', [
			'number'
		]),
		florasynth_tree_get_mesh: Module.cwrap('florasynth_tree_get_mesh', 'number', [
			'number',
			'string'
		]),
		florasynth_free_mesh_data: Module.cwrap('florasynth_free_mesh_data', 'void', ['number']),
		// Tree accessors
		florasynth_tree_get_age: Module.cwrap('florasynth_tree_get_age', 'number', ['number']),
		florasynth_tree_get_seed: Module.cwrap('florasynth_tree_get_seed', 'number', ['number']),
		florasynth_tree_get_simulation_id: Module.cwrap('florasynth_tree_get_simulation_id', 'number', [
			'number'
		]),
		get_tree_ptr_from_sim_id: Module.cwrap('get_tree_ptr_from_sim_id', 'number', [
			'number',
			'number'
		]),
		// Tree memory
		florasynth_free_tree_ptr: Module.cwrap('florasynth_free_tree_ptr', 'void', ['number']),
		// Simulation management
		florasynth_simulation_create: Module.cwrap('florasynth_simulation_create', 'number', []),
		florasynth_simulation_add_tree: Module.cwrap('florasynth_simulation_add_tree', 'void', [
			'number',
			'number'
		]),
		florasynth_simulation_remove_tree: Module.cwrap('florasynth_simulation_remove_tree', 'void', [
			'number',
			'number'
		]),
		florasynth_simulation_grow: Module.cwrap('florasynth_simulation_grow', 'void', [
			'number',
			'number',
			'number'
		]),
		florasynth_simulation_grow_single: Module.cwrap('florasynth_simulation_grow_single', 'void', [
			'number',
			'number',
			'number',
			'number'
		]),
		// Snapshots
		florasynth_create_snapshot: Module.cwrap('florasynth_create_snapshot', 'number', [
			'number',
			'number'
		]),
		florasynth_load_snapshot: Module.cwrap('florasynth_load_snapshot', 'void', [
			'number',
			'number',
			'number'
		]),
		florasynth_free_snapshot: Module.cwrap('florasynth_free_snapshot', 'void', ['number'])
	};

	// -----------------------------
	// Lifecycle functions
	// -----------------------------
	fs.create = (properties) => {
		if (typeof properties === 'object') properties = JSON.stringify(properties);
		return _fs.florasynth_tree_create(properties);
	};

	fs.init = (tree) => _fs.florasynth_tree_init(tree);
	fs.clear = (tree) => _fs.florasynth_tree_clear(tree);
	fs.set_properties = (tree, properties) => _fs.florasynth_tree_set_properties(tree, properties);
	fs.set_seed = (tree, seed) => _fs.florasynth_tree_set_seed(tree, seed);
	fs.set_starting_position = (tree, x = 0.0, y = 0.0, z = 0.0) =>
		_fs.florasynth_tree_set_starting_position(tree, x, y, z);
	fs.set_starting_direction = (tree, x = 0.0, y = 0.0, z = 0.0, w = 0.0) =>
		_fs.florasynth_tree_set_starting_direction(tree, x, y, z, w);
	fs.free_tree = (tree) => _fs.florasynth_free_tree_ptr(tree);

	// -----------------------------
	// Accessor functions
	// -----------------------------
	fs.get_age = (tree) => _fs.florasynth_tree_get_age(tree);
	fs.get_seed = (tree) => _fs.florasynth_tree_get_seed(tree);
	fs.get_simulation_id = (tree) => _fs.florasynth_tree_get_simulation_id(tree);
	fs.get_tree_from_sim_id = (sim, id) => _fs.get_tree_ptr_from_sim_id(sim, id);

	// -----------------------------
	// Mesh functions
	// -----------------------------
	fs.configure_mesh = async (tree) => {
		return new Promise((resolve) => {
			setTimeout(() => {
				_fs.florasynth_tree_configure_mesh(tree);
				resolve();
			}, 0);
		});
	};

	fs.get_mesh = (tree, mesh_type = 'branches') => {
		const meshPtr = _fs.florasynth_tree_get_mesh(tree, mesh_type);
		if (!meshPtr) return null;

		// MeshData layout (wasm32, 4-byte pointers):
		// offset  0: vertexData* (interleaved x,y,z,nx,ny,nz,u,v — 8 floats per vertex)
		// offset  4: indices*
		// offset  8: vertexCount (uint32)
		// offset 12: indexCount  (uint32)
		const vertexDataPtr = Module.getValue(meshPtr, '*');
		const indicesPtr = Module.getValue(meshPtr + 4, '*');
		const vertexCount = Module.getValue(meshPtr + 8, 'i32');
		const indexCount = Module.getValue(meshPtr + 12, 'i32');

		if (!vertexDataPtr || vertexCount === 0) return null;

		// 8 floats per vertex: x,y,z,nx,ny,nz,u,v
		const vertexData = new Float32Array(Module.HEAPF32.buffer, vertexDataPtr, vertexCount * 8);
		const indices = new Uint32Array(Module.HEAP32.buffer, indicesPtr, indexCount);

		return { vertexData, indices, vertexCount, indexCount };
	};

	fs.free_mesh = (meshPtr) => _fs.florasynth_free_mesh_data(meshPtr);

	// -----------------------------
	// Simulation functions
	// -----------------------------
	fs.simulation_create = () => _fs.florasynth_simulation_create();
	fs.simulation_add_tree = (sim, tree) => _fs.florasynth_simulation_add_tree(sim, tree);
	fs.simulation_remove_tree = (sim, tree) => _fs.florasynth_simulation_remove_tree(sim, tree);

	fs.simulation_grow = async (sim, years, callback = null) => {
		return new Promise((resolve) => {
			// callback signature is void(int year) -> "vi"
			const cbPtr = callback ? Module.addFunction(callback, 'vi') : 0;
			setTimeout(() => {
				_fs.florasynth_simulation_grow(sim, years, cbPtr);
				if (cbPtr) Module.removeFunction(cbPtr);
				resolve();
			}, 0);
		});
	};

	fs.simulation_grow_single = async (sim, tree, years, callback = null) => {
		return new Promise((resolve) => {
			const cbPtr = callback ? Module.addFunction(callback, 'vi') : 0;
			setTimeout(() => {
				_fs.florasynth_simulation_grow_single(sim, tree, years, cbPtr);
				if (cbPtr) Module.removeFunction(cbPtr);
				resolve();
			}, 0);
		});
	};

	// -----------------------------
	// Snapshot functions
	// -----------------------------
	fs.create_snapshot = (sim) => {
		// Allocate a size_t (4 bytes in wasm32) on the heap for out_size
		const sizePtr = Module._malloc(4);
		const dataPtr = _fs.florasynth_create_snapshot(sim, sizePtr);
		const size = Module.getValue(sizePtr, 'i32');
		Module._free(sizePtr);

		if (!dataPtr || size === 0) return null;

		// Copy out before freeing
		const snapshot = new Uint8Array(Module.HEAPU8.buffer, dataPtr, size).slice();
		_fs.florasynth_free_snapshot(dataPtr);
		return snapshot;
	};

	fs.load_snapshot = (sim, snapshot) => {
		// snapshot is a Uint8Array
		const dataPtr = Module._malloc(snapshot.byteLength);
		Module.HEAPU8.set(snapshot, dataPtr);
		_fs.florasynth_load_snapshot(sim, dataPtr, snapshot.byteLength);
		Module._free(dataPtr);
	};

	fs._fs = _fs;
	return fs;
}

const loaded = await loadFlorasynth();

export const {
	create,
	set_properties,
	set_seed,
	set_starting_position,
	set_starting_direction,
	get_seed,
	get_age,
	get_simulation_id,
	get_tree_from_sim_id,
	init,
	clear,
	configure_mesh,
	get_mesh,
	free_mesh,
	free_tree,
	simulation_create,
	simulation_add_tree,
	simulation_remove_tree,
	simulation_grow,
	simulation_grow_single,
	create_snapshot,
	load_snapshot
} = loaded;

export default loaded;
