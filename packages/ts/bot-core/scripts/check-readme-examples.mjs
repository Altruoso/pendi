// Compile the README's TypeScript examples.
//
// The README is an integration guide whose whole value is that somebody can
// paste from it. Review found five compile errors across two blocks — a type
// imported from the wrong package, a variable referenced where it was never
// bound, a nullable channelId, a parameter too narrow for what it is passed,
// and a `MessageFlags` used without an import. None of those is catchable by
// reading, and all are instant for a compiler. So the examples are compiled.
//
// ── Why this is not in `pnpm check` ────────────────────────────────────────
//
// It needs discord.js, which is deliberately NOT a dependency of this package:
// bot-core is platform-agnostic, and taking a dependency on one vendor's client
// library in order to typecheck documentation would make that claim false in
// package.json, where it is most load-bearing. So the harness installs it into
// a scratch directory instead, and the check is run on demand:
//
//     pnpm check:readme        (see the message below for the one-time install)
//
// **It is deliberately manual, and here is the whole reasoning**, so nobody has
// to re-derive it: wiring it into CI means adding a step that reaches the npm
// registry for a package this repo does not otherwise use, in a workflow file
// that belongs to the app track rather than to this package. Neither half is
// mine to decide unilaterally, and a half-wired check that silently fails to
// install is worse than an honest manual one.
//
// So it is a **pre-publish gate a human runs**, and the README's examples are
// only as fresh as the last person who ran it. Two things keep that from
// rotting: `prepack` cannot ship a stale `dist`, and this script asserts its own
// coverage (block count, alias fences, and that the one block documented as
// failing fails for the documented REASON). A CI step, when the workflow owner
// wants one, is:
//
//     - run: mkdir -p packages/ts/bot-core/.readme-harness
//     - run: cd packages/ts/bot-core/.readme-harness && npm init -y &&
//            npm install discord.js@14.19.3 typescript@5.9.2
//     - run: pnpm --filter @pendi/bot-core check:readme
//
// BOTH versions are pinned, and typescript is the one that bites: the tsconfig
// written below uses `baseUrl`, which TypeScript 7 removed, so an unpinned
// install fails before it reads a single example — with an error about our
// harness rather than about the README.
//
// ── How blocks are compiled ────────────────────────────────────────────────
//
// **Each block compiles as its OWN module**, which is how a reader meets them:
// one snippet, pasted into one file. Stitching them together instead would
// invent duplicate-identifier errors between two blocks a reader would never
// have open at once — the first draft did exactly that and reported thirty
// failures that were all its own fault.
//
// What a LATER block borrows from an EARLIER one (`respond`, `render`, `CAPS`,
// the runtime) is resolved by a real cross-block import, not by an ambient
// declaration. That distinction is the whole point: an ambient `declare const
// respond: …` would keep compiling after somebody broke the real `respond`,
// which is precisely the regression this check exists to catch. Only things a
// reader genuinely supplies themselves (the interaction, their own helpers) are
// ambient.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, "..");
const harness =
  process.env.README_HARNESS ?? resolve(pkgRoot, ".readme-harness");

/**
 * How many ```ts blocks the README is expected to have.
 *
 * Asserted, not merely printed. Without this a fence retagged to ```js — or a
 * block quietly deleted — silently shrinks what is checked, and the script goes
 * on reporting success over less and less of the document.
 */
const EXPECTED_BLOCKS = 8;

const readme = readFileSync(join(pkgRoot, "README.md"), "utf8");

// Fences that are TypeScript under another name. They would be skipped by the
// ```ts matcher below, so refuse them outright rather than let a block leave
// the check by being spelled differently.
const aliasFences = [...readme.matchAll(/```(typescript|tsx|ts\s+\w+)\n/g)];
if (aliasFences.length > 0) {
  console.error(
    `README has ${aliasFences.length} TypeScript fence(s) tagged ` +
      `${[...new Set(aliasFences.map((m) => m[1]))].join(", ")} rather than \`ts\`. ` +
      `Only \`\`\`ts blocks are compiled — retag them.`,
  );
  process.exit(1);
}

