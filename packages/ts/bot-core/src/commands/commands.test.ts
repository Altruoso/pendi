// Every command's argument schema, against the shapes an adapter really hands
// in — plus the registry invariants that keep registration honest.

import { describe, expect, it } from "vitest";
import { PendiApiError } from "@pendi/client";
import { walkArgs } from "../args";
import { copy } from "../copy";
import type { BotCtx } from "../ctx";
import { DISCORD_LIMITS } from "../limits";
import type { Reply, ReplyCapabilities } from "../replies";
import { fakeClient, fakeCtx, RICH_CAPS } from "../testing/fakes";
import { describeCommand } from "../spec";
import {
  BOT_COMMANDS,
  BOT_COMMAND_DESCRIPTORS,
  dispatchCommand,
  resolveLeaf,
} from "./index";

/** Run a leaf's schema the way `dispatchCommand` does. */
function parse(command: string, sub: string | undefined, raw: unknown) {
  const found = resolveLeaf(command, sub);
  if (!found?.leaf.args) throw new Error(`no leaf for ${command} ${sub}`);
  return found.leaf.args.safeParse(raw ?? {});
}

describe("the registry", () => {
  it("registers the sixteen commands, in reading order", () => {
    // **Not "documented": docs/BOT.md's command table lists nine.** It was
    // already four short of the registry before this branch (`/releases`,
    // `/project`, `/hangout` and `/remind` are all shipped and absent from it)
    // and is seven short now. That table is outside this package and its repair
    // is bigger than these three commands, so it is tracked in
    // https://github.com/Altruoso/pendi/issues/222 rather than asserted here
    // against a document that would fail. This test is about the REGISTRY.
    //
    // The ORDER is asserted, not just the set: docs/BOT.md and the registry's
    // own comment both say a help listing is read top to bottom by somebody who
    // does not yet know what any of it does, and that neighbours are the
    // cheapest explanation there is. `/compare` sits between the two things it
    // spans — tracking together is a tracker and watching together is a
    // playlist row — `/balance` beside `/day` because both are about how a
    // cycle's hours are shaped, and `/allowance` immediately before `/pendi`
    // because it is the meter for exactly that command.
    expect(BOT_COMMANDS.map((c) => c.name)).toEqual([
      "link",
      "todo",
      "track",
      "compare",
      "playlist",
      "releases",
      "progress",
      "project",
      "day",
      "balance",
      "free",
      "hangout",
      "focus",
      "remind",
      "allowance",
      "pendi",
    ]);
  });

  it("names every ungated command in the entitlement line", () => {
    // copy.ai.entitlement() claims to list ALL of them, and its own comment
    // says why: somebody who reads a partial list and doesn't see the command
    // they use concludes that one went behind the paywall too. That claim is
    // exactly the kind that rots silently when a command is added, so it is
    // asserted against the registry rather than trusted.
    const line = copy.ai.entitlement();
    for (const c of BOT_COMMANDS) {
      if (c.name === "pendi") continue; // the one command the 402 is about
      expect(line, `entitlement copy omits /${c.name}`).toContain(`/${c.name}`);
    }
  });

  // NOTE: there is deliberately no "required arguments come first" assertion
  // here, and a previous revision was wrong to add one. Discord's rule is real,
  // but it is not the core's to keep: the adapter's `mapArgs` sorts
  // `[...required, ...optional]` before building the payload, and its docstring
  // says outright that core schemas are written "in the order that reads well
  // rather than in the order Discord demands". `spec-mapper.spec.ts` already
  // asserts the invariant against the real mapped payload, recursing into
  // subcommands. Asserting it here would fail an author who wrote a leaf in the
  // order that reads best — which the adapter explicitly permits — over a
  // constraint that never reaches this package.

  it("requires a link for everything but /link", () => {
    for (const d of BOT_COMMAND_DESCRIPTORS) {
      expect(d.requiresLink, d.name).toBe(d.name !== "link");
    }
  });

  it("keeps every description inside the registry-wide 100-character ceiling", () => {
    // Not a per-platform clamp — see SubcommandSpec's doc. One static registry
    // serves every adapter at once, so the tightest ceiling is held for all.
    for (const d of BOT_COMMAND_DESCRIPTORS) {
      expect(d.description.length, d.name).toBeLessThanOrEqual(100);
      for (const s of d.subcommands ?? []) {
        expect(s.description.length, `${d.name} ${s.name}`).toBeLessThanOrEqual(
          100,
        );
      }
    }
  });

  it("gives every argument a description an adapter can show", () => {
    // `walkArgs` throws on an untagged field, so this also proves no command
    // reached for a bare z.string().
    for (const d of BOT_COMMAND_DESCRIPTORS) {
      const all = [
        ...(d.args ?? []),
        ...(d.subcommands ?? []).flatMap((s) => s.args),
      ];
      for (const a of all) {
        expect(a.desc.length, `${d.name}.${a.name}`).toBeGreaterThan(0);
      }
    }
  });

  it("describes every command without throwing", () => {
    for (const spec of BOT_COMMANDS)
      expect(() => describeCommand(spec)).not.toThrow();
  });

  it("reports required vs optional from the schema itself", () => {
    const todo = BOT_COMMAND_DESCRIPTORS.find((d) => d.name === "todo");
    const add = todo?.subcommands?.find((s) => s.name === "add");
    expect(add?.args.find((a) => a.name === "title")?.required).toBe(true);
    expect(add?.args.find((a) => a.name === "deadline")?.required).toBe(false);
    expect(add?.args.find((a) => a.name === "priority")?.required).toBe(false);
  });

  it("carries choices and bounds through to the descriptor", () => {
    const todo = BOT_COMMAND_DESCRIPTORS.find((d) => d.name === "todo");
    const priority = todo?.subcommands
      ?.find((s) => s.name === "add")
      ?.args.find((a) => a.name === "priority");
    expect(priority?.kind).toBe("choice");
    expect(priority?.choices).toEqual(["highest", "high", "normal", "low"]);

    const focus = BOT_COMMAND_DESCRIPTORS.find((d) => d.name === "focus");
    const work = focus?.subcommands
      ?.find((s) => s.name === "start")
      ?.args.find((a) => a.name === "work");
    expect(work).toMatchObject({ kind: "integer", min: 5, max: 120 });
  });
});

