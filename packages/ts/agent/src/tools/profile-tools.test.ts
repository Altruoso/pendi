import { describe, expect, it, vi } from "vitest";
import type { OnboardingProfile } from "@pendi/types";
import type { ToolCtx } from "./types";
import { buildContextBlock } from "../context";
import { updateUnderstandingTool } from "./update-understanding.llm.tool";
import { setAboutYouTool } from "./set-about-you.llm.tool";
import { setBreaksTool } from "./set-breaks.llm.tool";

/**
 * The "You" surface tools: Pendi's read-on-you (update_understanding, the one
 * mutation EXEMPT from the confirm gate) and the day-shaping fills (set_about_you
 * / set_essentials, both confirm-gated, both identity-free). Same fakeCtx style
 * as confirm-gate.test.ts — only the ports each tool touches are populated.
 */

const BASE: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: [],
  commitments: [],
  goals: [],
  location: { label: "Berlin" },
  essentials: {},
};

function fakeCtx(seed: OnboardingProfile = { ...BASE }) {
  let current = seed;
  const save = vi.fn(async (_u: string, p: OnboardingProfile) => {
    current = p;
    return p;
  });
  const appendVersion = vi.fn(async () => undefined);
  const get = vi.fn(async () => current);
  const ctx = {
    userId: "u1",
    get profile() {
      return current;
    },
    profiles: { get, save },
    plans: { appendVersion },
  } as unknown as ToolCtx;
  return { ctx, save, appendVersion, saved: () => current };
}

describe("update_understanding — un-gated, Pendi's own scratchpad", () => {
  it("writes a note with NO confirm, and never rebuilds the schedule", async () => {
    const { ctx, save, appendVersion, saved } = fakeCtx();
    const out = await updateUnderstandingTool.run(ctx, {
      addNotes: [{ text: "Night owl", category: "rhythm" }],
    });
    expect(out.result).toMatchObject({ ok: true });
    expect(out.card).toMatchObject({ kind: "anchor", anchor: "profile" });
    expect(save).toHaveBeenCalledTimes(1);
    // Understanding touches no plan — a bare save, no base-schedule rebuild.
    expect(appendVersion).not.toHaveBeenCalled();
    const note = saved().understanding!.notes[0];
    expect(note).toMatchObject({ text: "Night owl", category: "rhythm" });
    expect(note.id).toBeTruthy();
    expect(note.at).toBeTruthy();
  });

  it("has no confirm field at all — it can never mis-gate", () => {
    const props = updateUnderstandingTool.declaration.input_schema
      .properties as Record<string, unknown>;
    expect(props.confirm).toBeUndefined();
  });

  it("dedupes notes case-insensitively across calls", async () => {
    const { ctx, saved } = fakeCtx();
    await updateUnderstandingTool.run(ctx, {
      addNotes: [{ text: "Loves mornings" }],
    });
    await updateUnderstandingTool.run(ctx, {
      addNotes: [{ text: "loves MORNINGS" }],
    });
    expect(saved().understanding!.notes).toHaveLength(1);
  });

  it("removes a note by id and clears the summary with 'unset'", async () => {
    const { ctx, saved } = fakeCtx();
    await updateUnderstandingTool.run(ctx, {
      summary: "A calm builder",
      addNotes: [{ text: "Skips breakfast" }],
    });
    expect(saved().understanding!.summary).toBe("A calm builder");
    const id = saved().understanding!.notes[0].id;
    await updateUnderstandingTool.run(ctx, {
      removeNoteIds: [id],
      summary: "unset",
    });
    expect(saved().understanding!.notes).toHaveLength(0);
    expect(saved().understanding!.summary).toBeUndefined();
  });
});

describe("set_about_you — confirm gate, identity off-limits", () => {
  it("previews without writing when confirm is unset", async () => {
    const { ctx, save, appendVersion } = fakeCtx();
    const out = await setAboutYouTool.run(ctx, { sleep: "02:00" });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({
      kind: "preview",
      anchor: "profile",
      action: "update",
    });
    expect(save).not.toHaveBeenCalled();
    expect(appendVersion).not.toHaveBeenCalled();
  });

  it("commits and rebuilds the base schedule when confirm:true", async () => {
    const { ctx, save, appendVersion, saved } = fakeCtx();
    const out = await setAboutYouTool.run(ctx, {
      sleep: "02:00",
      personality: "introvert",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true });
    expect(save).toHaveBeenCalledTimes(1);
    // wake/sleep reshape the base schedule.
    expect(appendVersion).toHaveBeenCalledTimes(1);
    expect(saved().sleep).toBe("02:00");
    expect(saved().personality).toBe("introvert");
    expect(out.card).toMatchObject({ kind: "anchor", anchor: "profile" });
  });

  it("never touches identity — injected name/dob are stripped, not saved", async () => {
    const { ctx, saved } = fakeCtx();
    await setAboutYouTool.run(ctx, {
      wake: "06:00",
      name: "Hacker",
      dob: "2000-01-01",
      confirm: true,
    } as never);
    expect(saved().wake).toBe("06:00");
    expect(saved().name).toBe("Sam"); // untouched
    expect(saved().dob).toBeUndefined(); // never set
  });

  it("does nothing when no field is given", async () => {
    const { ctx, save } = fakeCtx();
    const out = await setAboutYouTool.run(ctx, {});
    expect(out.result).toMatchObject({ ok: false, reason: "nothing-to-set" });
    expect(save).not.toHaveBeenCalled();
  });
});