const blocks = [...readme.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]);
if (blocks.length !== EXPECTED_BLOCKS) {
  console.error(
    `Expected ${EXPECTED_BLOCKS} \`\`\`ts blocks, found ${blocks.length}. ` +
      `If the README genuinely gained or lost one, update EXPECTED_BLOCKS — ` +
      `the point is that nobody removes a block from the check by accident.`,
  );
  process.exit(1);
}

mkdirSync(harness, { recursive: true });

// ── Ambients: only what a READER supplies ──────────────────────────────────
//
// `i` is a UNION, never an intersection: the three interaction types have
// conflicting `type` fields, so intersecting them collapses to `never` and
// every property access fails. A union is also what a real `interactionCreate`
// handler receives, and it is what makes `i.isButton()` narrow.
writeFileSync(
  join(harness, "globals.d.ts"),
  `import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  ModalSubmitInteraction,
} from "discord.js";
import type { DeviceGrantStore, Reply } from "@pendi/bot-core";
import type { PendiClient } from "@pendi/client";

declare global {
  // Things the reader owns. Nothing here is defined by any block, so declaring
  // it masks nothing.
  const app: { command: (name: string, fn: (arg: any) => unknown) => void };
  const i:
    | ChatInputCommandInteraction
    | ButtonInteraction
    | ModalSubmitInteraction;
  const message: { id: string; edit: (body: unknown) => Promise<unknown> };
  const pendiUserId: string;
  const timezone: string | undefined;
  const reply: Reply;
  const displayNameFor: (id: string) => string;
  const myRedisBackedGrantStore: DeviceGrantStore;
  const clientFor: (pendiUserId: string) => PendiClient;

  // Library functions a prose FRAGMENT calls without repeating an import a
  // fuller block already showed. Typed from the real module, so a fragment
  // that calls one wrongly still fails.
  const createBotRuntime: typeof import("@pendi/bot-core").createBotRuntime;
  const createDeviceAuthTokenBroker: typeof import("@pendi/bot-core").createDeviceAuthTokenBroker;
  const createHttpTokenBroker: typeof import("@pendi/bot-core").createHttpTokenBroker;
  const degrade: typeof import("@pendi/bot-core").degrade;
  const encodeAction: typeof import("@pendi/bot-core").encodeAction;
}
export {};
`,
  "utf8",
);

// ── Cross-block wiring ─────────────────────────────────────────────────────
//
// Symbols one block defines and a later one uses. Resolved by a real import so
// the later block typechecks against the ACTUAL definition.
const SHARED = ["runtime", "CAPS", "render", "respond", "argsFrom"];

const defines = (body, name) =>
  new RegExp(
    `^(?:export\\s+)?(?:async\\s+)?(?:function|const|let|var)\\s+${name}\\b`,
    "m",
  ).test(body);
const uses = (body, name) => new RegExp(`\\b${name}\\b`).test(body);

const EXPECT_FAIL = "@readme-expect-error";
const owner = new Map();
blocks.forEach((body, n) => {
  for (const name of SHARED) {
    if (!owner.has(name) && defines(body, name)) owner.set(name, n);
  }
});

const names = blocks.map((_, n) => `block-${String(n + 1).padStart(2, "0")}`);
const files = [];
const expectFail = [];