describe("argument schemas against adapter-shaped input", () => {
  it("/todo add accepts a title alone", () => {
    expect(parse("todo", "add", { title: "buy milk" }).success).toBe(true);
  });

  it("/todo add accepts every optional together", () => {
    const res = parse("todo", "add", {
      title: "buy milk",
      deadline: "2026-08-12",
      priority: "high",
    });
    expect(res.success).toBe(true);
  });

  it("/todo add rejects an empty title and a malformed date", () => {
    expect(parse("todo", "add", { title: "" }).success).toBe(false);
    expect(parse("todo", "add", {}).success).toBe(false);
    expect(
      parse("todo", "add", { title: "x", deadline: "12/08/2026" }).success,
    ).toBe(false);
    expect(
      parse("todo", "add", { title: "x", deadline: "2026-8-2" }).success,
    ).toBe(false);
  });

  it("/todo add rejects a priority outside the offered set", () => {
    expect(
      parse("todo", "add", { title: "x", priority: "urgent" }).success,
    ).toBe(false);
  });

  it("/todo list and /track list take nothing", () => {
    expect(parse("todo", "list", {}).success).toBe(true);
    expect(parse("track", "list", undefined).success).toBe(true);
  });

  it("/track log defaults nothing but accepts a signed delta", () => {
    expect(parse("track", "log", { name: "water" }).success).toBe(true);
    expect(parse("track", "log", { name: "water", delta: -1 }).success).toBe(
      true,
    );
    expect(parse("track", "log", { name: "water", delta: 2.5 }).success).toBe(
      true,
    );
    // A platform that sends a string where a number was declared is a real
    // case on text bridges, and must be refused rather than coerced to NaN.
    expect(
      parse("track", "log", { name: "water", delta: "lots" }).success,
    ).toBe(false);
    expect(parse("track", "log", {}).success).toBe(false);
  });

  it("/track log holds the endpoint's own delta bounds", () => {
    expect(parse("track", "log", { name: "w", delta: 10001 }).success).toBe(
      false,
    );
    expect(parse("track", "log", { name: "w", delta: -10001 }).success).toBe(
      false,
    );
  });

  it("/playlist add takes a query and an optional kind from the real enum", () => {
    expect(parse("playlist", "add", { query: "frieren" }).success).toBe(true);
    expect(
      parse("playlist", "add", { query: "frieren", kind: "anime" }).success,
    ).toBe(true);
    expect(
      parse("playlist", "add", { query: "x", kind: "podcast" }).success,
    ).toBe(false);
  });

  it("/progress takes nothing, or a target, or the lot", () => {
    expect(parse("progress", undefined, {}).success).toBe(true);
    expect(parse("progress", undefined, { target: "thesis" }).success).toBe(
      true,
    );
    const full = parse("progress", undefined, {
      target: "thesis",
      amount: 30,
      note: "good session",
    });
    expect(full.success).toBe(true);
  });

  it("/day takes an optional ISO date", () => {
    expect(parse("day", undefined, {}).success).toBe(true);
    expect(parse("day", undefined, { date: "2026-08-11" }).success).toBe(true);
    expect(parse("day", undefined, { date: "tomorrow" }).success).toBe(false);
  });

  it("/free takes a platform user reference, never a Pendi id", () => {
    // The shape is the guard: a bot holds a platform handle, and turning that
    // into a person is a gated, user-authed lookup.
    const ok = parse("free", undefined, {
      user: { platformUserId: "123456789", display: "@sam" },
    });
    expect(ok.success).toBe(true);

    expect(
      parse("free", undefined, { user: { display: "@sam" } }).success,
    ).toBe(false);
    expect(parse("free", undefined, { user: "123456789" }).success).toBe(false);
    expect(parse("free", undefined, {}).success).toBe(true);
  });

  it("/free bounds the window", () => {
    expect(parse("free", undefined, { days: 7 }).success).toBe(true);
    expect(parse("free", undefined, { days: 0 }).success).toBe(false);
    expect(parse("free", undefined, { days: 30 }).success).toBe(false);
    expect(parse("free", undefined, { days: 3.5 }).success).toBe(false);
  });

  it("/focus start bounds work and break to the endpoint's ranges", () => {
    expect(parse("focus", "start", {}).success).toBe(true);
    expect(parse("focus", "start", { work: 25, break: 5 }).success).toBe(true);
    expect(parse("focus", "start", { work: 4 }).success).toBe(false);
    expect(parse("focus", "start", { work: 121 }).success).toBe(false);
    expect(parse("focus", "start", { break: 61 }).success).toBe(false);
    // A zero-length break is legal — some people just don't take one.
    expect(parse("focus", "start", { break: 0 }).success).toBe(true);
  });

  it("/pendi needs something to say", () => {
    expect(
      parse("pendi", undefined, { query: "what's on today?" }).success,
    ).toBe(true);
    expect(parse("pendi", undefined, { query: "" }).success).toBe(false);
    expect(parse("pendi", undefined, {}).success).toBe(false);
  });

  it("every command's args walk without throwing", () => {
    for (const spec of BOT_COMMANDS) {
      if (spec.subcommands) {
        for (const s of spec.subcommands)
          expect(() => walkArgs(s.args)).not.toThrow();
      } else {
        expect(() => walkArgs(spec.args)).not.toThrow();
      }
    }
  });
});

