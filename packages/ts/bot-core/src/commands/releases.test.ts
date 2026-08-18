// `/releases` — the split, the join, and the one number it refuses to compute.
//
// The join is the interesting half: a release names a provider and an external
// id, a tracked row names the same pair, and the door on an aired episode only
// exists because those two meet. A test that never checks the join would pass
// against a command that silently offered nothing.

import { describe, expect, it, vi } from "vitest";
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

/** Every card the reply carries, in order — the rows of the list. */
function rowsOf(reply: Reply) {
  return [...(reply.card ? [reply.card] : []), ...(reply.cards ?? [])];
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
    // The heading says how the page splits; the rows are the cards below it,
    // ordered aired-then-coming, and each names its own side.
    expect(reply.text).toContain("1 out now · 1 coming up");
    const fields = rowsOf(reply).map((c) => c.fields?.[0]);
    expect(fields[0]?.label).toBe("Out");
    expect(fields[0]?.value).toContain("Ep 5");
    expect(fields[1]?.label).toBe("Due");
    expect(fields[1]?.value).toContain("Ep 6");
  });

  // The seam underneath the test above. The window is cut from
  // `ctx.zone.today()`, so the aired/coming split has to be read off the same
  // clock — it used to be read off `Date.now()`, which agreed with the fixture
  // only for as long as the wall clock happened to sit between the two rows.
  // Pinning the host to either side of both proves the split ignores it: a
  // split reading the host puts both rows under one heading in each run, and
  // the two runs disagree with each other.
  it("splits on the person's clock, not the host's", async () => {
    const rows = [
      release({ externalId: "e", label: "Ep 5" }),
      release({
        externalId: "f",
        label: "Ep 6",
        releaseAt: "2026-08-17T12:00:00.000Z",
      }),
    ];
    const tracked = [
      media({ id: "media:1", externalId: "e" }),
      media({ id: "media:2", externalId: "f" }),
    ];
    vi.useFakeTimers();
    try {
      for (const host of ["2019-02-03T01:00:00.000Z", "2031-03-04T22:15:00Z"]) {
        vi.setSystemTime(new Date(host));
        const reply = await run(rows, tracked);
        expect(reply.text, `host at ${host}`).toContain(
          "1 out now · 1 coming up",
        );
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps `text` a heading, so no release is said twice", async () => {
    // The wall this command was written to avoid. `text` used to carry the full
    // grouped list AND a card re-said every row, so a rich surface said each
    // release twice — and the text tier said it three times, because `degrade`
    // folds every card back into those same words.
    //
    // The property, stated exactly: `role: "entry"` means `text` is the heading
    // OVER the list, so it may not name a row. Two releases of one title make
    // that sharp — a heading naming either would be the list leaking upward.
    const reply = await run(
      [
        release({ label: "Ep 5", releaseAt: "2026-08-09T12:00:00.000Z" }),
        release({ label: "Ep 6", releaseAt: "2026-08-10T12:00:00.000Z" }),
      ],
      [media()],
    );
    expect(reply.text).not.toContain("Frieren");
    expect(reply.text).not.toContain("Ep 5");
    expect(reply.text).not.toContain("Ep 6");

    // And once folded, each row's own words appear exactly once. The TITLE
    // legitimately recurs — the picker names it and so does its runnable
    // command — so the label is what distinguishes a row from its doors.
    const folded = degrade(reply, TEXT_CAPS);
    expect(folded.text.split("Ep 5").length - 1).toBe(1);
    expect(folded.text.split("Ep 6").length - 1).toBe(1);
  });

  it("never names a stretch that begins after the window does", async () => {
    // ── Asserts the CLAIM, not the absence of a previous wording ────────────
    //
    // The window runs from `today − back` at midnight, so **today is inside it
    // whatever either bound is**. A heading therefore has to name the window's
    // starting edge, which is on or before today — otherwise it contradicts
    // the "N out now" line directly beneath it.
    //
    // An earlier guard here asserted `not.toMatch(/\b1 days?\b/)`, which was
    // shaped to catch the string it had just replaced. "Your playlist —
    // tomorrow." sailed through it while naming a stretch that starts the day
    // AFTER the one being counted. This checks the property instead: every
    // heading names its start edge, as "today", "yesterday", or "the last N".
    const START_EDGE = /\btoday\b|\byesterday\b|\bthe last\b/;
    for (const [back, ahead] of [
      [0, 0],
      [0, 1],
      [0, 14],
      [1, 0],
      [1, 1],
      [1, 14],
      [7, 0],
      [7, 1],
      [7, 14],
      [30, 30],
    ]) {
      const reply = await run([release()], [media()], { back, ahead });
      const heading = reply.text.split("\n")[0];
      expect(heading, `back:${back} ahead:${ahead}`).toMatch(START_EDGE);
      // And the arithmetic never shows through either edge.
      expect(heading, `back:${back} ahead:${ahead}`).not.toMatch(
        /\b[01] days?\b/,
      );
    }
  });

  it("names both edges of the window, each pointing its own way", async () => {
    // The property above is one-sided BY NAME — `START_EDGE` is "today",
    // "yesterday" or "the last N", so a heading keeps matching it no matter what
    // the FUTURE side says. Turning `the next ${ahead} days` into `the last`
    // left the whole suite green: "the last 7 days and the last 14 days" still
    // starts on a past edge, and nothing else read the sentence.
    //
    // Both sides therefore need the mapping pinned, not just the start. A table
    // rather than a second regex, because the two edges share one line and no
    // pattern over the whole heading can tell which side a word belongs to —
    // that ambiguity is precisely what let the defect through.
    for (const [back, ahead, heading] of [
      [0, 0, "Your playlist — today."],
      [0, 1, "Your playlist — today and tomorrow."],
      [0, 14, "Your playlist — today and the next 14 days."],
      [1, 0, "Your playlist — since yesterday."],
      [1, 1, "Your playlist — since yesterday and tomorrow."],
      [1, 14, "Your playlist — since yesterday and the next 14 days."],
      [7, 0, "Your playlist — the last 7 days."],
      [7, 1, "Your playlist — the last 7 days and tomorrow."],
      [7, 14, "Your playlist — the last 7 days and the next 14 days."],
    ] as const) {
      const reply = await run([release()], [media()], { back, ahead });
      expect(reply.text.split("\n")[0], `back:${back} ahead:${ahead}`).toBe(
        heading,
      );
    }
  });

  it("agrees with the lines beneath it about today", async () => {
    // The exact reported reply: a bare "tomorrow." heading over a release that
    // was already out, with "1 out now" under it and "out today" under that —
    // one window described three ways, two of them excluding the day the third
    // was about.
    const reply = await run(
      [release({ releaseAt: "2026-08-11T00:30:00.000Z" })],
      [media({ completedAt: "2026-08-01T00:00:00.000Z" })],
      { back: 0, ahead: 1 },
    );
    const lines = reply.text.split("\n");
    expect(lines[0]).toBe("Your playlist — today and tomorrow.");
    expect(lines).toContain("1 out now");
    expect(lines.find((l) => l.includes("caught up"))).toContain("today");
  });

  it("counts the whole window, not the page it is showing", async () => {
    // Eight aired and three coming, six to a page. A heading that counted the
    // slice read "6 out now" over page one and "2 out now · 3 coming up" over
    // page two — describing the cards below it as though they were the answer,
    // on the one command whose shape rests on the set being the answer.
    const releases = [
      ...Array.from({ length: 8 }, (_, i) =>
        release({
          externalId: `a${i}`,
          releaseAt: `2026-08-${String(10 - i).padStart(2, "0")}T12:00:00.000Z`,
        }),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        release({
          externalId: `c${i}`,
          releaseAt: `2026-08-${String(15 + i)}T12:00:00.000Z`,
        }),
      ),
    ];
    const tracked = [
      ...Array.from({ length: 8 }, (_, i) =>
        media({ id: `media:a${i}`, externalId: `a${i}` }),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        media({ id: `media:c${i}`, externalId: `c${i}` }),
      ),
    ];
    for (const page of [1, 2]) {
      const reply = await run(releases, tracked, { page });
      expect(reply.text, `page ${page}`).toContain("8 out now · 3 coming up");
    }
  });

  it("never lets the arithmetic show through a one-day bound", async () => {
    // "the last 1 day" is the shape this file's own comments call the
    // arithmetic showing through the sentence, and "the last 7 days and the
    // next 1" is the same defect on the other side — the elided unit made
    // "the last 1 day and the next 14" read as fourteen day.
    const finished = [media({ completedAt: "2026-08-01T00:00:00.000Z" })];
    for (const [back, ahead] of [
      [1, 14],
      [7, 1],
      [1, 1],
      [1, 0],
      [0, 1],
    ]) {
      const reply = await run([release()], finished, { back, ahead });
      expect(reply.text, `back:${back} ahead:${ahead}`).not.toMatch(
        /\b1 days?\b/,
      );
    }
  });

  it("names a one-day lookback the same way in both sentences", async () => {
    // The header and the caught-up claim describe the same stretch three lines
    // apart. Saying "the last 1 day" in one and "since yesterday" in the other
    // is one window named two ways.
    const reply = await run(
      [release()],
      [media({ completedAt: "2026-08-01T00:00:00.000Z" })],
      { back: 1 },
    );
    const lines = reply.text.split("\n");
    expect(lines[0]).toContain("since yesterday");
    expect(lines.find((l) => l.includes("caught up"))).toContain(
      "since yesterday",
    );
  });

  it("reports on the sides of the window somebody actually asked about", async () => {
    // `none` is the WHOLE reply when nothing lands in the window, so the
    // header's care about naming the right stretch never reaches the person —
    // and nothing tested any of its four branches. Telling somebody who asked
    // for `ahead: 0` that "nothing's due just yet" reports on a future they did
    // not ask about, which is the defect its own docstring names.
    //
    // Tracked rows with no releases in the window is the way in: the join finds
    // nothing, so the command answers with this line and nothing else.
    for (const [back, ahead, text] of [
      [
        7,
        14,
        "Nothing out of your playlist landed in that stretch, and nothing's due just yet.",
      ],
      [7, 0, "Nothing out of your playlist landed in that stretch."],
      [0, 14, "Nothing out of your playlist is due just yet."],
      [0, 0, "Nothing out of your playlist today."],
    ] as const) {
      const reply = await run([], [media()], { back, ahead });
      expect(reply.text, `back:${back} ahead:${ahead}`).toBe(text);
    }
  });

  it("says nothing about a side of the split that is empty", async () => {
    const reply = await run([release()], [media()]);
    expect(reply.text).toContain("1 out now");
    // "0 coming up" is a count of nothing presented as news.
    expect(reply.text).not.toContain("coming up");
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

  it("never says 'caught up' about a thing nobody has finished", async () => {
    // "No doors on this page" is NOT the same condition. A game that landed
    // yesterday and was never opened draws no door either — it is not episodic,
    // so there is no `+1` to offer — and claiming the person is caught up on it
    // is the one thing this command's header spends a paragraph refusing to
    // claim, made in words.
    const unopenedGame = await run(
      [release({ kind: "game", title: "Baldur's Gate III" })],
      [media({ kind: "game", title: "Baldur's Gate III" })],
    );
    expect(unopenedGame.choices).toBeUndefined();
    expect(unopenedGame.text).not.toContain("caught up");

    // Actually finished, so it is true and worth saying.
    const finished = await run(
      [release()],
      [media({ completedAt: "2026-08-01T00:00:00.000Z" })],
    );
    expect(finished.text).toContain("caught up");
  });

  it("names the stretch it looked at, because the window is not everything", async () => {
    // Unqualified, `/releases back:3` told somebody with a month of unwatched
    // episodes they were caught up on everything that had landed. False
    // comfort is a truth defect, not a tone one — and `none()` and `header()`
    // in the same block already branch precisely to avoid it.
    const narrow = await run(
      [release()],
      [media({ completedAt: "2026-08-01T00:00:00.000Z" })],
      { back: 3 },
    );
    // Read off the claim's OWN line, for the same reason the `back: 0` case
    // below does. `toContain` over the whole reply matched the HEADER, which
    // says "the last 3 days" about this window three lines up — so the claim's
    // own direction could invert to "from the next 3 days" and this still
    // passed. `back >= 2` is the default path (`DEFAULT_BACK` is 7), and it was
    // the one branch of the three this block did not pin.
    const narrowClaim = narrow.text
      .split("\n")
      .find((l) => l.includes("caught up"));
    expect(narrowClaim).toBe(
      "You're caught up on everything from the last 3 days.",
    );
    expect(narrow.text).not.toContain("everything that's landed");

    // A window with no past at all cannot claim days it never looked at. Read
    // off the claim's own line — the HEADER legitimately says "days" about the
    // window ahead, which is a different sentence about a different stretch.
    const todayOnly = await run(
      [release({ releaseAt: "2026-08-11T00:30:00.000Z" })],
      [media({ completedAt: "2026-08-01T00:00:00.000Z" })],
      { back: 0 },
    );
    const claim = todayOnly.text
      .split("\n")
      .find((l) => l.includes("caught up"));
    expect(claim).toBe("You're caught up on everything out today.");
  });

  it("will not claim it from a page while an unopened title sits on another", async () => {
    // Eight aired rows over two pages. The last two are finished; the first is
    // not. Asked of the PAGE, page two asserts "you're caught up on everything
    // that's landed" — the word is "everything", so it has to have looked at
    // everything.
    const releases = Array.from({ length: 8 }, (_, i) =>
      release({
        externalId: `e${i}`,
        label: `Ep ${i}`,
        // Descending, so index 0 is the newest and lands on page one.
        releaseAt: `2026-08-${String(10 - i).padStart(2, "0")}T12:00:00.000Z`,
      }),
    );
    const tracked = Array.from({ length: 8 }, (_, i) =>
      media({
        id: `media:${i}`,
        externalId: `e${i}`,
        title: `Show ${i}`,
        // Everything finished EXCEPT the newest, which sits on page one.
        ...(i === 0 ? {} : { completedAt: "2026-08-01T00:00:00.000Z" }),
      }),
    );
    const pageTwo = await run(releases, tracked, { page: 2 });
    expect(pageTwo.text).not.toContain("caught up");
    const pageOne = await run(releases, tracked, { page: 1 });
    expect(pageOne.text).not.toContain("caught up");
  });

  it("will not claim it about a row it could not resolve", async () => {
    // No tracked row behind the release means no answer to "is it finished",
    // and an unanswerable question is not a yes.
    const reply = await run(
      [release({ externalId: "orphan" })],
      [media({ externalId: "different" })],
    );
    expect(reply.text).not.toContain("caught up");
  });

  it("offers one door per title, however many episodes landed", async () => {
    const reply = await run(
      [
        release({ label: "Ep 5", releaseAt: "2026-08-09T12:00:00.000Z" }),
        release({ label: "Ep 6", releaseAt: "2026-08-10T12:00:00.000Z" }),
      ],
      [media()],
    );
    // Two rows worth reading, one thing to do.
    const values = rowsOf(reply).map((c) => c.fields?.[0]?.value ?? "");
    expect(values.some((v) => v.includes("Ep 5"))).toBe(true);
    expect(values.some((v) => v.includes("Ep 6"))).toBe(true);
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
    expect(rowsOf(reply)[0]?.title).toBe("Frieren");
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
