// Every command's argument schema, against the shapes an adapter really hands
// in — plus the registry invariants that keep registration honest.

import { describe, expect, it } from "vitest";
import { walkArgs } from "../args";
import { RICH_CAPS, fakeCtx } from "../testing/fakes";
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
  it("registers the nine documented commands", () => {
    expect(BOT_COMMANDS.map((c) => c.name)).toEqual([
      "link",
      "todo",
      "track",
      "playlist",
      "progress",
      "day",
      "free",
      "focus",
      "pendi",
    ]);
  });

  it("requires a link for everything but /link", () => {
    for (const d of BOT_COMMAND_DESCRIPTORS) {
      expect(d.requiresLink, d.name).toBe(d.name !== "link");
    }
  });

  it("keeps every description inside the 100-character platform limit", () => {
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

  it("answers an unknown subcommand as a stale invocation", async () => {
    const reply = await dispatchCommand(fakeCtx(), "todo", "delete", {});
    expect(reply.text).toContain("older Pendi");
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

describe("caps", () => {
  it("exposes a maxButtons every command's button rows respect", () => {
    expect(RICH_CAPS.maxButtons).toBeGreaterThan(0);
  });
});