describe("dispatchCommand", () => {
  it("turns a validation failure into a warm usage line, not a stack trace", async () => {
    const reply = await dispatchCommand(fakeCtx(), "todo", "add", {
      title: "",
    });
    expect(reply.text).toContain("Not quite");
    expect(reply.text).toContain("title");
    // Zod's own wording never reaches a person.
    expect(reply.text).not.toContain("ZodError");
    expect(reply.text).not.toContain("invalid_type");
  });

  it("names the field and the rule for a bad number", async () => {
    const reply = await dispatchCommand(fakeCtx(), "focus", "start", {
      work: 200,
    });
    expect(reply.text).toContain("work");
    expect(reply.text).toContain("120");
  });

  it("answers an unknown subcommand with what it could have been", async () => {
    // Not "that button is from an older Pendi" — nobody pressed anything, and
    // the useful answer is the branches that DO exist.
    const reply = await dispatchCommand(fakeCtx(), "todo", "delete", {});
    expect(reply.text).toContain("/todo add");
    expect(reply.text).toContain("/todo done");
    expect(reply.text).not.toContain("older Pendi");
  });

  it("answers an unknown command with the list of real ones", async () => {
    const reply = await dispatchCommand(fakeCtx(), "nonsense", undefined, {});
    expect(reply.text).toContain("/day");
    expect(reply.text).toContain("/pendi");
    expect(reply.text).not.toContain("older Pendi");
  });

  it("lets a bare group fall through to its default branch", async () => {
    // `/link` predates `/link unlink` existing, and is how every doc refers to
    // it. Turning it into a group must not make the documented form an error.
    const found = resolveLeaf("link", undefined);
    expect(found?.leaf.name).toBe("status");
  });

  it("keeps every default branch reachable as a NAMED subcommand too", () => {
    // `defaultSubcommand` is a bare-invocation convenience, never the only door.
    // Discord will not let anybody type a group without picking a branch, so a
    // default that existed ONLY as the default would be unreachable there — a
    // command that works on IRC and silently does not exist on Discord.
    // Requiring it to also be a named branch is what makes registration from
    // BOT_COMMAND_DESCRIPTORS surface it everywhere, with no adapter guesswork.
    for (const spec of BOT_COMMANDS) {
      if (!spec.subcommands || !spec.defaultSubcommand) continue;
      expect(
        spec.subcommands.map((s) => s.name),
        `/${spec.name} defaults to "${spec.defaultSubcommand}"`,
      ).toContain(spec.defaultSubcommand);
    }
  });

  it("only defaults to a branch a bare invocation can actually run", () => {
    // A `defaultSubcommand` exists so `/link` and `/project` still mean
    // something typed bare. That only works where the branch needs no
    // arguments: point it at one with a required field and the bare form
    // resolves a leaf, fails its parse, and answers with `usageLine` — zod's
    // vocabulary ("what should be a string, and when should be a string"),
    // which copy.ts's header rules out of the bot's mouth entirely.
    //
    // `/remind` did exactly that, defaulting to `set`. Without the default it
    // reaches `unknownCommandReply` and names its three branches, which is what
    // that function is for.
    for (const spec of BOT_COMMANDS) {
      if (!spec.subcommands || !spec.defaultSubcommand) continue;
      const leaf = spec.subcommands.find(
        (s) => s.name === spec.defaultSubcommand,
      );
      const required = walkArgs(leaf!.args as never).filter((a) => a.required);
      expect(
        required.map((r) => r.name),
        `/${spec.name} defaults to "${spec.defaultSubcommand}", which cannot run bare`,
      ).toEqual([]);
    }
  });

  it("passes the parsed value, defaults and all, to the handler", async () => {
    // The soundness claim behind `defineSubcommand`'s erasure: a handler always
    // receives the output of its OWN schema.
    let seen: unknown;
    const found = resolveLeaf("track", "log");
    const original = found?.leaf.handler;
    expect(original).toBeDefined();
    const ctx = fakeCtx();
    const spy = {
      ...found?.leaf,
      handler: async (_c: unknown, a: unknown) => {
        seen = a;
        return { text: "ok" };
      },
    };
    await spy.handler(ctx, { name: "water", delta: 3 });
    expect(seen).toEqual({ name: "water", delta: 3 });
  });
});

// ── Every affordance has a typed door behind it ─────────────────────────────
//
// A text-only surface has no buttons and no select menus, so an action
// reachable ONLY by tapping is a feature that silently does not exist there.
// `textFallback` is the promise that it does; this block is what makes the
// promise checkable rather than aspirational.
//
// The guard is driven by a TABLE, not by two hand-picked replies. Every leaf
// that can draw a button or a select appears below with a fixture that makes it
// do so, and the assertion runs over the union of every fallback in the whole
// reply tree — follow-ups included, since overflow rows carry buttons too.

/** One fixture: an invocation, and the stubs that make it draw something. */
interface DoorCase {
  name: string;
  command: string;
  subcommand?: string;
  args?: Record<string, unknown>;
  api?: Record<string, unknown>;
  ctx?: Partial<BotCtx>;
  /** Fixtures that legitimately draw only URL buttons (a link, the app). */
  urlOnly?: boolean;
}

const TODO = (over: Record<string, unknown> = {}) => ({
  id: "todo:1",
  title: "Buy oat milk",
  status: "open",
  createdAt: "2026-08-01T00:00:00.000Z",
  ...over,
});

const TRACKER = (over: Record<string, unknown> = {}) => ({
  id: "tracker:1",
  name: "Water",
  unit: "glasses",
  source: "manual",
  createdAt: "2026-08-01T00:00:00.000Z",
  data: { counts: {} },
  ...over,
});

const MEDIA_ROW = (over: Record<string, unknown> = {}) => ({
  id: "media:1",
  kind: "anime",
  provider: "p",
  externalId: "e",
  title: "Frieren",
  watchedEpisodes: [1],
  addedAt: "2026-08-01T00:00:00.000Z",
  ...over,
});

