#!/usr/bin/env node
/**
 * WIDGET DENSITY AUDIT — the instrument the widget-density wave is reviewed with.
 *
 *   node scripts/widget-audit.mjs --widget todos
 *   node scripts/widget-audit.mjs --widget weather --widths 320,744 --out /tmp/weather
 *   node scripts/widget-audit.mjs                       # every widget, every width
 *
 * It boots the widget gallery itself, drives it in a real browser at every board
 * width the app can produce, and reports BOTH ways a tile can be wrong:
 *
 *   CLIPPED     something overflows a box that hides it — content is lost (rule 1)
 *   SCROLLS     something overflows a box that scrolls — only ever right for a
 *               genuinely unbounded list that already shows its top rows (rule 1)
 *   UNDERFILLED the content reaches less than ~55% of its cell — the mirror
 *               failure, and just as binding (rule 3)
 *
 * WHY IT READS THE GALLERY'S OWN ANSWERS. The measurement lives in
 * `packages/ts/widgets/src/lib/dev/probe.ts`, which the gallery imports and
 * publishes on `window.__pendiWidgetGallery`. This script calls that; it does
 * not implement a probe of its own. Eleven tracks and twenty-two reviewers are
 * going to trust whichever surface is in front of them, and a script that
 * disagreed with the page it screenshots would make both worthless.
 *
 * It writes one PNG per (widget × width × size), named so `Read`ing them in
 * lexical order walks a widget's sizes at one width and then the next width.
 * Exit status is non-zero while any violation remains.
 *
 * No new dependency: Playwright is resolved out of `apps/pendi/web`, which
 * already has it (1.58.1) for its e2e suite.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The checkout to audit: the nearest workspace root at or above `cwd`, falling
 * back to the one this script lives in.
 *
 * Deriving it from the script's own path alone is a trap with worktrees. Running
 * the MAIN repo's copy from inside a worktree then audits the MAIN repo, prints a
 * perfectly plausible table of the pre-fix baseline, and tells a reviewer that a
 * clean track is broken. Three tracks hit exactly that. cwd is what the caller
 * meant; the script's location is only the fallback for a bare `node
 * scripts/widget-audit.mjs` run from somewhere else entirely.
 */
function findRepo() {
  for (let dir = process.cwd(); ; ) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return resolve(dirname(fileURLToPath(import.meta.url)), "..");
}

const REPO = findRepo();
const WIDGETS = join(REPO, "packages/ts/widgets");
const WEB = join(REPO, "apps/pendi/web");

/** Every board the gallery can render, smallest first. These are the gallery's
 *  own device ids — keep them in step with `DEVICES` in `src/routes/+page.svelte`. */
const ALL_WIDTHS = ["320", "360", "390", "430", "744", "tablet", "desktop"];

/** Loopback by ADDRESS, not by name — see the note where the server is spawned. */
const HOST = "127.0.0.1";

/** Dead band worth mentioning. Rule 3 names "a dead 40%", so that is the bar —
 *  reported, never a violation (see printReport). */
const DEAD_BAND_NOTE = 0.4;

/** The gallery's reference `WidgetShell` block. Not a registered widget, but it
 *  IS the worked example eleven tracks copy — so it is audited by the same
 *  instrument, on the same bar, rather than being taken on trust. */
const SHELL_ID = "__shell";

// ── args ─────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = {
    widget: null,
    widths: ALL_WIDTHS,
    out: join(REPO, ".widget-audit"),
    theme: "dawn",
    font: "default",
    editing: false,
    empty: false,
    unconfigured: false,
    keep: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) die(`${a} needs a value`);
      return v;
    };
    if (a === "--widget") out.widget = val();
    else if (a === "--out") out.out = resolve(val());
    else if (a === "--widths")
      out.widths = val()
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    else if (a === "--theme") out.theme = val();
    else if (a === "--font") out.font = val();
    else if (a === "--editing") out.editing = true;
    else if (a === "--empty") out.empty = true;
    else if (a === "--unconfigured") out.unconfigured = true;
    else if (a === "--keep") out.keep = true;
    else if (a === "--help" || a === "-h") usage(0);
    else die(`unknown argument: ${a}`);
  }
  const bad = out.widths.filter((w) => !ALL_WIDTHS.includes(w));
  if (bad.length)
    die(
      `unknown width(s): ${bad.join(", ")}\n  known: ${ALL_WIDTHS.join(", ")}`,
    );
  if (!out.widths.length) die("--widths matched nothing");
  return out;
}

