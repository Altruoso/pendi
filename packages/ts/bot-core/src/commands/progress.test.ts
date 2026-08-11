import { describe, expect, it, vi } from "vitest";
import { PendiApiError } from "@pendi/client";
import { fakeClient, fakeCtx } from "../testing/fakes";
import { progressPickAction } from "../actions/progress-pick.action";
import { progressFormValues } from "./progress.command";
import { resolveLeaf } from "./index";

const PURSUIT = {
  id: "pursuit:1",
  title: "Learn Rust",
  status: "active",
  progress: { unit: "hours", current: 3 },
};

const PROJECT_LIST = [{ project: { id: "project:1", title: "Thesis" } }];
const PROJECT_DETAIL = {
  project: { id: "project:1", title: "Thesis" },
  steps: [
    {
      id: "step:1",
      projectId: "project:1",
      title: "Chapter 2",
      status: "todo",
    },
  ],
};
const MEDIA = [
  {
    id: "media:1",
    kind: "anime",
    title: "Frieren",
    watchedEpisodes: [1],
    addedAt: "2026-08-01T00:00:00.000Z",
  },
];

function api(over: object = {}) {
  return {
    getPursuits: async () => [PURSUIT],
    getProjects: async () => PROJECT_LIST,
    getProject: async () => PROJECT_DETAIL,
    getTrackedMedia: async () => MEDIA,
    ...over,
  };
}

function run(a: object, args: unknown) {
  const found = resolveLeaf("progress", undefined);
  if (!found?.leaf.handler) throw new Error("no /progress");
  return found.leaf.handler(
    fakeCtx({ api: fakeClient(a as never) }),
    args as Record<string, unknown>,
  );
}

describe("/progress — picking a target", () => {
  it("offers every kind of target when nothing is named", async () => {
    const reply = await run(api(), {});
    const labels = reply.choices?.options.map((o) => o.label) ?? [];
    expect(labels).toEqual(["Learn Rust", "Thesis: Chapter 2", "Frieren"]);
  });

  it("says what each target is measured in", async () => {
    const reply = await run(api(), {});
    const descs = reply.choices?.options.map((o) => o.description) ?? [];
    expect(descs).toEqual([
      "Pursuit · hours",
      "Project · minutes",
      "Playlist · episodes",
    ]);
  });

  it("carries the project id alongside a step, which needs both", async () => {
    const reply = await run(api(), {});
    const step = reply.choices?.options.find((o) =>
      o.label.includes("Chapter"),
    );
    expect(step?.action).toEqual({
      kind: "progress.pick",
      subject: "project-step",
      id: "step:1",
      extra: "project:1",
    });
  });

  it("invites setup when there is nothing to log against", async () => {
    const reply = await run(
      api({
        getPursuits: async () => [],
        getProjects: async () => [],
        getTrackedMedia: async () => [],
      }),
      {},
    );
    expect(reply.text).toContain("Pendi app");
  });

  it("asks for an amount rather than assuming one", async () => {
    // "Some progress" is not a quantity, and a pursuit measured in hours would
    // be badly served by a silent 1.
    const reply = await run(api(), { target: "Learn Rust" });
    expect(reply.form?.fields.map((f) => f.key)).toEqual(["amount", "note"]);
    expect(reply.form?.fields[0].label).toContain("hours");
  });

  it("asks which one when a fragment matches several", async () => {
    const reply = await run(
      api({
        getPursuits: async () => [
          { ...PURSUIT, id: "p:1", title: "Read more" },
          { ...PURSUIT, id: "p:2", title: "Read Rust book" },
        ],
      }),
      { target: "read" },
    );
    expect(reply.choices?.options).toHaveLength(2);
  });
});

