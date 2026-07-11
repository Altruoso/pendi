//! Native FloraSynth engine for the Tree Studio — desktop only.
//!
//! Desktop webviews' SharedArrayBuffer + nested-worker support is too weak for
//! the studio's pthreads wasm engine, so on desktop we drive the vendored
//! FloraSynth dynamic library directly. Mobile (iOS/Android) ships no
//! arch-specific dylib and grows trees in the hosted web studio (wasm) instead,
//! so this module is `#[cfg(desktop)]` and `tree_bake` is not registered there.
//! It loads once via `libloading`
//! on a dedicated thread (the FFI tree is single-threaded, like the wasm worker)
//! and reuses ONE tree + simulation, resetting it before every grow — the same
//! session model the wasm path needs to dodge a second-grow deadlock. The native
//! output is byte-identical to the wasm (verified: a Dogwood at 24 yr is 47,214
//! verts on both), so the baked widget renders the same regardless of platform.
//!
//! `tree_bake` takes the merged FloraSynth params (JSON), a seed, and the list of
//! stage years to capture, and returns the geometry as a compact little-endian
//! blob the studio decodes:
//!   [stageCount u32]  then per stage:
//!   [age i32][vertexCount u32][indexCount u32][vertex f32 ...][index u32 ...]
//! A single-element `stages` is the live preview; the full list is a save bake.

use libloading::Library;
use std::ffi::{c_char, c_int, c_void, CString};
use std::path::PathBuf;
use std::ptr;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::OnceLock;
use std::thread;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};

#[repr(C)]
struct MeshData {
    vertex_data: *mut f32,
    indices: *mut u32,
    vertex_count: u32,
    index_count: u32,
}

extern "C" fn noop_cb(_year: c_int) {}

/// Raw C ABI function pointers. Valid for as long as the owning [`Library`] stays
/// loaded — the engine thread keeps it alive for its whole lifetime.
struct Ffi {
    create: unsafe extern "C" fn(*const c_char) -> *mut c_void,
    set_properties: unsafe extern "C" fn(*mut c_void, *const c_char),
    set_seed: unsafe extern "C" fn(*mut c_void, c_int),
    init: unsafe extern "C" fn(*mut c_void),
    clear: unsafe extern "C" fn(*mut c_void),
    configure_mesh: unsafe extern "C" fn(*mut c_void),
    get_mesh: unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut MeshData,
    get_age: unsafe extern "C" fn(*mut c_void) -> c_int,
    free_mesh: unsafe extern "C" fn(*mut MeshData),
    sim_create: unsafe extern "C" fn() -> *mut c_void,
    sim_add: unsafe extern "C" fn(*mut c_void, *mut c_void),
    grow_single: unsafe extern "C" fn(*mut c_void, *mut c_void, c_int, extern "C" fn(c_int)),
}

macro_rules! sym {
    ($lib:expr, $name:literal) => {
        *$lib.get($name).map_err(|e| e.to_string())?
    };
}

impl Ffi {
    unsafe fn load(lib: &Library) -> Result<Ffi, String> {
        Ok(Ffi {
            create: sym!(lib, b"florasynth_tree_create"),
            set_properties: sym!(lib, b"florasynth_tree_set_properties"),
            set_seed: sym!(lib, b"florasynth_tree_set_seed"),
            init: sym!(lib, b"florasynth_tree_init"),
            clear: sym!(lib, b"florasynth_tree_clear"),
            configure_mesh: sym!(lib, b"florasynth_tree_configure_mesh"),
            get_mesh: sym!(lib, b"florasynth_tree_get_mesh"),
            get_age: sym!(lib, b"florasynth_tree_get_age"),
            free_mesh: sym!(lib, b"florasynth_free_mesh_data"),
            sim_create: sym!(lib, b"florasynth_simulation_create"),
            sim_add: sym!(lib, b"florasynth_simulation_add_tree"),
            grow_single: sym!(lib, b"florasynth_simulation_grow_single"),
        })
    }
}

/// The persistent tree + simulation, confined to the engine thread.
struct Session {
    ffi: Ffi,
    branches: CString,
    tree: *mut c_void,
    sim: *mut c_void,
    started: bool,
}