function usage(code = 1) {
  process.stdout.write(
    `widget-audit — clipping, scrolling and underfill, at every board width\n\n` +
      `  node scripts/widget-audit.mjs [--widget <id>] [--out <dir>] [--widths ${ALL_WIDTHS.join(",")}]\n\n` +
      `  --widget <id>    audit one widget (default: all of them)\n` +
      `  --out <dir>      where the PNGs go (default: .widget-audit/)\n` +
      `  --widths <list>  board widths, comma-separated (default: all)\n` +
      `  --theme <t>      dawn | dusk | light | dark        (default: dawn)\n` +
      `  --font <f>       default | atkinson | opendyslexic | grotesk | apple\n` +
      `  --editing        board in edit mode (the drag pill takes 26px of height)\n` +
      `  --empty          the empty-day board — the sparsest state, post-onboarding\n` +
      `  --unconfigured   Showcase and Tree in their pick-something state\n` +
      `  --keep           keep PNGs from a previous run instead of clearing --out\n\n` +
      `Exit status is non-zero while any violation remains.\n`,
  );
  process.exit(code);
}

function die(msg) {
  process.stderr.write(`widget-audit: ${msg}\n`);
  process.exit(2);
}

/**
 * The gallery's stylesheet does `@import '@pendi/ui/styles'`, which resolves to
 * `packages/ts/ui/dist/app.css` — a BUILT artifact, and `dist/` is gitignored.
 * In a fresh worktree it does not exist, vite 500s on `gallery.css`, and the
 * only thing the browser reports is `Failed to fetch dynamically imported
 * module: .../nodes/0.js` — which names neither the missing file nor the cause.
 * Check it up front and say the actual sentence instead.
 */
function preflightWorkspaceBuild() {
  const css = join(REPO, "packages/ts/ui/dist/app.css");
  if (existsSync(css)) return;
  die(
    `@pendi/ui is not built, so the gallery has no stylesheet.\n` +
      `  missing: ${css}\n` +
      `  run:     pnpm turbo run build --filter=@pendi/widgets^...\n\n` +
      `  (dist/ is gitignored, so every fresh worktree needs this once before\n` +
      `   auditing. Without it vite 500s on gallery.css and the browser only\n` +
      `   reports a failed dynamic import of nodes/0.js.)`,
  );
}

// ── the dev server ───────────────────────────────────────────────────────────

/** An OS-assigned free port. Several agents run this concurrently, so a fixed
 *  port would have them fighting over one server and auditing each other's
 *  widgets. Tiny race between close() and vite's bind, which `--strictPort`
 *  turns into a loud failure rather than a silent move to another port. */
const freePort = () =>
  new Promise((res, rej) => {
    const srv = createServer();
    srv.on("error", rej);
    srv.listen(0, HOST, () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });

async function startGallery() {
  const port = await freePort();
  const bin = join(WIDGETS, "node_modules/.bin/vite");
  // Bound explicitly to the loopback ADDRESS: vite's default `localhost` resolves
  // to ::1 first on this platform, and chromium then dials 127.0.0.1 and is
  // refused. Explicit also means the server is never reachable off the machine.
  const child = spawn(
    bin,
    ["dev", "--port", String(port), "--strictPort", "--host", HOST],
    {
      cwd: WIDGETS,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1", BROWSER: "none" },
    },
  );

  let log = "";
  const url = await new Promise((res, rej) => {
    const timer = setTimeout(
      () => rej(new Error(`the gallery did not come up in 120s.\n${log}`)),
      120_000,
    );
    const onData = (buf) => {
      // Vite colours its banner, and the escape codes land INSIDE the url it
      // prints (`http://localhost:\x1b[1m5173\x1b[22m/`). Strip them before
      // matching, and trust `--strictPort` for the number rather than the text.
      log += buf.toString().replace(/\[[0-9;]*m/g, "");
      if (/ready in|Local:\s*http/.test(log)) {
        clearTimeout(timer);
        res(`http://${HOST}:${port}`);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => {
      clearTimeout(timer);
      rej(new Error(`the gallery exited with ${code} before serving.\n${log}`));
    });
  });

  return {
    url,
    async stop() {
      if (child.exitCode !== null) return;
      await new Promise((res) => {
        child.once("exit", res);
        child.kill("SIGTERM");
        // vite occasionally ignores SIGTERM mid-optimize; never leave a server
        // (and a port) behind for the next agent.
        setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            /* already gone */
          }
          res();
        }, 4000).unref?.();
      });
    },
  };
}