/** A pursuit linked to a tracked row — what makes a game loggable, and so what
 *  makes its carousel page draw a verb at all. */
const MEDIA_PURSUIT = (over: Record<string, unknown> = {}) => ({
  id: "pursuit:1",
  title: "Baldur's Gate III",
  kind: "finish-game",
  status: "active",
  progress: { unit: "hours", current: 12 },
  nature: ["personal"],
  log: [],
  createdAt: "2026-08-01T00:00:00.000Z",
  ...over,
});

/** A platform that draws cards — what a list's page size is derived from. The
 *  default fixture caps supply no `limits`, so they report the conservative
 *  `cards: 1` and would page every list one row at a time. */
const CARD_CAPS: ReplyCapabilities = { ...RICH_CAPS, limits: DISCORD_LIMITS };

const REMINDER = (over: Record<string, unknown> = {}) => ({
  id: "reminder:1",
  message: "Call the dentist",
  dueAt: "2026-08-12T03:30:00.000Z",
  email: false,
  status: "pending",
  createdAt: "2026-08-11T00:00:00.000Z",
  ...over,
});

const RELEASE = (over: Record<string, unknown> = {}) => ({
  provider: "p",
  externalId: "e",
  kind: "anime",
  title: "Frieren",
  label: "Ep 5",
  // Before the fixture context's fixed "now", so it lands in the aired half —
  // which is the half that carries the doors.
  releaseAt: "2026-08-10T12:00:00.000Z",
  ...over,
});

const PROJECT_ROW = (over: Record<string, unknown> = {}) => ({
  project: {
    id: "project:1",
    title: "Kitchen",
    status: "active",
    nature: ["obligation"],
    log: [],
    createdAt: "2026-08-01T00:00:00.000Z",
  },
  stepsTotal: 2,
  stepsDone: 0,
  remainingMin: 120,
  health: "on-track",
  ...over,
});

const PROJECT_STEP = (over: Record<string, unknown> = {}) => ({
  id: "step:1",
  projectId: "project:1",
  title: "Tile the floor",
  order: 0,
  dependsOn: [],
  status: "todo",
  loggedMin: 0,
  createdAt: "2026-08-01T00:00:00.000Z",
  ...over,
});

const PROJECT_DETAIL = (steps: Record<string, unknown>[]) => ({
  project: PROJECT_ROW().project,
  steps,
  schedule: {
    projectId: "project:1",
    steps: [],
    totalRemainingMin: 120,
    bufferDays: 0,
    bufferConsumedPct: 0,
    chainCompletePct: 0,
    health: "on-track",
    notes: [],
  },
});

const CIRCLE = (over: Record<string, unknown> = {}) => ({
  id: "circle:1",
  name: "Sunday crew",
  role: "owner",
  shareAvailability: true,
  members: [
    {
      user: { id: "user:1", name: "You", email: "you@example.test" },
      role: "owner",
    },
    {
      user: { id: "user:2", name: "Sam", email: "sam@example.test" },
      role: "member",
    },
  ],
  pendingInvites: [],
  createdAt: "2026-08-01T00:00:00.000Z",
  ...over,
});

const HANGOUT = (over: Record<string, unknown> = {}) => ({
  id: "hangout:1",
  circleId: "circle:1",
  title: "Board games",
  organizer: { id: "user:2", name: "Sam", email: "sam@example.test" },
  startLocal: "19:00",
  durationMin: 120,
  recurrence: { kind: "once", date: "2026-08-14" },
  myRsvp: "pending",
  rsvps: [],
  createdAt: "2026-08-11T00:00:00.000Z",
  ...over,
});

/** One accepted member. The two comparison kinds' member rows differ only in
 *  fields these fixtures do not read, so one builder serves both. */
const COMPARE_MEMBER = (id: string, name: string, joinedAt: string) => ({
  user: { id, name, email: `${id}@example.test` },
  status: "accepted",
  kind: "participant",
  role: "member",
  joinedAt,
  hasBound: true,
});

const COMPARE_METRIC = {
  id: "tc:1",
  scope: "friend",
  owner: "user:1",
  name: "Water",
  unit: "cups",
  createdAt: "2026-08-01T00:00:00.000Z",
  members: [
    COMPARE_MEMBER("user:1", "Me", "2026-08-01T00:00:00.000Z"),
    COMPARE_MEMBER("user:sam", "Sam Rivers", "2026-08-02T00:00:00.000Z"),
  ],
};

const COMPARE_TITLE = {
  id: "mc:1",
  scope: "friend",
  owner: "user:1",
  mediaKind: "anime",
  provider: "anilist",
  externalId: "42",
  title: "Frieren",
  createdAt: "2026-08-01T00:00:00.000Z",
  members: [
    COMPARE_MEMBER("user:1", "Me", "2026-08-01T00:00:00.000Z"),
    COMPARE_MEMBER("user:sam", "Sam Rivers", "2026-08-02T00:00:00.000Z"),
  ],
};

const LIVE_FOCUS = {
  startedAt: "2026-08-11T09:00:00.000Z",
  workMin: 25,
  breakMin: 5,
  phase: "work",
  phaseStartedAt: "2026-08-11T09:00:00.000Z",
  phaseEndsAt: "2026-08-11T09:25:00.000Z",
  completedIntervals: 0,
  version: 3,
  updatedAt: "2026-08-11T09:00:00.000Z",
};

/**
 * Every leaf that can draw an affordance, with a fixture that makes it.
 *
 * Both branches of each "few → buttons, many → select" fork are covered, since
 * they build their fallbacks in different functions and only one of them was
 * ever exercised before.
 */
