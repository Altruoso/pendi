import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  // Mirror @pendi/billing: never delete dist under the running dev servers (the
  // packages-watcher rebuilds in place; a missing-file window wedges consumers).
  clean: false,
  sourcemap: true,
  outExtensions: ({ format }) => ({
    js: format === "cjs" ? ".js" : ".mjs",
    dts: format === "cjs" ? ".d.ts" : ".d.mts",
  }),
  // tsdown auto-externalizes dependencies + peerDependencies (@nestjs/*,
  // @pendi/types), so the consuming apps supply them — no explicit `external`.
});