// ── the browser ──────────────────────────────────────────────────────────────

function loadChromium() {
  let chromium;
  try {
    // Playwright belongs to apps/pendi/web (its e2e suite). Resolving it from
    // there rather than adding a dependency keeps this script free.
    chromium = createRequire(join(WEB, "package.json"))(
      "@playwright/test",
    ).chromium;
  } catch (e) {
    die(
      `Playwright is not installed in apps/pendi/web.\n` +
        `  run: pnpm install\n  (${e.message})`,
    );
  }
  return chromium;
}

async function launch(chromium) {
  try {
    return await chromium.launch();
  } catch (e) {
    if (
      /Executable doesn't exist|please run the following command/i.test(
        String(e.message),
      )
    ) {
      die(
        `the chromium browser binary is missing.\n` +
          `  run: pnpm --filter @pendi/web exec playwright install chromium\n` +
          `  (or: pnpm exec playwright install chromium)`,
      );
    }
    throw e;
  }
}

// ── the audit ────────────────────────────────────────────────────────────────

const pad3 = (n) => String(n).padStart(3, "0");
const slug = (s) => String(s).replace(/[^a-z0-9._-]+/gi, "-");

/** Wait for the gallery's own scan to land. Its bridge is the contract; polling
 *  the DOM would be a second, disagreeing definition of "settled".
 *
 *  A page that threw never publishes a scan, so the honest failure is "the page
 *  broke", not "timed out": `errors` is the page's own error log, and it goes in
 *  the message rather than being left in the scrollback above a stack trace. */
async function waitForScan(page, errors) {
  try {
    await page.waitForFunction(
      (name) => {
        const b = window[name];
        return !!b && b.ready();
      },
      "__pendiWidgetGallery",
      { timeout: 60_000 },
    );
  } catch (e) {
    if (errors.length) {
      throw new Error(
        `the gallery never finished a scan — it threw first:\n  ${errors.join("\n  ")}`,
      );
    }
    throw e;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  preflightWorkspaceBuild();
  const chromium = loadChromium();

  if (!args.keep) await rm(args.out, { recursive: true, force: true });
  await mkdir(args.out, { recursive: true });

  const server = await startGallery();
  let browser;
  const cleanup = async () => {
    await browser?.close().catch(() => {});
    await server.stop();
  };
  // Ctrl-C and a crash both have to take the server with them: a stranded vite
  // holds a port and a few hundred MB for the rest of the session.
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.once(sig, () => {
      void cleanup().then(() => process.exit(130));
    });
  }

  const rows = [];
  let seq = 0;
  try {
    browser = await launch(chromium);
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1200 },
      deviceScaleFactor: 2,
    });
    // Surface a broken fixture instead of silently auditing an error boundary.
    const pageErrors = [];
    page.on("pageerror", (e) => {
      const msg = String(e.message).split("\n")[0];
      if (!pageErrors.includes(msg)) pageErrors.push(msg);
      process.stderr.write(`  ! page error: ${msg}\n`);
    });

    // Which widgets? Ask the gallery rather than hard-coding a list that would
    // go stale the first time someone registers a twelfth widget.
    await page.goto(`${server.url}/?device=390`, {
      waitUntil: "domcontentloaded",
    });
    await waitForScan(page, pageErrors);
    const known = await page.$$eval(
      'select[data-select="widget"] option',
      (opts) => opts.map((o) => o.value).filter((v) => v && v !== "all"),
    );
    if (!known.length) die("could not read the widget list from the gallery");
    const auditable = [...new Set([...known, SHELL_ID])];
    const widgets = args.widget ? [args.widget] : auditable;
    if (args.widget && !auditable.includes(args.widget)) {
      die(`unknown widget "${args.widget}".\n  known: ${auditable.join(", ")}`);
    }

    for (const widget of widgets) {
      for (const width of args.widths) {
        const q = new URLSearchParams({
          widget,
          device: width,
          // The reference block is collapsed by default; a collapsed
          // `<details>` has no box and nothing to measure.
          shell: widget === SHELL_ID ? "1" : "0",
          theme: args.theme,
          font: args.font,
          editing: args.editing ? "1" : "0",
          empty: args.empty ? "1" : "0",
          configured: args.unconfigured ? "0" : "1",
        });
        await page.goto(`${server.url}/?${q}`, {
          waitUntil: "domcontentloaded",
        });
        await waitForScan(page, pageErrors);
        const report = await page.evaluate(
          (name) => window[name].report(),
          "__pendiWidgetGallery",
        );
        const cells = report.filter((c) => c.widget === widget);
        if (!cells.length) {
          process.stderr.write(`  ! ${widget} @ ${width}: no cells rendered\n`);
          continue;
        }
        for (const c of cells) {
          const file = `${pad3(++seq)}-${slug(widget)}-${slug(width)}-${slug(c.size)}.png`;
          // The FIGURE, not the bare cell: its caption carries the box, the
          // tier and the flags, so a PNG is self-describing in a review.
          const fig = page
            .locator(`figure:has([data-cell="${c.key}"])`)
            .first();
          await fig.screenshot({ path: join(args.out, file) });
          rows.push({ ...c, width, file });
        }
        const bad = cells.filter(
          (c) => c.clipped || c.scrolls || c.underfilled,
        ).length;
        process.stderr.write(
          `  ${widget} @ ${width}: ${cells.length} cells, ${bad} flagged\n`,
        );
      }
    }
  } finally {
    await cleanup();
  }

  return printReport(rows, args);
}