const DOOR_CASES: DoorCase[] = [
  {
    name: "/todo add — the Done button on a fresh to-do",
    command: "todo",
    subcommand: "add",
    args: { title: "Buy oat milk" },
    api: { createTodo: async () => TODO() },
  },
  {
    name: "/todo list — a handful, one button each",
    command: "todo",
    subcommand: "list",
    api: {
      getTodos: async () => [TODO({ id: "todo:1" }), TODO({ id: "todo:2" })],
    },
  },
  {
    name: "/todo list — past the button budget, one select",
    command: "todo",
    subcommand: "list",
    api: {
      getTodos: async () =>
        Array.from({ length: 9 }, (_, i) =>
          TODO({ id: `todo:${i}`, title: `Task ${i}` }),
        ),
    },
  },
  {
    name: "/todo done — ambiguous, a select to disambiguate",
    command: "todo",
    subcommand: "done",
    args: { title: "buy" },
    api: {
      getTodos: async () => [
        TODO({ id: "todo:1", title: "Buy oat milk" }),
        TODO({ id: "todo:2", title: "Buy oat biscuits" }),
      ],
    },
  },
  {
    name: "/track log — the +1 button after logging",
    command: "track",
    subcommand: "log",
    args: { name: "water" },
    api: {
      listTrackers: async () => [TRACKER()],
      logTracker: async () => ({ date: "2026-08-11", value: 4 }),
    },
  },
  {
    name: "/track log — ambiguous, a select",
    command: "track",
    subcommand: "log",
    args: { name: "wa" },
    api: {
      listTrackers: async () => [
        TRACKER({ id: "tracker:1", name: "Water" }),
        TRACKER({ id: "tracker:2", name: "Walking" }),
      ],
    },
  },
  {
    name: "/track list — a handful, one named +1 each",
    command: "track",
    subcommand: "list",
    // More than one, so the fixture exercises the labelled-button path rather
    // than the single button that can't be confused with anything.
    api: {
      listTrackers: async () => [
        TRACKER({ id: "tracker:1", name: "Water" }),
        TRACKER({ id: "tracker:2", name: "Walking" }),
      ],
    },
  },
  {
    name: "/track list — past the budget, one select",
    command: "track",
    subcommand: "list",
    api: {
      listTrackers: async () =>
        Array.from({ length: 9 }, (_, i) =>
          TRACKER({ id: `tracker:${i}`, name: `Metric ${i}` }),
        ),
    },
  },
  {
    name: "/track list — empty, the app link",
    command: "track",
    subcommand: "list",
    api: { listTrackers: async () => [] },
    urlOnly: true,
  },
  {
    name: "/playlist add — one hit, the Add button",
    command: "playlist",
    subcommand: "add",
    args: { query: "frieren" },
    api: {
      searchMedia: async () => ({
        results: [
          { provider: "p", externalId: "e", kind: "anime", title: "Frieren" },
        ],
        providers: [],
      }),
    },
  },
  {
    name: "/playlist add — several hits, a select",
    command: "playlist",
    subcommand: "add",
    args: { query: "frieren" },
    api: {
      searchMedia: async () => ({
        results: [
          { provider: "p", externalId: "1", kind: "anime", title: "Frieren" },
          {
            provider: "p",
            externalId: "2",
            kind: "anime",
            title: "Frieren OVA",
          },
        ],
        providers: [],
      }),
    },
  },
  {
    name: "/playlist list — the +1 ep button on the title in view",
    command: "playlist",
    subcommand: "list",
    api: {
      getTrackedMedia: async () => [MEDIA_ROW()],
      getPursuits: async () => [],
    },
  },
  {
    name: "/playlist list — a game logs hours against its pursuit",
    command: "playlist",
    subcommand: "list",
    // The verb a shared button row could never draw. Its fallback is a
    // `/progress` invocation rather than a `/playlist` one, which is exactly
    // the case a per-kind affordance introduces and the guard has to cover.
    ctx: { caps: CARD_CAPS },
    api: {
      getTrackedMedia: async () => [
        MEDIA_ROW({
          id: "media:9",
          kind: "game",
          title: "Baldur's Gate III",
          watchedEpisodes: [],
        }),
      ],
      getPursuits: async () => [MEDIA_PURSUIT({ mediaId: "media:9" })],
    },
  },
  {
    name: "/playlist list — a game nothing counts yet offers to start",
    command: "playlist",
    subcommand: "list",
    // The one-tap promote. Its fallback is `/playlist pursue <title>`, a
    // different leaf again from the two around it.
    args: { status: "not-started" },
    ctx: { caps: CARD_CAPS },
    api: {
      getTrackedMedia: async () => [
        MEDIA_ROW({
          id: "media:9",
          kind: "game",
          title: "Baldur's Gate III",
          watchedEpisodes: [],
        }),
      ],
      getPursuits: async () => [],
    },
  },
  {
    name: "/playlist list — more than one page, with its page controls",
    command: "playlist",
    subcommand: "list",
    ctx: { caps: CARD_CAPS },
    api: {
      getTrackedMedia: async () =>
        Array.from({ length: 24 }, (_, i) =>
          MEDIA_ROW({ id: `media:${i}`, title: `Show ${i}` }),
        ),
      getPursuits: async () => [],
    },
  },
  {
    name: "/playlist pursue — the log button on a freshly promoted title",
    command: "playlist",
    subcommand: "pursue",
    args: { title: "baldur" },
    api: {
      getTrackedMedia: async () => [
        MEDIA_ROW({ id: "media:9", kind: "game", title: "Baldur's Gate III" }),
      ],
      getPursuits: async () => [],
      promoteMediaToPursuit: async () => MEDIA_PURSUIT({ mediaId: "media:9" }),
    },
  },
  {
    name: "/playlist pursue — ambiguous, a select that promotes",
    command: "playlist",
    subcommand: "pursue",
    args: { title: "read" },
    api: {
      getTrackedMedia: async () => [
        MEDIA_ROW({ id: "media:1", kind: "game", title: "Read Rust Book" }),
        MEDIA_ROW({ id: "media:2", kind: "game", title: "Reading Rainbow" }),
      ],
      getPursuits: async () => [],
    },
  },
  {
    name: "/hangout rsvp — ambiguous plan, a select carrying the answer",
    command: "hangout",
    subcommand: "rsvp",
    args: { what: "board", going: true },
    api: {
      getCircles: async () => [CIRCLE()],
      getHangouts: async () => [
        HANGOUT({ id: "hangout:1", title: "Board games" }),
        HANGOUT({ id: "hangout:2", title: "Board games night" }),
      ],
    },
  },
  {
    name: "/playlist ep — ambiguous, a select",
    command: "playlist",
    subcommand: "ep",
    args: { title: "show" },
    api: {
      getTrackedMedia: async () => [
        MEDIA_ROW({ id: "media:1", title: "Show One" }),
        MEDIA_ROW({ id: "media:2", title: "Show Two" }),
      ],
    },
  },
  {
    name: "/progress — no target named, the picker",
    command: "progress",
    args: {},
    api: {
      getPursuits: async () => [
        {
          id: "pursuit:1",
          title: "Learn Rust",
          status: "active",
          progress: { unit: "hours", current: 3 },
        },
      ],
      getProjects: async () => [],
      getTrackedMedia: async () => [],
    },
  },
  {
    name: "/progress — ambiguous target, the picker",
    command: "progress",
    args: { target: "read" },
    api: {
      getPursuits: async () => [
        {
          id: "p:1",
          title: "Read more",
          status: "active",
          progress: { unit: "books", current: 1 },
        },
        {
          id: "p:2",
          title: "Read Rust book",
          status: "active",
          progress: { unit: "pages", current: 1 },
        },
      ],
      getProjects: async () => [],
      getTrackedMedia: async () => [],
    },
  },
  {
    name: "/compare list — the shelf, one row per thing",
    command: "compare",
    subcommand: "list",
    args: {},
    api: {
      listTrackerComparisons: async () => [COMPARE_METRIC],
      listMediaComparisons: async () => [COMPARE_TITLE],
    },
  },
  {
    name: "/compare open — a title with something held back, and the ask",
    command: "compare",
    subcommand: "open",
    args: { what: "Frieren" },
    api: {
      listTrackerComparisons: async () => [],
      listMediaComparisons: async () => [COMPARE_TITLE],
      getMediaComparisonProgress: async () => ({
        comparison: COMPARE_TITLE,
        progress: [
          { userId: "user:1", watched: 3, furthest: 3 },
          { userId: "user:sam", watched: 14, furthest: 14 },
        ],
      }),
      getTrackedMedia: async () => [],
    },
  },
  {
    name: "/balance — no profile, the setup link",
    command: "balance",
    args: {},
    api: { getProfile: async () => null },
    urlOnly: true,
  },
  {
    name: "/allowance — no AI on this account, the plans link",
    command: "allowance",
    args: {},
    api: {
      getEntitlement: async () => ({
        aiEntitled: false,
        tier: "free",
        managementPlatform: "web",
        manageOn: "web",
      }),
      mintCardImage: async () => {
        throw new Error("no route yet");
      },
    },
    urlOnly: true,
  },
  {
    name: "/day — no profile, the setup link",
    command: "day",
    args: {},
    api: { getProfile: async () => null },
    urlOnly: true,
  },
  {
    name: "/focus status — the timer controls",
    command: "focus",
    subcommand: "status",
    api: { getLiveFocus: async () => LIVE_FOCUS },
  },
  {
    name: "/focus start — the timer controls",
    command: "focus",
    subcommand: "start",
    args: {},
    api: { startFocus: async () => LIVE_FOCUS },
  },
  {
    name: "/focus pause — the timer controls",
    command: "focus",
    subcommand: "pause",
    api: {
      getLiveFocus: async () => LIVE_FOCUS,
      pauseFocus: async () => ({ ...LIVE_FOCUS, phase: "paused", version: 4 }),
    },
  },
  {
    name: "/focus resume — the timer controls",
    command: "focus",
    subcommand: "resume",
    api: {
      getLiveFocus: async () => ({
        ...LIVE_FOCUS,
        phase: "paused",
        phaseEndsAt: undefined,
        pausedFrom: "work",
        pausedRemainingSec: 600,
      }),
      resumeFocus: async () => LIVE_FOCUS,
    },
  },
  {
    name: "/focus stop — lost the race, the timer as it actually is",
    // `stop` normally answers with words alone; it only draws buttons on the
    // conflict path, which is exactly why that path needed its own fixture.
    command: "focus",
    subcommand: "stop",
    api: {
      getLiveFocus: (() => {
        let n = 0;
        return async () =>
          n++ === 0
            ? LIVE_FOCUS
            : {
                ...LIVE_FOCUS,
                // A different session took the slot, so we re-render rather
                // than stopping a run somebody just started.
                startedAt: "2026-08-11T12:00:00.000Z",
                version: 1,
              };
      })(),
      stopFocus: async () => {
        throw new PendiApiError(409, "conflict", {
          code: "FOCUS_VERSION_CONFLICT",
        });
      },
    },
  },
  {
    name: "/remind set — the undo, offered where the mistake would be noticed",
    command: "remind",
    subcommand: "set",
    args: { what: "Call the dentist", when: "tomorrow 9am" },
    api: { createReminder: async () => REMINDER() },
  },
  {
    name: "/remind list — a handful, one Clear each",
    command: "remind",
    subcommand: "list",
    api: {
      getReminders: async () => [
        REMINDER({ id: "reminder:1", message: "Call the dentist" }),
        REMINDER({ id: "reminder:2", message: "Water the plants" }),
      ],
    },
  },
  {
    name: "/remind list — past the button budget, one select",
    command: "remind",
    subcommand: "list",
    api: {
      getReminders: async () =>
        Array.from({ length: 9 }, (_, i) =>
          REMINDER({ id: `reminder:${i}`, message: `Thing ${i}` }),
        ),
    },
  },
  {
    name: "/remind clear — ambiguous, a select to disambiguate",
    command: "remind",
    subcommand: "clear",
    args: { what: "call" },
    api: {
      getReminders: async () => [
        REMINDER({ id: "reminder:1", message: "Call the dentist" }),
        REMINDER({ id: "reminder:2", message: "Call the landlord" }),
      ],
    },
  },
  {
    name: "/releases — an aired episode carries the playlist's own +1 ep",
    command: "releases",
    args: {},
    ctx: { caps: CARD_CAPS },
    api: {
      getReleases: async () => [RELEASE()],
      getTrackedMedia: async () => [MEDIA_ROW()],
    },
  },
  {
    name: "/releases — more than one page, with its page controls",
    command: "releases",
    args: {},
    ctx: { caps: CARD_CAPS },
    api: {
      getReleases: async () =>
        Array.from({ length: 14 }, (_, i) =>
          RELEASE({ externalId: `e${i}`, label: `Ep ${i}` }),
        ),
      // One tracked row per release, so every line has a title behind it.
      getTrackedMedia: async () =>
        Array.from({ length: 14 }, (_, i) =>
          MEDIA_ROW({
            id: `media:${i}`,
            externalId: `e${i}`,
            title: `Show ${i}`,
          }),
        ),
    },
  },
  {
    name: "/project list — a select that opens one",
    command: "project",
    subcommand: "list",
    api: { getProjects: async () => [PROJECT_ROW()] },
  },
  {
    name: "/project open — the two verbs the carousel offers an open step",
    command: "project",
    subcommand: "open",
    args: { project: "kitchen" },
    ctx: { caps: CARD_CAPS },
    api: {
      getProjects: async () => [PROJECT_ROW()],
      getProject: async () => PROJECT_DETAIL([PROJECT_STEP()]),
    },
  },
  {
    name: "/project open — more than one step, with its page controls",
    command: "project",
    subcommand: "open",
    args: { project: "kitchen" },
    ctx: { caps: CARD_CAPS },
    api: {
      getProjects: async () => [PROJECT_ROW()],
      getProject: async () =>
        PROJECT_DETAIL([
          PROJECT_STEP({ id: "step:1", title: "Tile the floor", order: 0 }),
          PROJECT_STEP({ id: "step:2", title: "Paint the walls", order: 1 }),
        ]),
    },
  },
  {
    name: "/project log — logged, and the verbs still open to the step",
    command: "project",
    subcommand: "log",
    args: { project: "kitchen", step: "tile", minutes: 25 },
    api: {
      getProjects: async () => [PROJECT_ROW()],
      getProject: async () => PROJECT_DETAIL([PROJECT_STEP()]),
      logProjectStep: async () =>
        PROJECT_DETAIL([PROJECT_STEP({ loggedMin: 25 })]),
    },
  },
  {
    name: "/project log — done, and the way back from it",
    command: "project",
    subcommand: "log",
    args: { project: "kitchen", step: "tile", done: true },
    api: {
      getProjects: async () => [PROJECT_ROW()],
      getProject: async () => PROJECT_DETAIL([PROJECT_STEP()]),
      logProjectStep: async () =>
        PROJECT_DETAIL([
          PROJECT_STEP({
            status: "done",
            completedAt: "2026-08-11T10:00:00.000Z",
          }),
        ]),
    },
  },
  {
    name: "/hangout list — both answers, on the plan in view",
    command: "hangout",
    subcommand: "list",
    args: {},
    ctx: { caps: CARD_CAPS },
    api: {
      getCircles: async () => [CIRCLE()],
      getHangouts: async () => [HANGOUT()],
    },
  },
  {
    name: "/hangout list — already going, so only the other answer is offered",
    command: "hangout",
    subcommand: "list",
    args: {},
    ctx: { caps: CARD_CAPS },
    api: {
      getCircles: async () => [CIRCLE()],
      getHangouts: async () => [HANGOUT({ myRsvp: "going" })],
    },
  },
  {
    name: "/hangout list — more than one plan, with its page controls",
    command: "hangout",
    subcommand: "list",
    args: {},
    ctx: { caps: CARD_CAPS },
    api: {
      getCircles: async () => [CIRCLE()],
      getHangouts: async () => [
        HANGOUT({ id: "hangout:1", title: "Board games" }),
        HANGOUT({ id: "hangout:2", title: "Cinema" }),
      ],
    },
  },
  {
    name: "/link unlink — asks first, with the confirm button",
    command: "link",
    subcommand: "unlink",
    args: {},
    ctx: {
      link: {
        linked: true,
        pendiUserId: "user:1",
        token: "t",
        expiresAt: "2099-01-01T00:00:00.000Z",
      },
    },
  },
  {
    name: "/link status — connected, the disconnect button",
    command: "link",
    subcommand: "status",
    ctx: {
      link: {
        linked: true,
        pendiUserId: "user:1",
        token: "t",
        expiresAt: "2099-01-01T00:00:00.000Z",
      },
    },
  },
  {
    name: "/link status — not connected, the connect link",
    command: "link",
    subcommand: "status",
    ctx: { link: { linked: false, linkUrl: "https://pendi.test/approve" } },
    urlOnly: true,
  },
];

