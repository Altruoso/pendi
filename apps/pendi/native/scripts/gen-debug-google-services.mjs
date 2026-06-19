#!/usr/bin/env node
// Derive a debug-variant google-services.json so `tauri android dev` can use the
// supplied (release) google-services.json while keeping the debug applicationId
// suffix.
//
// The debug build uses applicationIdSuffix ".debug" (tauri.conf.json →
// bundle.android.debugApplicationIdSuffix) so a dev build can sit beside a Play
// release on the same device. Its applicationId is therefore `io.pendi.app.debug`,
// but the supplied google-services.json (Firebase Android app `io.pendi.app`) only
// declares the base package — so the google-services Gradle plugin fails the debug
// build with: "No matching client found for package name 'io.pendi.app.debug'".
//
// The plugin reads `src/<buildType>/google-services.json` in preference to the root
// `app/google-services.json` for that build type. So we write a debug copy here whose
// client(s) carry the ".debug" package, cloned from the supplied file. No second
// Firebase app required — the clone reuses the release app's Firebase App ID, which
// is fine for *receiving* FCM in dev (push targets the device token via the project's
// service account). Register a real `io.pendi.app.debug` app in Firebase if you want
// a distinct App ID.
//
// Idempotent; a no-op when google-services.json is absent (Android push just stays
// off in dev, same as a build without Firebase configured). Run via
// `pnpm --filter @pendi/native android:dev` (which runs this, then `tauri android dev`).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, '../src-tauri/gen/android/app');
const SRC = resolve(appDir, 'google-services.json');
const DEST = resolve(appDir, 'src/debug/google-services.json');
// Must match tauri.conf.json → bundle.android.debugApplicationIdSuffix.
const SUFFIX = '.debug';

if (!existsSync(SRC)) {
	console.log(
		`[gen-debug-google-services] ${SRC} not found — skipping (Android push stays off in dev).`
	);
	process.exit(0);
}

const doc = JSON.parse(readFileSync(SRC, 'utf8'));
const clients = Array.isArray(doc.client) ? doc.client : [];
const pkgOf = (c) => c?.client_info?.android_client_info?.package_name;
const present = new Set(clients.map(pkgOf).filter(Boolean));

let added = 0;
for (const client of [...clients]) {
	const base = pkgOf(client);
	if (!base || base.endsWith(SUFFIX)) continue;
	const debugPkg = base + SUFFIX;
	if (present.has(debugPkg)) continue;
	const clone = JSON.parse(JSON.stringify(client));
	clone.client_info.android_client_info.package_name = debugPkg;
	clients.push(clone);
	present.add(debugPkg);
	added += 1;
}

if (added === 0 && existsSync(DEST)) {
	console.log('[gen-debug-google-services] debug client(s) already present — nothing to do.');
	process.exit(0);
}

doc.client = clients;
mkdirSync(dirname(DEST), { recursive: true });
writeFileSync(DEST, `${JSON.stringify(doc, null, 2)}\n`);
console.log(
	`[gen-debug-google-services] wrote ${DEST} (added ${added} debug client(s); packages: ${[...present].join(', ')}).`
);