function printReport(rows, args) {
  const bad = rows.filter((r) => r.clipped || r.scrolls || r.underfilled);
  const out = process.stdout;

  out.write(
    `\nwidget-audit — ${rows.length} cells, ${bad.length} violations\n`,
  );
  out.write(`PNGs: ${args.out}\n`);
  out.write(
    `checkout:   ${REPO}\n` +
    `board state: theme=${args.theme} font=${args.font}` +
      `${args.editing ? " editing" : ""}${args.empty ? " empty-day" : ""}` +
      `${args.unconfigured ? " unconfigured" : ""}\n\n`,
  );

  // Reported alongside the violations, never as one: `deadBand` landed
  // mid-wave, and failing a track on a criterion it was never given would be
  // its own kind of unfair. It catches what `fill` structurally cannot — a void
  // between two edge-pinned groups, which a bounding box scores as 100%.
  const voids = rows
    .filter((r) => r.deadBand >= DEAD_BAND_NOTE && !bad.includes(r))
    .sort((a, b) => b.deadBand - a.deadBand);
  const writeVoids = () => {
    if (!voids.length) return;
    out.write(
      `\n${voids.length} cell(s) pass every violation check but hold a dead band ` +
        `over ${Math.round(DEAD_BAND_NOTE * 100)}% of the cell height —\n` +
        `rule 3's "dead 40%", in the middle rather than at the edge. Not counted above.\n\n`,
    );
    for (const r of voids.slice(0, 12))
      out.write(
        `  ${r.widget} ${r.size} @ ${r.width}  ${r.w}×${r.h}  ` +
          `band ${Math.round(r.deadBand * 100)}%  ${r.file}\n`,
      );
  };

  if (!bad.length) {
    out.write(
      "No violations. Nothing clips, nothing scrolls, nothing floats in its box.\n",
    );
    writeVoids();
    return 0;
  }

  const cols = [
    ["widget", (r) => r.widget],
    ["size", (r) => r.size],
    ["width", (r) => r.width],
    ["box", (r) => `${r.w}×${r.h}`],
    ["tier", (r) => r.tier],
    ["problem", (r) => problemOf(r)],
    ["fill", (r) => `${Math.round(r.fill * 100)}%`],
    ["band", (r) => `${Math.round(r.deadBand * 100)}%`],
    ["png", (r) => r.file],
  ];
  const widths = cols.map(([head, get]) =>
    Math.max(head.length, ...bad.map((r) => String(get(r)).length)),
  );
  const line = (cells) =>
    cells.map((c, i) => String(c).padEnd(widths[i])).join("  ") + "\n";
  out.write(line(cols.map(([h]) => h)));
  out.write(widths.map((w) => "─".repeat(w)).join("  ") + "\n");
  for (const r of bad) out.write(line(cols.map(([, get]) => get(r))));

  const n = (p) => bad.filter(p).length;
  out.write(
    `\n${n((r) => r.clipped)} clipped · ${n((r) => r.scrolls)} scrolls · ` +
      `${n((r) => r.underfilled && !r.clipped && !r.scrolls)} underfilled only\n`,
  );
  writeVoids();
  return 1;
}

const problemOf = (r) =>
  [
    r.clipped && "CLIPPED",
    r.scrolls && "scrolls",
    r.underfilled && "underfilled",
  ]
    .filter(Boolean)
    .join(" + ");

main().then(
  (code) => process.exit(code),
  (e) => {
    process.stderr.write(`widget-audit: ${e?.stack ?? e}\n`);
    process.exit(2);
  },
);
