import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  // Mirror @pendi/data: never delete dist under the running dev servers (the
  // packages-watcher rebuilds in place; a missing-file window wedges consumers).
  clean: false,
  sourcemap: true,
  // Keep the CJS → .js/.d.ts, ESM → .mjs/.d.mts naming so the `exports` map holds.
  outExtensions: ({ format }) => ({
    js: format === "cjs" ? ".js" : ".mjs",
    dts: format === "cjs" ? ".d.ts" : ".d.mts",
  }),
  // tsdown auto-externalizes everything in dependencies + peerDependencies
  // (@nestjs/*, @pendi/data, @pendi/types, dodopayments, ioredis), so the
  // consuming apps supply them — no explicit `external` needed.
});
