import { describe, expect, it, vi } from "vitest";
import type { ToolCtx } from "./types";
import { addEventTool } from "./add-event.llm.tool";

/**
 * The bug these pin, from a tester's thread: "add three DSA prep sessions"
 * failed three times, because the model sent `kind: 'focus'`.
 *
 * `focus` is a real value on this tool, just on the other field. `kind` and
 * `activityType` are different axes that share three of their six values
 * (movement, rest, break), and only `activityType` said what it was for — so
 * the model's own reasoning, "these are clearly focus activities", landed in
 * the field that has no such value.
 */

const DATE = "2026-06-30";

interface Applied {
  patch: { kind?: string; activityType?: string };
}

function fakeCtx() {
  const applyOverride = vi.fn(
    async (_u: string, _override: Applied, _source: string) => {},
  );
  const ctx = {
    userId: "u1",
    profile: { name: "Sam" },
    plans: { applyOverride },
  } as unknown as ToolCtx;
  return { ctx, applyOverride };
}

const call = {
  date: DATE,
  title: "DSA Prep — Session 1",
  startLocal: "20:15",
  durationMin: 45,
  confirm: true,
};

describe("add_event — an activityType written into `kind`", () => {
  it("commits instead of throwing, keeping the value on the field it fits", async () => {
    const { ctx, applyOverride } = fakeCtx();
    const out = await addEventTool.run(ctx, { ...call, kind: "focus" });

    expect(out.summary).toContain("DSA Prep");
    const patch = applyOverride.mock.calls[0][1].patch;
    // The misplaced value lands where it IS valid …
    expect(patch.activityType).toBe("focus");
    // … and `kind` falls back to its default, exactly as if the model had
    // omitted it — no budget invented that the model never asked for.
    expect(patch.kind).toBe("personal");
  });

  it("never overwrites an activityType the model did set", async () => {
    const { ctx, applyOverride } = fakeCtx();
    await addEventTool.run(ctx, {
      ...call,
      kind: "leisure",
      activityType: "movement",
    });
    expect(applyOverride.mock.calls[0][1].patch.activityType).toBe("movement");
  });

  it("leaves a legitimate kind alone", async () => {
    const { ctx, applyOverride } = fakeCtx();
    await addEventTool.run(ctx, {
      ...call,
      kind: "work",
      activityType: "focus",
    });
    const patch = applyOverride.mock.calls[0][1].patch;
    expect(patch.kind).toBe("work");
    expect(patch.activityType).toBe("focus");
  });

  it("still rejects a value that belongs to neither enum", async () => {
    const { ctx } = fakeCtx();
    await expect(
      addEventTool.run(ctx, { ...call, kind: "productivity" }),
    ).rejects.toThrow();
  });

  it("describes both axes in the tool schema, so the confusion is unlearnable", () => {
    const props = addEventTool.declaration.input_schema.properties as Record<
      string,
      { description?: string }
    >;
    expect(props.kind.description).toBeTruthy();
    // The trap named outright: `focus` is not a kind.
    expect(props.kind.description).toMatch(/activityType/);
  });
});