describe("/progress — walking through the right door", () => {
  it("logs a pursuit through the pursuit endpoint", async () => {
    const logPursuitProgress = vi.fn(async () => PURSUIT);
    const logProjectStep = vi.fn();
    await run(api({ logPursuitProgress, logProjectStep }), {
      target: "Learn Rust",
      amount: 2,
      note: "good session",
    });

    expect(logPursuitProgress).toHaveBeenCalledWith("pursuit:1", {
      delta: 2,
      note: "good session",
    });
    // One door per movement: `POST /ledger/progress` delegates to this same
    // service, so calling both would record it twice.
    expect(logProjectStep).not.toHaveBeenCalled();
  });

  it("logs a project step in minutes, addressed by both ids", async () => {
    const logProjectStep = vi.fn(async () => PROJECT_DETAIL);
    await run(api({ logProjectStep }), {
      target: "Chapter 2",
      amount: 45,
    });
    expect(logProjectStep).toHaveBeenCalledWith("project:1", "step:1", {
      deltaMin: 45,
    });
  });

  it("logs media as episodes, appended to a fresh read", async () => {
    const updateTrackedMedia = vi.fn(async () => MEDIA[0]);
    await run(api({ updateTrackedMedia }), { target: "Frieren", amount: 2 });
    expect(updateTrackedMedia).toHaveBeenCalledWith("media:1", {
      watchedEpisodes: [1, 2, 3],
      captureDay: "2026-08-11",
    });
  });

  it("refuses an absurd amount before it becomes a request body", async () => {
    // Unbounded, the media branch turned `amount` into the LENGTH of an array:
    // five million entries and a forty-megabyte POST, from one typed number.
    const found = resolveLeaf("progress", undefined);
    expect(found?.leaf.args?.safeParse({ amount: 5_000_000 }).success).toBe(
      false,
    );
    expect(found?.leaf.args?.safeParse({ amount: -5_000_000 }).success).toBe(
      false,
    );
    expect(found?.leaf.args?.safeParse({ amount: 30 }).success).toBe(true);
  });

  it("bounds the modal's amount identically — a bound on one door is no bound", async () => {
    expect(progressFormValues.safeParse({ amount: "5000000" }).success).toBe(
      false,
    );
    expect(progressFormValues.safeParse({ amount: "30" }).success).toBe(true);
  });

  it("never marks more episodes than the title has", async () => {
    const updateTrackedMedia = vi.fn(
      async (_id: string, _input: { watchedEpisodes?: number[] }) => MEDIA[0],
    );
    await run(
      api({
        getTrackedMedia: async () => [
          { ...MEDIA[0], watchedEpisodes: [1], meta: { episodes: 12 } },
        ],
        updateTrackedMedia,
      }),
      { target: "Frieren", amount: 900 },
    );
    const written = updateTrackedMedia.mock.calls[0][1]
      .watchedEpisodes as number[];
    // Twelve episodes exist; eleven were unwatched. Nothing beyond 12 invented.
    expect(written).toHaveLength(12);
    expect(Math.max(...written)).toBe(12);
  });

  it("says you're caught up rather than writing an empty update", async () => {
    const updateTrackedMedia = vi.fn();
    const reply = await run(
      api({
        getTrackedMedia: async () => [
          {
            ...MEDIA[0],
            watchedEpisodes: [1, 2],
            meta: { episodes: 2 },
          },
        ],
        updateTrackedMedia,
      }),
      { target: "Frieren", amount: 5 },
    );
    expect(updateTrackedMedia).not.toHaveBeenCalled();
    expect(reply.text).toContain("caught up");
  });

  it("quotes the server's rejection verbatim inside a warm frame", async () => {
    // The API's validation messages are written for people and say exactly what
    // to change; paraphrasing them throws away the useful part.
    const reply = await run(
      api({
        logProjectStep: async () => {
          throw new PendiApiError(400, "bad", {
            detail: "Log minutes, mark it done, or both.",
          });
        },
      }),
      { target: "Chapter 2", amount: 0 },
    );
    expect(reply.text).toContain("Log minutes, mark it done, or both.");
    expect(reply.text).toContain("didn't go through");
  });

  it("re-throws a server fault rather than dressing it as a validation note", async () => {
    await expect(
      run(
        api({
          logPursuitProgress: async () => {
            throw new PendiApiError(500, "boom");
          },
        }),
        { target: "Learn Rust", amount: 1 },
      ),
    ).rejects.toThrow();
  });
});