describe("set_break — confirm gate + the break list", () => {
  it("previews without writing when confirm is unset", async () => {
    const { ctx, save } = fakeCtx();
    const out = await setBreaksTool.run(ctx, {
      label: "Breakfast",
      skip: true,
    });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview", anchor: "profile" });
    expect(save).not.toHaveBeenCalled();
  });

  it("edits an existing break by name and rebuilds when confirm:true", async () => {
    // A legacy profile still carries the three meal fields; matching by label
    // has to see them, which is the migration doing its job.
    const { ctx, save, appendVersion, saved } = fakeCtx({
      ...BASE,
      essentials: { lunch: "13:00" },
    });
    const out = await setBreaksTool.run(ctx, {
      label: "lunch",
      at: "13:30",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true });
    expect(save).toHaveBeenCalledTimes(1);
    expect(appendVersion).toHaveBeenCalledTimes(1);
    const lunch = saved().essentials.breaks!.find((b) => b.id === "lunch")!;
    expect(lunch.at).toBe("13:30");
    expect(lunch.kind).toBe("meal");
  });

  it("adds a break nobody would call a meal", async () => {
    const { ctx, saved } = fakeCtx();
    await setBreaksTool.run(ctx, {
      label: "Coffee",
      kind: "drink",
      at: "16:00",
      caffeineMg: 130,
      confirm: true,
    });
    const coffee = saved().essentials.breaks!.find(
      (b) => b.label === "Coffee",
    )!;
    expect(coffee).toMatchObject({
      kind: "drink",
      at: "16:00",
      caffeineMg: 130,
    });
  });

  it("skips rather than deletes, and deletes only when asked", async () => {
    const { ctx, saved } = fakeCtx();
    await setBreaksTool.run(ctx, {
      label: "Breakfast",
      skip: true,
      confirm: true,
    });
    expect(
      saved().essentials.breaks!.find((b) => b.id === "breakfast")!.skip,
    ).toBe(true);

    const gone = fakeCtx();
    await setBreaksTool.run(gone.ctx, {
      label: "Breakfast",
      remove: true,
      confirm: true,
    });
    expect(
      gone.saved().essentials.breaks!.some((b) => b.id === "breakfast"),
    ).toBe(false);
  });

  it("won't remove a break that isn't there", async () => {
    const { ctx, save } = fakeCtx();
    const out = await setBreaksTool.run(ctx, {
      label: "Second lunch",
      remove: true,
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: false, reason: "no-such-break" });
    expect(save).not.toHaveBeenCalled();
  });
});

describe("context block surfaces understanding + essentials", () => {
  // Every read port is .catch-guarded in buildContextBlock, so rejecting them
  // yields the empty defaults and leaves the profile block under test.
  function contextCtx(profile: OnboardingProfile): ToolCtx {
    const reject = () => Promise.reject(new Error("stub"));
    return {
      userId: "u1",
      profile,
      health: undefined,
      plans: { generateForDate: reject },
      releases: { forUser: reject },
      todos: { listByUser: reject },
      trackedMedia: { listByUser: reject },
      pursuits: { list: reject },
      rhythms: { listByUser: reject },
      projects: { list: reject, listSteps: reject },
    } as unknown as ToolCtx;
  }

  it("includes the understanding summary + tagged notes and the breaks", async () => {
    const profile: OnboardingProfile = {
      ...BASE,
      essentials: { breakfast: "08:00", skipLunch: true },
      understanding: {
        summary: "A calm night-owl builder",
        notes: [
          {
            id: "n1",
            text: "prefers mornings for deep work",
            category: "focus",
            at: "2026-07-04T00:00:00.000Z",
          },
        ],
      },
    };
    const block = await buildContextBlock(contextCtx(profile));
    const parsed = JSON.parse(block);
    expect(parsed.profile.understanding.summary).toBe(
      "A calm night-owl builder",
    );
    expect(parsed.profile.understanding.notes).toContain(
      "prefers mornings for deep work [focus]",
    );
    // A legacy profile's meal fields reach the model as breaks, so the AI
    // never re-asks something the user already answered years ago.
    const byLabel = Object.fromEntries(
      parsed.profile.breaks.map((b: { label: string }) => [b.label, b]),
    );
    expect(byLabel.Breakfast).toMatchObject({ kind: "meal", when: "08:00" });
    expect(byLabel.Lunch).toMatchObject({ when: "skipped" });
    expect(byLabel.Dinner).toMatchObject({ when: "auto · evening" });
  });
});
