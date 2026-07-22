// Polling watcher for the shared @pendi/* packages.
//
// Why polling and not `turbo watch` / chokidar fsevents: inside the dev
// containers the repo is a Docker bind mount, and host filesystem events
// (fsevents/inotify) don't reliably reach the container — `turbo watch` fails
// to initialize its watcher and crash-loops. Polling mtimes is slower but works
// on every filesystem. `turbo build` is cached, so a rebuild after a single
// edit only recompiles the package that changed (and its dependents, via the
// build graph), and unchanged runs are near-instant.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Written once the first build lands, and read by this service's compose
// healthcheck. It is what lets the API and web wait on THIS container instead
// of on a separate one-shot builder: the one-shot ran the identical install and
// build, so every `up` paid for both, and the second pair ran while the app
// servers were booting and competed with them for CPU and bind-mount IO.
const READY_FLAG = '/tmp/packages-ready';

const ROOT = process.cwd();
const PKG_DIR = join(ROOT, 'packages', 'ts');
// Clamp to a sane floor: a bad/empty WATCH_POLL_MS (NaN, 0, negative) would
// otherwise make setInterval fire continuously and peg a CPU in the container.
const POLL_MS = Math.max(250, Number(process.env.WATCH_POLL_MS) || 1500);

// Build outputs and tooling caches — never trigger a rebuild on these, or the
// watcher would chase its own tail (a build touches dist/.turbo/.svelte-kit).
const SKIP = new Set([
	'node_modules',
	'dist',
	'dist-js',
	'.svelte-kit',
	'.turbo',
	'build',
	'.dist-staging'
]);

function latestMtime(dir) {
	let max = 0;
	let entries;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return 0;
	}
	for (const e of entries) {
		if (SKIP.has(e.name)) continue;
		const p = join(dir, e.name);
		try {
			max = Math.max(max, e.isDirectory() ? latestMtime(p) : statSync(p).mtimeMs);
		} catch {
			/* file vanished mid-scan — ignore */
		}
	}
	return max;
}

/** Newest mtime across every package's source + manifest/config files. */
function scan() {
	let max = 0;
	let pkgs;
	try {
		pkgs = readdirSync(PKG_DIR, { withFileTypes: true });
	} catch {
		return 0;
	}
	for (const d of pkgs) {
		if (!d.isDirectory()) continue;
		max = Math.max(max, latestMtime(join(PKG_DIR, d.name)));
	}
	return max;
}

function build() {
	const r = spawnSync('pnpm', ['build:packages'], { stdio: 'inherit', cwd: ROOT });
	if (r.status !== 0) console.error('[watch-packages] build failed — will retry on next change');
}

console.log('[watch-packages] initial build of @pendi/* …');
build();
try {
	writeFileSync(READY_FLAG, String(Date.now()));
} catch {
	/* the healthcheck simply keeps waiting */
}
let last = scan();
console.log(`[watch-packages] watching packages/ts/* (polling every ${POLL_MS}ms)`);

setInterval(() => {
	const now = scan();
	if (now > last) {
		console.log('[watch-packages] change detected → rebuilding…');
		build();
		// Baseline to the PRE-build snapshot, not a fresh scan: an edit made while
		// the build was running has a newer mtime than `now`, so it still trips the
		// next tick and gets compiled (a fresh scan here would swallow it). The
		// build's own output (dist/.turbo) is excluded from scan(), so it can't
		// self-trigger.
		last = now;
	}
}, POLL_MS);