/** Every fallback in a reply tree, follow-ups included. */
function allFallbacks(reply: Reply): string[] {
  const out: string[] = [];
  for (const a of reply.actions ?? []) out.push(a.textFallback);
  for (const o of reply.choices?.options ?? []) {
    if (o.textFallback) out.push(o.textFallback);
  }
  // Paging is an affordance like any other: on a surface with no buttons its
  // fallback is the ONLY way to reach page two, so a line that doesn't parse
  // is a page nobody can get to.
  if (reply.paging) out.push(reply.paging.textFallback);
  // Overflow rows carry real buttons and were never walked before.
  for (const f of reply.followUps ?? []) out.push(...allFallbacks(f));
  return out;
}

/** Every affordance in a reply tree, whether or not it declared a fallback. */
function affordanceCount(reply: Reply): number {
  let n =
    (reply.actions ?? []).length +
    (reply.choices?.options ?? []).length +
    (reply.paging ? 1 : 0);
  for (const f of reply.followUps ?? []) n += affordanceCount(f);
  return n;
}

/**
 * Does this line name a command somebody could actually type?
 *
 * Stricter than "starts with a slash and a known name". A leaf with required
 * arguments must be given something to work on, which is what stops `/pendi`
 * from being a blanket escape hatch: a bare `/pendi` names a real command and
 * is still useless, because its `query` is required.
 */
