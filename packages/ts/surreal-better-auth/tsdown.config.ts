import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  // Use the tsc resolver for declarations: this package re-exports a Better Auth
  // adapter whose type pulls in Better Auth's entire generic graph. oxc (the
  // default) INLINES that graph as un-nameable internals (a ~28k-line .d.ts),
  // which makes the API's inferred `createAuth` return type un-nameable (TS4058)
  // and overflow (TS7056). tsc keeps those peer types as external references
  // (like tsup did), yielding a tiny, consumable .d.ts.
  dts: { resolver: "tsc" },
  // Never delete dist under the running dev servers: vite serves these files
  // live and wedges on the missing-file window (see scripts/replace-dist.mjs).
  // Each build overwrites outputs in place instead.
  clean: false,
  sourcemap: true,
  // Keep tsup's output names (CJS → .js/.d.ts, ESM → .mjs/.d.mts) so the
  // package `exports` stay unchanged across the tsup→tsdown swap.
  outExtensions: ({ format }) => ({
    js: format === "cjs" ? ".js" : ".mjs",
    dts: format === "cjs" ? ".d.ts" : ".d.mts",
  }),
});
