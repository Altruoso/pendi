// Swap a freshly built staging directory into dist/ WITHOUT a missing-file
// window. The dev servers (vite in pendi-web / the native shell) serve these
// dist files live; the old "delete dist, then copy staging" replace left a
// gap where imports 404'd ("Failed to load url … Does the file exist?") and
// vite's module graph wedged until a container restart — symptoms like the
// board switcher updating one copy of a store while the shell read another.
// Copy-over-then-prune keeps every file resolvable at all times; orphans
// (files deleted from src) are pruned recursively afterwards so dev can't
// keep resolving modules a prod build would drop.
//
// Usage (from a package dir): node ../../../scripts/replace-dist.mjs [staging] [dist]
import { cpSync, readdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";

const staging = process.argv[2] ?? ".dist-staging";
const dist = process.argv[3] ?? "dist";

if (!existsSync(staging)) {
  console.error(`[replace-dist] staging dir "${staging}" not found`);
  process.exit(1);
}

cpSync(staging, dist, { recursive: true });

function prune(rel) {
  for (const e of readdirSync(join(dist, rel), { withFileTypes: true })) {
    const r = join(rel, e.name);
    if (!existsSync(join(staging, r)))
      rmSync(join(dist, r), { recursive: true, force: true });
    else if (e.isDirectory()) prune(r);
  }
}
prune("");

rmSync(staging, { recursive: true, force: true });