describe("progress.pick action", () => {
  it("re-resolves the target instead of trusting the button's label", async () => {
    const ctx = fakeCtx({ api: fakeClient(api() as never) });
    const reply = await progressPickAction.run(ctx, {
      kind: "progress.pick",
      subject: "pursuit",
      id: "pursuit:1",
    });
    expect(reply.form?.title).toBe("Log progress");
  });

  it("answers warmly when the target is gone by the time the button is pressed", async () => {
    const ctx = fakeCtx({
      api: fakeClient(api({ getPursuits: async () => [] }) as never),
    });
    const reply = await progressPickAction.run(ctx, {
      kind: "progress.pick",
      subject: "pursuit",
      id: "pursuit:gone",
    });
    expect(reply.text).toContain("Pendi app");
  });

  it("validates the form's values and logs them", async () => {
    const logPursuitProgress = vi.fn(async () => PURSUIT);
    const ctx = fakeCtx({
      api: fakeClient(api({ logPursuitProgress }) as never),
    });
    await progressPickAction.submit?.(
      ctx,
      { kind: "progress.pick", subject: "pursuit", id: "pursuit:1" },
      // A platform hands modal values back as strings.
      { amount: "2.5", note: "a good hour" },
    );
    expect(logPursuitProgress).toHaveBeenCalledWith("pursuit:1", {
      delta: 2.5,
      note: "a good hour",
    });
  });

  it("says what shape the amount should take when it isn't a number", async () => {
    const ctx = fakeCtx({ api: fakeClient(api() as never) });
    const reply = await progressPickAction.submit?.(
      ctx,
      { kind: "progress.pick", subject: "pursuit", id: "pursuit:1" },
      { amount: "quite a lot" },
    );
    expect(reply?.text).toContain("needs to be a number");
  });
});

