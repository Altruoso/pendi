// `/releases` — the split, the join, and the one number it refuses to compute.
//
// The join is the interesting half: a release names a provider and an external
// id, a tracked row names the same pair, and the door on an aired episode only
// exists because those two meet. A test that never checks the join would pass
// against a command that silently offered nothing.

import { describe, expect, it } from "vitest";
import type { MediaRelease, TrackedMedia } from "@pendi/types";
import { pageCursorBudget } from "../actions/codec";
import { CONSERVATIVE_LIMITS, DISCORD_LIMITS } from "../limits";
import { degrade } from "../replies";
import type { Reply, ReplyCapabilities } from "../replies";
import { fakeClient, fakeCtx, RICH_CAPS, TEXT_CAPS } from "../testing/fakes";
import { dispatchCommand } from "./index";
import { cursorFor, parseReleasesCursor } from "./releases.command";

const CARD_CAPS: ReplyCapabilities = {
  ...RICH_CAPS,
  maxButtons: DISCORD_LIMITS.buttons,
  limits: DISCORD_LIMITS,
};

/** The fixture person's "now" is 2026-08-11 10:00 in Kolkata — 04:30 UTC. */
function release(over: Partial<MediaRelease> = {}): MediaRelease {
  return {
    provider: "p",
    externalId: "e",
    kind: "anime",
    title: "Frieren",
    label: "Ep 5",
    releaseAt: "2026-08-10T12:00:00.000Z",
    ...over,
  } as MediaRelease;
}

function media(over: Partial<TrackedMedia> = {}): TrackedMedia {
  return {
    id: "media:1",
    kind: "anime",
    provider: "p",
    externalId: "e",
    title: "Frieren",
    watchedEpisodes: [1, 2],
    addedAt: "2026-08-01T00:00:00.000Z",
    ...over,
  } as TrackedMedia;
}

function run(
  releases: MediaRelease[],
  tracked: TrackedMedia[],
  args: Record<string, unknown> = {},
  caps: ReplyCapabilities = CARD_CAPS,
): Promise<Reply> {
  return dispatchCommand(
    fakeCtx({
      caps,
      api: fakeClient({
        getReleases: async () => releases,
        getTrackedMedia: async () => tracked,
      } as never),
    }),
    "releases",
    undefined,
    args,
  );
}

describe("the aired / coming split", () => {
  it("puts each release on the side of now it belongs", async () => {
    const reply = await run(
      [
        release({
          externalId: "e",
          label: "Ep 5",
          releaseAt: "2026-08-10T12:00:00.000Z",
        }),
        release({
          externalId: "f",
          label: "Ep 6",
          releaseAt: "2026-08-17T12:00:00.000Z",
        }),
      ],
      [
        media({ id: "media:1", externalId: "e" }),
        media({ id: "media:2", externalId: "f" }),
      ],
    );
    expect(reply.text).toContain("Out now");
    expect(reply.text).toContain("Coming up");
    expect(reply.text.indexOf("Ep 5")).toBeLessThan(reply.text.indexOf("Ep 6"));
  });

  it("says the window without producing 'the last 0 days'", async () => {
    // Both bounds may legitimately be zero, which is exactly the input a single
    // template gets wrong.
    const backOnly = await run([release()], [media()], { back: 7, ahead: 0 });
    expect(backOnly.text).toContain("the last 7 days.");
    const aheadOnly = await run([release()], [media()], { back: 0, ahead: 14 });
    expect(aheadOnly.text).toContain("the next 14 days.");
    const todayOnly = await run([release()], [media()], { back: 0, ahead: 0 });
    expect(todayOnly.text).toContain("today.");
    for (const r of [backOnly, aheadOnly, todayOnly]) {
      expect(r.text).not.toContain("0 days");
    }
  });

  it("draws no heading for a group with nothing in it", async () => {
    const reply = await run([release()], [media()]);
    expect(reply.text).toContain("Out now");
    expect(reply.text).not.toContain("Coming up");
  });

  it("asks the API for the person's OWN midnight, not the host's day", async () => {
    let asked: [string, string] | null = null;
    await dispatchCommand(
      fakeCtx({
        api: fakeClient({
          getReleases: async (from: string, to: string) => {
            asked = [from, to];
            return [];
          },
          getTrackedMedia: async () => [media()],
        } as never),
      }),
      "releases",
      undefined,
      { back: 1, ahead: 1 },
    );
    // Kolkata is UTC+5:30, so local midnight on the 10th is 18:30 UTC on the
    // 9th. A bare date would have asked for the UTC day and called it theirs.
    expect(asked).toEqual([
      "2026-08-09T18:30:00.000Z",
      "2026-08-12T18:29:00.000Z",
    ]);
  });
});

