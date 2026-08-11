import { describe, expect, it } from "vitest";
import { z } from "zod";
import { UserRef, arg, walkArgs } from "./args";

describe("arg constructors", () => {
  it("validates as well as describes", () => {
    const s = arg.string({ desc: "a name", min: 2, max: 4 });
    expect(s.safeParse("ab").success).toBe(true);
    expect(s.safeParse("a").success).toBe(false);
    expect(s.safeParse("abcde").success).toBe(false);
  });

  it("keeps integers integral", () => {
    const n = arg.integer({ desc: "days", min: 1, max: 10 });
    expect(n.safeParse(5).success).toBe(true);
    expect(n.safeParse(5.5).success).toBe(false);
    expect(n.safeParse(0).success).toBe(false);
    expect(n.safeParse(11).success).toBe(false);
  });

  it("accepts fractions where a number was asked for", () => {
    expect(arg.number({ desc: "amount" }).safeParse(2.5).success).toBe(true);
  });

  it("validates a date as a pattern, never as an instant", () => {
    // Turning a day into a Date has already picked a timezone, and it is rarely
    // the user's.
    const d = arg.date({ desc: "when" });
    expect(d.safeParse("2026-08-11").success).toBe(true);
    expect(d.safeParse("2026-8-11").success).toBe(false);
    expect(d.safeParse("11/08/2026").success).toBe(false);
    expect(d.safeParse("today").success).toBe(false);
  });

  it("closes a choice to its offered set", () => {
    const c = arg.choice({ desc: "kind", choices: ["a", "b"] });
    expect(c.safeParse("a").success).toBe(true);
    expect(c.safeParse("c").success).toBe(false);
  });

  it("shapes a user reference as a PLATFORM id, never a Pendi one", () => {
    const u = arg.userRef({ desc: "who" });
    expect(u.safeParse({ platformUserId: "123" }).success).toBe(true);
    expect(
      u.safeParse({ platformUserId: "123", display: "@sam" }).success,
    ).toBe(true);
    expect(u.safeParse({ platformUserId: "" }).success).toBe(false);
    expect(u.safeParse("user:1").success).toBe(false);
    expect(UserRef.safeParse({ display: "@sam" }).success).toBe(false);
  });
});

describe("walkArgs", () => {
  it("flattens a schema into what an adapter registers", () => {
    const schema = z.object({
      title: arg.string({ desc: "What needs doing", min: 1, max: 200 }),
      when: arg.date({ desc: "Due date" }).optional(),
      size: arg
        .choice({ desc: "How big", choices: ["s", "m", "l"] })
        .optional(),
      days: arg.integer({ desc: "How many", min: 1, max: 14 }).optional(),
    });

    expect(walkArgs(schema)).toEqual([
      {
        name: "title",
        kind: "string",
        desc: "What needs doing",
        required: true,
        min: 1,
        max: 200,
      },
      { name: "when", kind: "date", desc: "Due date", required: false },
      {
        name: "size",
        kind: "choice",
        desc: "How big",
        required: false,
        choices: ["s", "m", "l"],
      },
      {
        name: "days",
        kind: "integer",
        desc: "How many",
        required: false,
        min: 1,
        max: 14,
      },
    ]);
  });

  it("reads optionality from the schema, so it can never disagree with it", () => {
    const schema = z.object({
      a: arg.string({ desc: "a" }),
      b: arg.string({ desc: "b" }).optional(),
      c: arg.string({ desc: "c" }).default("x"),
    });
    const byName = Object.fromEntries(walkArgs(schema).map((a) => [a.name, a]));
    expect(byName.a.required).toBe(true);
    expect(byName.b.required).toBe(false);
    // A default makes it optional to SEND, which is what an adapter registers.
    expect(byName.c.required).toBe(false);
  });

  it("finds metadata through an optional wrapper", () => {
    // Zod does not carry metadata through `.optional()`, so the walker has to
    // unwrap — a regression here would silently drop every optional argument's
    // description.
    const schema = z.object({
      x: arg.string({ desc: "described" }).optional(),
    });
    expect(walkArgs(schema)[0].desc).toBe("described");
  });

  it("throws on an argument built without arg.*, at load", () => {
    // An option with no description is rejected by the platform at deploy time,
    // or worse, accepted and shown blank. Failing here puts it in front of a
    // developer instead.
    const schema = z.object({ x: z.string() });
    expect(() => walkArgs(schema)).toThrow(/needs a description/);
  });

  it("names the offending field", () => {
    const schema = z.object({
      ok: arg.string({ desc: "fine" }),
      bad: z.number(),
    });
    expect(() => walkArgs(schema)).toThrow(/"bad"/);
  });

  it("handles a schema with no arguments", () => {
    expect(walkArgs(z.object({}))).toEqual([]);
  });
});
