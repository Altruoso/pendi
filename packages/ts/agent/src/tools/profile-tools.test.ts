import { describe, expect, it, vi } from "vitest";
import type { OnboardingProfile } from "@pendi/types";
import type { ToolCtx } from "./types";
import { buildContextBlock } from "../context";
import { updateUnderstandingTool } from "./update-understanding.llm.tool";
import { setAboutYouTool } from "./set-about-you.llm.tool";
import { setEssentialsTool } from "./set-essentials.llm.tool";

/**
 * The "You" surface tools: Pendi's read-on-you (update_understanding, the one
 * mutation EXEMPT from the confirm gate) and the day-shaping fills (set_about_you
 * / set_essentials, both confirm-gated, both identity-free). Same fakeCtx style
 * as confirm-gate.test.ts — only the ports each tool touches are populated.
 */

const BASE: OnboardingProfile = {
  places: [],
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

describe("set_essentials — confirm gate + meal mapping", () => {
  it("previews without writing when confirm is unset", async () => {
    const { ctx, save } = fakeCtx();
    const out = await setEssentialsTool.run(ctx, { breakfast: "skip" });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview", anchor: "profile" });
    expect(save).not.toHaveBeenCalled();
  });

  it("maps time / skip / auto and rebuilds when confirm:true", async () => {
    const { ctx, save, appendVersion, saved } = fakeCtx({
      ...BASE,
      essentials: { lunch: "13:00" },
    });
    const out = await setEssentialsTool.run(ctx, {
      breakfast: "08:00",
      lunch: "skip",
      dinner: "auto",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true });
    expect(save).toHaveBeenCalledTimes(1);
    expect(appendVersion).toHaveBeenCalledTimes(1);
    const e = saved().essentials;
    expect(e.breakfast).toBe("08:00");
    expect(e.skipBreakfast).toBe(false);
    expect(e.lunch).toBeUndefined();
    expect(e.skipLunch).toBe(true);
    expect(e.dinner).toBeUndefined();
    expect(e.skipDinner).toBe(false);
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
      projects: { list: reject },
    } as unknown as ToolCtx;
  }

  it("includes the understanding summary + tagged notes and the meal anchors", async () => {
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
    expect(parsed.profile.essentials.breakfast).toBe("08:00");
    expect(parsed.profile.essentials.lunch).toBe("skipped");
    expect(parsed.profile.essentials.dinner).toBe("auto");
  });
});
