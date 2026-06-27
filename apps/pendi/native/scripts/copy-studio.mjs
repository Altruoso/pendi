// Copy the shared Tree Studio bundle (built by @pendi/web's `build:studio`) into
// this shell's static dir so the native build serves it at /tree-studio/. The
// studio source lives in the web app; both shells ship the SAME bundle — it picks
// the wasm worker (web) or the native FFI engine (Tauri) at runtime. Run after
// @pendi/web build:studio; see this app's package.json `build:studio`.
import { rmSync, cpSync, existsSync } from 'node:fs';

const src = new URL('../../web/static/tree-studio/', import.meta.url);
const dest = new URL('../static/tree-studio/', import.meta.url);

if (!existsSync(src)) {
	console.error('tree-studio bundle missing — run `pnpm --filter @pendi/web build:studio` first');
	process.exit(1);
}
rmSync(dest, { recursive: true, force: true });
cpSync(src, dest, { recursive: true });
console.log('copied tree-studio bundle into native static/');
