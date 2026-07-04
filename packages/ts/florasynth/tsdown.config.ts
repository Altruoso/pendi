import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  // Never delete dist under the running dev servers: vite serves these files
  // live and wedges on the missing-file window (see scripts/replace-dist.mjs).
  // Each build overwrites outputs in place instead.
  clean: false,
  sourcemap: true,
  // three is a dependency, so tsdown keeps it external automatically — the
  // consuming bundler (app) or studio build dedupes/bundles it.
  outExtensions: ({ format }) => ({
    js: format === "cjs" ? ".js" : ".mjs",
    dts: format === "cjs" ? ".d.ts" : ".d.mts",
  }),
});