blocks.forEach((body, n) => {
  const imports = new Map();
  for (const name of SHARED) {
    const from = owner.get(name);
    if (from === undefined || from === n) continue;
    if (defines(body, name) || !uses(body, name)) continue;
    const list = imports.get(from) ?? [];
    list.push(name);
    imports.set(from, list);
  }

  const head = [...imports.entries()]
    .map(
      ([from, list]) =>
        `import { ${list.join(", ")} } from "./${names[from]}";`,
    )
    .join("\n");

  // A block that OWNS a shared symbol exports it, so the import above resolves.
  const owned = SHARED.filter((name) => owner.get(name) === n);
  const tail =
    owned.length > 0 ? `export { ${owned.join(", ")} };` : "export {};";

  const file = `${names[n]}.ts`;
  writeFileSync(
    join(harness, file),
    `${head ? `${head}\n` : ""}${body}\n${tail}\n`,
    "utf8",
  );

  // A block the README marks as deliberately not-yet-valid (the Slack sketch,
  // which needs an enum value that does not exist). Compiled separately and
  // asserted to fail FOR THE STATED REASON — "it errored somehow" would let the
  // marker survive on an unrelated mistake, and outlive the thing it documents.
  const marker = new RegExp(`${EXPECT_FAIL}\\s+(TS\\d+)\\s+(\\S+)`).exec(body);
  if (body.includes(EXPECT_FAIL)) {
    if (!marker) {
      console.error(
        `${file} is marked ${EXPECT_FAIL} without an expected error. ` +
          `Write: ${EXPECT_FAIL} TS1234 <substring the error must contain>`,
      );
      process.exit(1);
    }
    expectFail.push({ file, code: marker[1], needle: marker[2] });
  } else {
    files.push(file);
  }
});

const tsconfig = {
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "Bundler",
    lib: ["ES2022", "DOM"],
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    baseUrl: ".",
    paths: {
      "@pendi/bot-core": [resolve(pkgRoot, "src/index.ts")],
      "@pendi/client": [resolve(pkgRoot, "../client/src/index.ts")],
      "@pendi/types": [resolve(pkgRoot, "../types/src/index.ts")],
    },
  },
  include: ["globals.d.ts", ...files],
};
writeFileSync(
  join(harness, "tsconfig.json"),
  JSON.stringify(tsconfig, null, 2),
  "utf8",
);

if (!existsSync(join(harness, "node_modules", "discord.js"))) {
  console.error(
    `discord.js is not installed in ${harness}.\n` +
      `Run:  mkdir -p ${harness} && cd ${harness} && npm init -y && ` +
      `npm install discord.js@14.19.3 typescript@5.9.2\n` +
      `Both pins matter: the tsconfig this script writes uses \`baseUrl\`, ` +
      `which TypeScript 7 removed.`,
  );
  process.exit(2);
}

const tsc = join(harness, "node_modules", ".bin", "tsc");

try {
  execFileSync(tsc, ["-p", join(harness, "tsconfig.json")], {
    stdio: "inherit",
  });
  console.log(`README examples compile — ${files.length} blocks, each alone.`);
} catch {
  console.error("README examples do NOT compile — see errors above.");
  process.exit(1);
}

for (const { file, code, needle } of expectFail) {
  writeFileSync(
    join(harness, "expect-fail.json"),
    JSON.stringify(
      {
        compilerOptions: tsconfig.compilerOptions,
        include: ["globals.d.ts", file],
      },
      null,
      2,
    ),
    "utf8",
  );

  let output = "";
  let failed = false;
  try {
    execFileSync(tsc, ["-p", join(harness, "expect-fail.json")], {
      stdio: "pipe",
      encoding: "utf8",
    });
  } catch (err) {
    failed = true;
    output = `${err.stdout ?? ""}${err.stderr ?? ""}`;
  }

  if (!failed) {
    console.error(
      `${file} is marked ${EXPECT_FAIL} but compiles now — remove the marker ` +
        `and the note above it in the README.`,
    );
    process.exit(1);
  }
  if (!output.includes(code) || !output.includes(needle)) {
    console.error(
      `${file} fails, but not for the documented reason.\n` +
        `  expected: ${code} mentioning "${needle}"\n` +
        `  got:\n${output.trim()}\n` +
        `Either the block broke for an unrelated reason, or the documented ` +
        `cause changed and the note needs rewriting.`,
    );
    process.exit(1);
  }
  console.log(`${file} fails with ${code} on "${needle}", as the README says.`);
}
