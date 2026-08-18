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
  // Declared `dependencies` are left external by default, which is what this
  // package needs: resvg ships a native binding per platform and the font files
  // are read out of node_modules at runtime, so bundling either would turn a
  // working install into a missing-file error on somebody else's machine.
  // Keep tsup's output names (CJS → .js/.d.ts, ESM → .mjs/.d.mts) so the
  // package `exports` stay unchanged across the tsup→tsdown swap.
  outExtensions: ({ format }) => ({
    js: format === "cjs" ? ".js" : ".mjs",
    dts: format === "cjs" ? ".d.ts" : ".d.mts",
  }),
});