impl Session {
    /// Reset to age 0 with the given params/seed, grow through each stage year
    /// incrementally (deterministic, so equals growing straight there), and emit
    /// the geometry blob described in the module docs.
    unsafe fn run(&mut self, params: &str, seed: i32, stages: &[i32]) -> Result<Vec<u8>, String> {
        let params_c = CString::new(params).map_err(|e| e.to_string())?;
        if !self.started {
            self.tree = (self.ffi.create)(params_c.as_ptr());
            self.sim = (self.ffi.sim_create)();
            (self.ffi.sim_add)(self.sim, self.tree);
            self.started = true;
        } else {
            (self.ffi.set_properties)(self.tree, params_c.as_ptr());
        }
        (self.ffi.clear)(self.tree);
        (self.ffi.set_seed)(self.tree, seed);
        (self.ffi.init)(self.tree);

        let mut out: Vec<u8> = Vec::new();
        out.extend_from_slice(&(stages.len() as u32).to_le_bytes());
        let mut grown = 0i32;
        for &year in stages {
            let delta = year - grown;
            if delta > 0 {
                (self.ffi.grow_single)(self.sim, self.tree, delta, noop_cb);
                grown = year;
            }
            (self.ffi.configure_mesh)(self.tree);
            let mesh = (self.ffi.get_mesh)(self.tree, self.branches.as_ptr());
            let age = (self.ffi.get_age)(self.tree);
            let (vc, ic) = if mesh.is_null() {
                (0u32, 0u32)
            } else {
                ((*mesh).vertex_count, (*mesh).index_count)
            };
            out.extend_from_slice(&age.to_le_bytes());
            out.extend_from_slice(&vc.to_le_bytes());
            out.extend_from_slice(&ic.to_le_bytes());
            if !mesh.is_null() {
                // 8 interleaved floats per vertex (pos, normal, uv); raw bytes are
                // little-endian on every target, matching the JS typed arrays.
                let verts = std::slice::from_raw_parts(
                    (*mesh).vertex_data as *const u8,
                    (vc as usize) * 8 * 4,
                );
                out.extend_from_slice(verts);
                let idx =
                    std::slice::from_raw_parts((*mesh).indices as *const u8, (ic as usize) * 4);
                out.extend_from_slice(idx);
                (self.ffi.free_mesh)(mesh);
            }
        }
        Ok(out)
    }
}

struct Job {
    params: String,
    seed: i32,
    stages: Vec<i32>,
    reply: Sender<Result<Vec<u8>, String>>,
}

static TX: OnceLock<Sender<Job>> = OnceLock::new();

fn engine_tx(dylib: PathBuf) -> &'static Sender<Job> {
    TX.get_or_init(move || {
        let (tx, rx) = mpsc::channel::<Job>();
        thread::spawn(move || engine_loop(dylib, rx));
        tx
    })
}

fn engine_loop(dylib: PathBuf, rx: Receiver<Job>) {
    let fail = |rx: Receiver<Job>, msg: String| {
        for job in rx {
            let _ = job.reply.send(Err(msg.clone()));
        }
    };
    let lib = match unsafe { Library::new(&dylib) } {
        Ok(l) => l,
        Err(e) => return fail(rx, format!("FloraSynth library failed to load: {e}")),
    };
    let ffi = match unsafe { Ffi::load(&lib) } {
        Ok(f) => f,
        Err(e) => return fail(rx, format!("FloraSynth symbols missing: {e}")),
    };
    let mut session = Session {
        ffi,
        branches: CString::new("branches").unwrap(),
        tree: ptr::null_mut(),
        sim: ptr::null_mut(),
        started: false,
    };
    for job in rx {
        let res = unsafe { session.run(&job.params, job.seed, &job.stages) };
        let _ = job.reply.send(res);
    }
    drop(lib);
}

fn resolve_dylib(app: &AppHandle) -> Result<PathBuf, String> {
    let name = if cfg!(target_os = "windows") {
        "florasynth.dll"
    } else if cfg!(target_os = "macos") {
        "florasynth.dylib"
    } else {
        "florasynth.so" // linux
    };
    app.path()
        .resolve(name, BaseDirectory::Resource)
        .map_err(|e| e.to_string())
}

/// Grow (and capture) one or more stages of a tree. The studio passes `[year]`
/// for a live preview and the full keyframe list for a save bake. Returns the
/// geometry as the little-endian blob the studio's native engine client decodes.
#[tauri::command]
pub fn tree_bake(
    app: AppHandle,
    params: String,
    seed: i32,
    stages: Vec<i32>,
) -> Result<tauri::ipc::Response, String> {
    let dylib = resolve_dylib(&app)?;
    let (reply_tx, reply_rx) = mpsc::channel();
    engine_tx(dylib)
        .send(Job {
            params,
            seed,
            stages,
            reply: reply_tx,
        })
        .map_err(|e| e.to_string())?;
    let bytes = reply_rx.recv().map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}
