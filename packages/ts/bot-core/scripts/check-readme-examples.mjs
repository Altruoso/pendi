// Compile the README's TypeScript examples.
//
// The README is an integration guide whose whole value is that somebody can
// paste from it. Two rounds of review found four compile errors in one block —
// an import from the wrong package, an unbound variable, a nullable field, a
// too-narrow parameter — none of which a human reader would catch and all of
// which `tsc` catches instantly. So the examples are compiled, not proofread.
//
// It runs OUT of band (not in `pnpm check`) because it needs discord.js, which
// is not a dependency of this package and should not become one to typecheck
// documentation:
//
//     cd .readme-harness && npm install discord.js@14.19.3 typescript
//     node scripts/check-readme-examples.mjs
//
// **Each block compiles as its OWN module**, which is how a reader meets them:
// one snippet, pasted into one file. Stitching them together instead would
// invent duplicate-identifier errors between two blocks that a reader would
// never have open at once — the first draft of this script did exactly that and
// reported thirty failures that were all its own fault.
//
// What a block legitimately borrows from earlier in the document (`runtime`,
// `CAPS`, `render`, the interaction) is declared ambiently in `globals.d.ts`, so
// the README stays free of scaffolding while every line that IS the guidance
// still typechecks. A block that defines one of those itself simply shadows the
// ambient declaration.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, "..");
const harness =
  process.env.README_HARNESS ?? resolve(pkgRoot, ".readme-harness");

const readme = readFileSync(join(pkgRoot, "README.md"), "utf8");
const blocks = [...readme.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]);
if (blocks.length === 0) {
  console.error("No ```ts blocks found — did the README change shape?");
  process.exit(1);
}

mkdirSync(harness, { recursive: true });

// Everything a block may borrow from earlier in the document. `i` is a UNION,
// never an intersection: the three interaction types have conflicting `type`
// fields, so intersecting them collapses to `never` and every property access
// fails. A union is also what a real `interactionCreate` handler receives, and
// it is what makes `i.isButton()` narrow the way the examples rely on.
writeFileSync(
  join(harness, "globals.d.ts"),
  `import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  ModalSubmitInteraction,
} from "discord.js";
import type {
  BotForm,
  BotRuntime,
  DeviceGrantStore,
  Reply,
  ReplyCapabilities,
} from "@pendi/bot-core";
import type { PendiClient } from "@pendi/client";
import type { BaseMessageOptions } from "discord.js";

declare global {
  // Library functions a prose FRAGMENT uses without repeating the import a
  // fuller block already showed. Typed from the real module, so a fragment that
  // calls one wrongly still fails.
  const createBotRuntime: typeof import("@pendi/bot-core").createBotRuntime;
  const createDeviceAuthTokenBroker: typeof import("@pendi/bot-core").createDeviceAuthTokenBroker;
  const createHttpTokenBroker: typeof import("@pendi/bot-core").createHttpTokenBroker;
  const degrade: typeof import("@pendi/bot-core").degrade;
  const encodeAction: typeof import("@pendi/bot-core").encodeAction;
  const app: { command: (name: string, fn: (arg: any) => unknown) => void };
  const i:
    | ChatInputCommandInteraction
    | ButtonInteraction
    | ModalSubmitInteraction;
  const runtime: BotRuntime;
  const CAPS: ReplyCapabilities;
  // The quickstart's renderer, typed as what discord.js will actually accept.
  // An unknown[] here would make every i.reply(render(r)) fail for a reason the
  // README does not have.
  const render: (r: Reply) => BaseMessageOptions;
  const respond: (
    x: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction,
  ) => {
    update: (r: Reply) => Promise<void>;
    finish: (r: Reply) => Promise<void>;
  };
  const argsFrom: (x: ChatInputCommandInteraction) => Record<string, unknown>;
  const message: { id: string; edit: (body: unknown) => Promise<unknown> };
  const pendiUserId: string;
  const timezone: string | undefined;
  const reply: Reply;
  const form: BotForm;
  const displayNameFor: (id: string) => string;
  const myRedisBackedGrantStore: DeviceGrantStore;
  const clientFor: (pendiUserId: string) => PendiClient;
}
export {};
`,
  "utf8",
);

// A block the README marks as deliberately not-yet-valid (the Slack sketch,
// which needs an enum value that does not exist). It is compiled SEPARATELY and
// asserted to FAIL: a marker that silently became true would be a stale warning
// telling readers something is impossible after somebody made it possible.
const EXPECT_FAIL = "@readme-expect-error";
const files = [];
const expectFail = [];
blocks.forEach((body, n) => {
  const file = `block-${String(n + 1).padStart(2, "0")}.ts`;
  writeFileSync(join(harness, file), `${body}\nexport {};\n`, "utf8");
  (body.includes(EXPECT_FAIL) ? expectFail : files).push(file);
});

writeFileSync(
  join(harness, "tsconfig.json"),
  JSON.stringify(
    {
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
    },
    null,
    2,
  ),
  "utf8",
);

if (!existsSync(join(harness, "node_modules", "discord.js"))) {
  console.error(
    `discord.js is not installed in ${harness}.\n` +
      `Run:  cd ${harness} && npm install discord.js@14.19.3 typescript`,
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

for (const file of expectFail) {
  writeFileSync(
    join(harness, "expect-fail.json"),
    JSON.stringify(
      {
        compilerOptions: JSON.parse(
          readFileSync(join(harness, "tsconfig.json"), "utf8"),
        ).compilerOptions,
        include: ["globals.d.ts", file],
      },
      null,
      2,
    ),
    "utf8",
  );
  let failed = false;
  try {
    execFileSync(tsc, ["-p", join(harness, "expect-fail.json")], {
      stdio: "pipe",
    });
  } catch {
    failed = true;
  }
  if (!failed) {
    console.error(
      `${file} is marked ${EXPECT_FAIL} but compiles now — remove the marker ` +
        `and the note above it in the README.`,
    );
    process.exit(1);
  }
  console.log(`${file} fails to compile, as the README says it will.`);
}