describe("/progress — a promoted title is one target, not two", () => {
  /** A game promoted to a pursuit: the pursuit carries the title verbatim, so
   *  the playlist row and the pursuit are indistinguishable by name. */
  const BG3_MEDIA = {
    id: "media:9",
    kind: "game",
    title: "Baldur's Gate III",
    watchedEpisodes: [],
    addedAt: "2026-08-01T00:00:00.000Z",
  };
  const BG3_PURSUIT = {
    id: "pursuit:9",
    title: "Baldur's Gate III",
    status: "active",
    mediaId: "media:9",
    progress: { unit: "hours", current: 12 },
  };
  const promoted = (over: object = {}) =>
    api({
      getPursuits: async () => [BG3_PURSUIT],
      getProjects: async () => [],
      getTrackedMedia: async () => [BG3_MEDIA],
      ...over,
    });

  it("resolves the carousel's own fallback instead of looping on it", async () => {
    // `/progress target:Baldur's Gate III` is the textFallback the "Log hours"
    // button prints. With both rows listed, `matchByName` held two exact hits,
    // answered `many`, and opened a picker whose every row fell back to THIS
    // command — a door that never lands, at the tier where it is the only door.
    const reply = await run(promoted(), { target: "Baldur's Gate III" });
    expect(reply.choices).toBeUndefined();
    expect(reply.form).toBeDefined();
    // And it asks in the unit the thing is actually counted in.
    expect(reply.form?.fields[0].label).toContain("hours");
  });

  it("keeps the pursuit for a game, which is the row that owns hours", async () => {
    const reply = await run(promoted(), {});
    const labels = reply.choices?.options.map((o) => o.label) ?? [];
    expect(labels).toEqual(["Baldur's Gate III"]);
    expect(reply.choices?.options[0].action).toMatchObject({
      subject: "pursuit",
      id: "pursuit:9",
    });
  });

  // ── The other half: an EPISODIC title, where the media row owns the unit ──
  //
  // Every fixture above uses a game, which is why preferring the pursuit
  // unconditionally read as correct. On a promoted anime it inverts: the API
  // mirrors media → pursuit and never back, so an amount logged into the
  // pursuit leaves `watchedEpisodes` untouched and the card, the badge and
  // `+1 ep` all keep reading the old number.
  const FRIEREN_MEDIA = {
    id: "media:1",
    kind: "anime",
    title: "Frieren",
    watchedEpisodes: [1, 2, 3],
    meta: { episodes: 28 },
    addedAt: "2026-08-01T00:00:00.000Z",
  };
  const FRIEREN_PURSUIT = {
    id: "pursuit:1",
    title: "Frieren",
    status: "active",
    mediaId: "media:1",
    progress: { unit: "episodes", current: 3, total: 28 },
  };
  const promotedSeries = (over: object = {}) =>
    api({
      getPursuits: async () => [FRIEREN_PURSUIT],
      getProjects: async () => [],
      getTrackedMedia: async () => [FRIEREN_MEDIA],
      ...over,
    });

  it("keeps the MEDIA row for a promoted series, not its pursuit", async () => {
    const reply = await run(promotedSeries(), {});
    const labels = reply.choices?.options.map((o) => o.label) ?? [];
    // Still exactly one target, so the picker loop stays closed…
    expect(labels).toEqual(["Frieren"]);
    // …but it is the row that owns `watchedEpisodes`.
    expect(reply.choices?.options[0].action).toMatchObject({
      subject: "media",
      id: "media:1",
    });
  });

  it("lands a logged amount in watchedEpisodes, where everything else reads it", async () => {
    // The measured regression, pinned: this used to log a pursuit delta and
    // leave the playlist row at [1,2,3] — the card still reading "3 of 28" and
    // `+1 ep` still offering episode 4.
    const updateTrackedMedia = vi.fn(async () => FRIEREN_MEDIA);
    const logPursuitProgress = vi.fn();
    await run(promotedSeries({ updateTrackedMedia, logPursuitProgress }), {
      target: "Frieren",
      amount: 3,
    });
    expect(updateTrackedMedia).toHaveBeenCalledWith("media:1", {
      watchedEpisodes: [1, 2, 3, 4, 5, 6],
      captureDay: "2026-08-11",
    });
    expect(logPursuitProgress).not.toHaveBeenCalled();
  });

  it("asks in episodes, the unit that row is actually counted in", async () => {
    const reply = await run(promotedSeries(), { target: "Frieren" });
    expect(reply.choices).toBeUndefined();
    expect(reply.form?.fields[0].label).toContain("episodes");
  });

  it("keeps a finished series' pursuit, since its playlist row is not listed", async () => {
    // A completed row is skipped below, so suppressing its pursuit too would
    // leave the title with no target at all.
    const reply = await run(
      promotedSeries({
        getTrackedMedia: async () => [
          { ...FRIEREN_MEDIA, completedAt: "2026-08-01T00:00:00.000Z" },
        ],
      }),
      {},
    );
    const labels = reply.choices?.options.map((o) => o.label) ?? [];
    expect(labels).toEqual(["Frieren"]);
    expect(reply.choices?.options[0].action).toMatchObject({
      subject: "pursuit",
    });
  });

  it("still lists a playlist row whose pursuit is shelved", async () => {
    // Shelved means "not taking logs today", and the media row is then the only
    // door left — dropping it would remove the target entirely.
    const reply = await run(
      promoted({
        getPursuits: async () => [{ ...BG3_PURSUIT, status: "shelved" }],
      }),
      {},
    );
    const labels = reply.choices?.options.map((o) => o.label) ?? [];
    expect(labels).toEqual(["Baldur's Gate III"]);
    expect(reply.choices?.options[0].action).toMatchObject({
      subject: "media",
    });
  });

  it("leaves an unpromoted playlist row exactly where it was", async () => {
    const reply = await run(api(), {});
    const labels = reply.choices?.options.map((o) => o.label) ?? [];
    expect(labels).toEqual(["Learn Rust", "Thesis: Chapter 2", "Frieren"]);
  });
});