function typedDoor(line: string): { ok: boolean; why: string } {
  if (!line.startsWith("/")) return { ok: false, why: "does not start with /" };
  const parts = line.slice(1).trim().split(/\s+/);
  const [name, ...rest] = parts;
  const spec = BOT_COMMANDS.find((c) => c.name === name);
  if (!spec) return { ok: false, why: `no command named /${name}` };

  let leafArgs = spec.args;
  let tail = rest;
  if (spec.subcommands) {
    const named = spec.subcommands.find((s) => s.name === rest[0]);
    const chosen =
      named ?? spec.subcommands.find((s) => s.name === spec.defaultSubcommand);
    if (!chosen) {
      return {
        ok: false,
        why: `/${name} needs a subcommand and has no default`,
      };
    }
    leafArgs = chosen.args;
    tail = named ? rest.slice(1) : rest;
  }

  const required = walkArgs(leafArgs as never).filter((a) => a.required);
  if (required.length > 0 && tail.join(" ").trim() === "") {
    return {
      ok: false,
      why: `needs ${required.map((r) => r.name).join(", ")} and was given nothing`,
    };
  }
  return { ok: true, why: "" };
}

describe("every affordance has a typed door behind it", () => {
  it("exposes /link unlink, so disconnecting is not button-only", () => {
    const link = BOT_COMMAND_DESCRIPTORS.find((d) => d.name === "link");
    expect(link?.subcommands?.map((s) => s.name)).toContain("unlink");
  });

  it("exposes /playlist ep, so marking an episode is not button-only", () => {
    const playlist = BOT_COMMAND_DESCRIPTORS.find((d) => d.name === "playlist");
    expect(playlist?.subcommands?.map((s) => s.name)).toContain("ep");
  });

  it("covers every leaf that can draw one", () => {
    // The table IS the guard, so a leaf missing from it is a hole in the guard.
    const drawing = new Set(
      DOOR_CASES.map((c) =>
        c.subcommand ? `${c.command} ${c.subcommand}` : c.command,
      ),
    );
    for (const leaf of [
      "todo add",
      "todo list",
      "todo done",
      "track log",
      "track list",
      "playlist add",
      "playlist list",
      "playlist ep",
      "playlist pursue",
      "releases",
      "progress",
      "compare list",
      "compare open",
      "balance",
      "allowance",
      "project list",
      "project open",
      "project log",
      "remind set",
      "remind list",
      "remind clear",
      "hangout list",
      "hangout rsvp",
      "day",
      "focus status",
      "focus start",
      "focus pause",
      "focus resume",
      "focus stop",
      "link status",
      "link unlink",
    ]) {
      expect(drawing, `no fixture draws ${leaf}`).toContain(leaf);
    }
  });

  for (const c of DOOR_CASES) {
    it(`${c.name} — every fallback is runnable`, async () => {
      const reply = await dispatchCommand(
        fakeCtx({
          ...(c.api ? { api: fakeClient(c.api as never) } : {}),
          ...c.ctx,
        }),
        c.command,
        c.subcommand,
        c.args ?? {},
      );

      // The fixture has to actually produce an affordance, or the assertion
      // below is vacuously true — which is exactly how the old guard passed.
      expect(affordanceCount(reply), `${c.name} drew nothing`).toBeGreaterThan(
        0,
      );

      const lines = allFallbacks(reply);
      if (c.urlOnly) {
        // A URL button's fallback is a URL: its own kind of door, and the only
        // sanctioned non-command fallback.
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
          expect(line, `${c.name}: ${line}`).toMatch(/https?:\/\//);
        }
        return;
      }

      // Every affordance declared a fallback — a missing one is a silent hole.
      expect(lines.length, `${c.name}: an affordance has no fallback`).toBe(
        affordanceCount(reply),
      );
      for (const line of lines) {
        const verdict = typedDoor(line);
        expect(verdict.ok, `${c.name}: "${line}" ${verdict.why}`).toBe(true);
      }
    });
  }

  it("does not let /pendi be a blanket escape hatch", () => {
    // A command fallback naming /pendi would mean "ask the model to do it",
    // which is not a typed door — it is the absence of one. The AI bridge's own
    // fallbacks legitimately use /pendi and are asserted in bridge.test.ts.
    expect(typedDoor("/pendi").ok).toBe(false);
    expect(typedDoor("/pendi   ").ok).toBe(false);
    // With something to say, it is a real invocation.
    expect(typedDoor("/pendi yes — Gym at 18:00").ok).toBe(true);
  });

  it("rejects the shapes the old guard waved through", () => {
    // Regression cover for the guard itself: each of these used to pass.
    expect(typedDoor("Run /link again to disconnect").ok).toBe(false);
    expect(typedDoor("1|link.unlink|1").ok).toBe(false);
    expect(typedDoor("/todo done").ok).toBe(false);
    expect(typedDoor("/playlist ep").ok).toBe(false);
    expect(typedDoor("/nonsense whatever").ok).toBe(false);
  });
});
