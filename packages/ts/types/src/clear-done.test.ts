import { describe, expect, it } from "vitest";
import {
  CLEAR_DONE_MS,
  ClearDoneAfter,
  OnboardingProfile,
  Todo,
  staleDoneTodos,
} from "./index.js";

const NOW = Date.parse("2026-09-05T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const todo = (over: Partial<Todo> & { id: string }): Todo =>
  Todo.parse({
    title: "A thing",
    status: "open",
    createdAt: ago(500 * DAY),
    ...over,
  });

describe("staleDoneTodos", () => {
  const done = (id: string, agoMs: number) =>
    todo({ id, status: "done", completedAt: ago(agoMs) });

  it("clears nothing at all when nobody asked", () => {
    const list = [done("a", 90 * DAY), done("b", 400 * DAY)];
    expect(staleDoneTodos(list, undefined, NOW)).toEqual([]);
    expect(staleDoneTodos(list, "never", NOW)).toEqual([]);
  });

  it("never touches an OPEN to-do, however old", () => {
    const list = [todo({ id: "a", completedAt: ago(400 * DAY) })];
    expect(staleDoneTodos(list, "day", NOW)).toEqual([]);
  });

  it.each([
    "day",
    "week",
    "month",
  ] as const)("takes a %s-old one and leaves the one just inside", (after) => {
    const keep = CLEAR_DONE_MS[after] as number;
    const list = [done("stale", keep), done("fresh", keep - 1000)];
    expect(staleDoneTodos(list, after, NOW).map((t) => t.id)).toEqual([
      "stale",
    ]);
  });

  it("keeps a done row that never recorded when it was finished", () => {
    // Legacy rows predate `completedAt`; their age is unknown, not zero.
    const list = [todo({ id: "a", status: "done" })];
    expect(staleDoneTodos(list, "day", NOW)).toEqual([]);
    expect(
      staleDoneTodos([todo({ id: "b", status: "done" })], "month", NOW),
    ).toEqual([]);
  });

  it("keeps a row whose completion instant does not parse", () => {
    const list = [{ ...done("a", 400 * DAY), completedAt: "not a date" }];
    expect(staleDoneTodos(list, "day", NOW)).toEqual([]);
  });

  it("is ordered longest-kept last, so a longer horizon never clears more", () => {
    const list = [done("a", 2 * DAY), done("b", 10 * DAY), done("c", 60 * DAY)];
    const counts = ClearDoneAfter.options.map(
      (a) => staleDoneTodos(list, a, NOW).length,
    );
    expect(counts).toEqual([0, 3, 2, 1]);
  });
});

describe("the plate preference on the profile", () => {
  it("is absent on a profile that predates it, and the profile still parses", () => {
    const parsed = OnboardingProfile.safeParse({
      name: "Sam",
      age: 30,
      sex: "prefer_not_to_say",
      wake: "07:00",
      sleep: "23:00",
      location: { label: "Lisbon" },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.plate).toBeUndefined();
  });

  it("carries the horizon when set", () => {
    const parsed = OnboardingProfile.parse({
      name: "Sam",
      age: 30,
      sex: "prefer_not_to_say",
      wake: "07:00",
      sleep: "23:00",
      location: { label: "Lisbon" },
      plate: { clearDoneAfter: "week" },
    });
    expect(parsed.plate?.clearDoneAfter).toBe("week");
  });
});