describe("the join onto tracked rows", () => {
  it("offers the playlist's own +1 ep on an aired, unfinished title", async () => {
    const reply = await run([release()], [media()]);
    expect(reply.choices?.options[0].action).toEqual({
      kind: "playlist.ep",
      mediaId: "media:1",
    });
    // The same write the carousel makes, reachable by typing too.
    expect(reply.choices?.options[0].textFallback).toBe("/playlist ep Frieren");
  });

  it("names the episode the row will advance to, not the one that aired", async () => {
    // The label says 5; the row has 1 and 2 marked, so `+1` means 3. The bot
    // never claims those are the same number — see the file header.
    const reply = await run([release({ label: "Ep 5" })], [media()]);
    expect(reply.choices?.options[0].description).toBe("Next episode 3");
  });

  it("offers nothing for a finished title, and says why the picker is empty", async () => {
    const reply = await run(
      [release()],
      [media({ completedAt: "2026-08-01T00:00:00.000Z" })],
    );
    expect(reply.choices).toBeUndefined();
    expect(reply.text).toContain("caught up");
  });

  it("offers nothing on a title counted in time rather than episodes", async () => {
    // A game has no episode to add — the same fork `itemVerb` turns on.
    const reply = await run(
      [release({ kind: "game", title: "Baldur's Gate III" })],
      [media({ kind: "game", title: "Baldur's Gate III" })],
    );
    expect(reply.choices).toBeUndefined();
  });

  it("offers one door per title, however many episodes landed", async () => {
    const reply = await run(
      [
        release({ label: "Ep 5", releaseAt: "2026-08-09T12:00:00.000Z" }),
        release({ label: "Ep 6", releaseAt: "2026-08-10T12:00:00.000Z" }),
      ],
      [media()],
    );
    // Two lines worth reading, one thing to do.
    expect(reply.text).toContain("Ep 5");
    expect(reply.text).toContain("Ep 6");
    expect(reply.choices?.options).toHaveLength(1);
  });

  it("says the playlist is empty rather than that the fortnight was quiet", async () => {
    const reply = await run([], []);
    expect(reply.text).toContain("/playlist add");
  });
});

describe("paging", () => {
  it("pages rather than spilling, and its cursor survives the round trip", async () => {
    const many = Array.from({ length: 14 }, (_, i) =>
      release({ externalId: `e${i}`, label: `Ep ${i}` }),
    );
    const rows = Array.from({ length: 14 }, (_, i) =>
      media({ id: `media:${i}`, externalId: `e${i}`, title: `Show ${i}` }),
    );
    const reply = await run(many, rows);
    expect(reply.paging?.pageCount).toBe(3);
    expect(parseReleasesCursor(reply.paging!.cursor.slice(3))).toEqual({
      back: 7,
      ahead: 14,
    });
  });

  it("lands on the last page rather than nothing when asked past the end", async () => {
    const reply = await run([release()], [media()], { page: 99 });
    // One row is one page, so paging is dropped entirely and the page shown is
    // the only one there is.
    expect(reply.paging).toBeUndefined();
    expect(reply.text).toContain("Frieren");
  });

  it("keeps the whole cursor grammar inside the inline budget", async () => {
    // Measured off the generator rather than re-spelled, so a wider bound
    // cannot quietly push a page button into the pending store's TTL.
    const longest = cursorFor({ back: 30, ahead: 30 });
    expect(longest.length).toBeLessThanOrEqual(
      pageCursorBudget(CONSERVATIVE_LIMITS.actionIdChars),
    );
  });

  it("refuses a cursor outside the bounds the arguments allow", () => {
    expect(parseReleasesCursor("7:14")).toEqual({ back: 7, ahead: 14 });
    expect(parseReleasesCursor("7:9999")).toBeNull();
    expect(parseReleasesCursor("nonsense")).toBeNull();
    expect(parseReleasesCursor("")).toBeNull();
  });
});

describe("the text tier", () => {
  it("loses the pictures and keeps every line and every door", async () => {
    const reply = await run([release()], [media()], {}, TEXT_CAPS);
    const folded = degrade(reply, TEXT_CAPS);
    expect(folded.choices).toBeUndefined();
    expect(folded.text).toContain("Frieren");
    expect(folded.text).toContain("Ep 5");
    expect(folded.text).toContain("/playlist ep Frieren");
  });
});
