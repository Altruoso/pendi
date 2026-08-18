import { describe, expect, it } from "vitest";
import { BUTTON_CAPS, RICH_CAPS, TEXT_CAPS } from "./testing/fakes";
import { decodeAction, encodeAction } from "./actions/codec";
import {
  cardToLines,
  degrade,
  PAGE_CONTROL_SLOTS,
  replyCards,
  type BotCard,
  type Reply,
  type ReplyCapabilities,
} from "./replies";
import { CONSERVATIVE_LIMITS, DISCORD_LIMITS } from "./limits";

/** A reply using every enrichment at once, so each tier's folding is exercised
 *  against the same input. */
function rich(): Reply {
  return {
    text: "Here's what I found.",
    card: {
      title: "Water",
      subtitle: "today",
      fields: [
        { label: "Count", value: "3" },
        { label: "Unit", value: "glasses" },
      ],
    },
    actions: [
      {
        label: "+1",
        style: "secondary",
        action: { kind: "tracker.log", trackerId: "t:1", delta: 1 },
        textFallback: "/track log water",
      },
    ],
    choices: {
      placeholder: "Pick a tracker",
      options: [
        {
          label: "Water",
          description: "glasses",
          action: { kind: "tracker.log", trackerId: "t:1", delta: 1 },
          textFallback: "/track log water",
        },
        {
          label: "Steps",
          action: { kind: "tracker.log", trackerId: "t:2", delta: 1 },
          textFallback: "/track log steps",
        },
      ],
    },
    form: {
      title: "Log progress",
      fields: [
        { key: "amount", label: "How much", kind: "number", required: true },
        { key: "note", label: "Note", kind: "text", required: false },
      ],
    },
  };
}

describe("degrade", () => {
  it("leaves a rich platform's reply alone", () => {
    const out = degrade(rich(), RICH_CAPS);
    expect(out.card).toBeDefined();
    expect(out.choices).toBeDefined();
    expect(out.form).toBeDefined();
    expect(out.actions).toHaveLength(1);
  });

  it("folds selects and forms at the buttons tier, keeping card and buttons", () => {
    const out = degrade(rich(), BUTTON_CAPS);
    expect(out.choices).toBeUndefined();
    expect(out.form).toBeUndefined();
    // A platform with buttons can still draw a card and the buttons themselves.
    expect(out.card).toBeDefined();
    expect(out.actions).toHaveLength(1);
    // The folded select became something a person can act on.
    expect(out.text).toContain("1. Water");
    expect(out.text).toContain("/track log water");
    expect(out.text).toContain("2. Steps");
    // The form became the ask, in words.
    expect(out.text).toContain("How much");
  });

  it("folds everything to text at the text tier", () => {
    const out = degrade(rich(), TEXT_CAPS);
    expect(out.card).toBeUndefined();
    expect(out.choices).toBeUndefined();
    expect(out.form).toBeUndefined();
    expect(out.actions).toBeUndefined();
    // The card's content survived as lines.
    expect(out.text).toContain("Water");
    expect(out.text).toContain("Count: 3");
    // Every button's textFallback survived — the whole point of the tier.
    expect(out.text).toContain("→ /track log water");
  });

  it("carries every textFallback down to the poorest tier", () => {
    // The property that matters: nothing actionable is lost on the way down.
    const source = rich();
    const out = degrade(source, TEXT_CAPS);
    for (const btn of source.actions ?? []) {
      expect(out.text).toContain(btn.textFallback);
    }
    for (const opt of source.choices?.options ?? []) {
      if (opt.textFallback) expect(out.text).toContain(opt.textFallback);
    }
  });

  it("moves overflowing buttons into follow-ups rather than dropping them", () => {
    const many: Reply = {
      text: "Your to-dos:",
      actions: Array.from({ length: 8 }, (_, i) => ({
        label: `Done ${i}`,
        style: "secondary" as const,
        action: { kind: "todo.done" as const, todoId: `todo:${i}` },
        textFallback: `/todo done ${i}`,
      })),
    };
    const out = degrade(many, BUTTON_CAPS); // maxButtons: 3

    expect(out.actions).toHaveLength(3);
    const overflowed = (out.followUps ?? []).flatMap((r) => r.actions ?? []);
    expect(overflowed).toHaveLength(5);
    // Every original button is still reachable somewhere.
    const all = [...(out.actions ?? []), ...overflowed].map((b) => b.label);
    expect(all).toEqual(many.actions?.map((b) => b.label));
  });

  it("gives overflow follow-ups the parent's audience", () => {
    const many: Reply = {
      text: "x",
      audience: "channel",
      actions: Array.from({ length: 5 }, (_, i) => ({
        label: `b${i}`,
        style: "secondary" as const,
        action: { kind: "todo.done" as const, todoId: `t:${i}` },
        textFallback: `f${i}`,
      })),
    };
    const out = degrade(many, BUTTON_CAPS);
    for (const f of out.followUps ?? []) expect(f.audience).toBe("channel");
  });

  it("degrades nested follow-ups too", () => {
    const nested: Reply = {
      text: "top",
      followUps: [
        {
          text: "nested",
          card: { title: "Card", fields: [{ label: "A", value: "1" }] },
        },
      ],
    };
    const out = degrade(nested, TEXT_CAPS);
    expect(out.followUps?.[0].card).toBeUndefined();
    expect(out.followUps?.[0].text).toContain("A: 1");
  });

  it("is idempotent — folding twice changes nothing", () => {
    const once = degrade(rich(), TEXT_CAPS);
    const twice = degrade(once, TEXT_CAPS);
    expect(twice).toEqual(once);
  });

  it("clamps a card to the ADAPTER's field cap, not to a number we invented", () => {
    const wide: Reply = {
      text: "x",
      card: {
        title: "t",
        fields: Array.from({ length: 40 }, (_, i) => ({
          label: `l${i}`,
          value: `v${i}`,
        })),
      },
    };
    // Discord's real embed cap.
    expect(
      degrade(wide, { ...RICH_CAPS, limits: DISCORD_LIMITS }).card?.fields,
    ).toHaveLength(25);
    // A platform that says four gets four — the core has no opinion.
    expect(
      degrade(wide, { ...RICH_CAPS, limits: { cardFields: 4 } }).card?.fields,
    ).toHaveLength(4);
  });

  it("clamps buttons to maxButtons — where an adapter's composition sums live", () => {
    // Every PlatformLimits value is the RAW platform maximum for that one thing
    // alone; the core composes nothing. "A select occupies one of Discord's
    // five rows, so twenty buttons fit beside it" is the adapter's subtraction,
    // and `maxButtons` is where the answer goes.
    const many: Reply = {
      text: "x",
      actions: Array.from({ length: 22 }, (_, i) => ({
        label: `b${i}`,
        style: "secondary" as const,
        action: { kind: "todo.done" as const, todoId: `t:${i}` },
        textFallback: `/todo done ${i}`,
      })),
    };
    const out = degrade(many, {
      ...RICH_CAPS,
      maxButtons: 20,
      limits: DISCORD_LIMITS,
    });
    expect(out.actions).toHaveLength(20);
    // The other two ride along rather than being dropped.
    expect((out.followUps ?? []).flatMap((r) => r.actions ?? [])).toHaveLength(
      2,
    );
  });

  it("falls back to the platform's own button ceiling before the conservative one", () => {
    // Omitting maxButtons while supplying limits used to reach straight past
    // them to CONSERVATIVE, which made PlatformLimits.buttons dead.
    const many: Reply = {
      text: "x",
      actions: Array.from({ length: 30 }, (_, i) => ({
        label: `b${i}`,
        style: "secondary" as const,
        action: { kind: "todo.done" as const, todoId: `t:${i}` },
        textFallback: `/todo done ${i}`,
      })),
    };
    // `maxButtons` is optional, so this is just a legal caps object now — no
    // cast needed, which is the point: the fallback is type-REACHABLE.
    const caps: ReplyCapabilities = {
      tier: "rich",
      ephemeral: true,
      edits: true,
      limits: DISCORD_LIMITS,
    };
    expect(degrade(many, caps).actions).toHaveLength(DISCORD_LIMITS.buttons);
  });

  it("falls back to the conservative limits when an adapter supplies none", () => {
    const wide: Reply = {
      text: "x",
      card: {
        title: "t",
        fields: Array.from({ length: 40 }, (_, i) => ({
          label: `l${i}`,
          value: `v${i}`,
        })),
      },
    };
    expect(degrade(wide, RICH_CAPS).card?.fields).toHaveLength(
      CONSERVATIVE_LIMITS.cardFields,
    );
  });

  it("clamps labels and descriptions to the platform's own budgets", () => {
    const long: Reply = {
      text: "x",
      actions: [
        {
          label: "L".repeat(200),
          style: "secondary",
          action: { kind: "todo.done", todoId: "t:1" },
          textFallback: "/todo done x",
        },
      ],
      choices: {
        placeholder: "p",
        options: [
          {
            label: "O".repeat(200),
            description: "D".repeat(300),
            action: { kind: "todo.done", todoId: "t:2" },
          },
        ],
      },
    };
    const out = degrade(long, { ...RICH_CAPS, limits: DISCORD_LIMITS });
    expect(out.actions?.[0].label.length).toBeLessThanOrEqual(
      DISCORD_LIMITS.labelChars,
    );
    expect(out.choices?.options[0].label.length).toBeLessThanOrEqual(
      DISCORD_LIMITS.labelChars,
    );
    expect(out.choices?.options[0].description?.length).toBeLessThanOrEqual(
      DISCORD_LIMITS.descriptionChars,
    );
  });

  describe("nonsensical caps cannot hang or crash it", () => {
    const withButtons: Reply = {
      text: "x",
      actions: Array.from({ length: 4 }, (_, i) => ({
        label: `b${i}`,
        style: "secondary" as const,
        action: { kind: "todo.done" as const, todoId: `t:${i}` },
        textFallback: `/todo done ${i}`,
      })),
    };

    // Every one of these used to be an infinite loop or a silent drop. The
    // zero case exhausted a 4GB heap in six seconds, from a value the README
    // itself handed an author.
    for (const maxButtons of [0, -1, 0.5, Number.NaN, undefined]) {
      it(`survives maxButtons: ${String(maxButtons)}`, () => {
        const out = degrade(withButtons, {
          ...BUTTON_CAPS,
          maxButtons: maxButtons as number,
        });
        // Nothing is lost: buttons it cannot draw become typed commands.
        if (!out.actions) {
          for (const b of withButtons.actions ?? []) {
            expect(out.text).toContain(b.textFallback);
          }
        }
      });
    }

    it("survives a zero or negative limit on every other cap", () => {
      const everything: Reply = {
        text: "x",
        card: { title: "t", fields: [{ label: "a", value: "1" }] },
        choices: {
          placeholder: "p",
          options: [
            {
              label: "o",
              action: { kind: "todo.done", todoId: "t:1" },
            },
          ],
        },
        form: {
          title: "f",
          fields: [{ key: "k", label: "l", kind: "text" }],
        },
      };
      expect(() =>
        degrade(everything, {
          ...RICH_CAPS,
          limits: {
            cardFields: 0,
            choiceOptions: -3,
            formFields: Number.NaN,
            labelChars: 0,
            descriptionChars: -1,
          },
        }),
      ).not.toThrow();
    });
  });
});

/** A card with everything a poster-bearing row carries. */
function poster(title: string): BotCard {
  return {
    title,
    subtitle: "2 of 8 episodes",
    url: `https://pendi.test/media/${title}`,
    image: {
      url: `https://img.test/${title}.jpg`,
      prominence: "inset",
      alt: `${title} poster`,
    },
  };
}

describe("card imagery", () => {
  it("keeps pictures and links on the card wherever cards are drawn", () => {
    // Above the text tier the card carries them and a platform that cannot draw
    // pictures ignores them. Nothing is folded, because a poster is not an
    // instruction — there is nothing to lose by not drawing it.
    const reply: Reply = { text: "Arcane", card: poster("Arcane") };
    for (const caps of [RICH_CAPS, BUTTON_CAPS]) {
      const out = degrade(reply, caps);
      expect(out.card?.image).toEqual(reply.card?.image);
      expect(out.card?.url).toBe(reply.card?.url);
    }
  });

  it("folds a picture to its address, labelled, at the text tier", () => {
    const out = degrade({ text: "Arcane", card: poster("Arcane") }, TEXT_CAPS);
    expect(out.card).toBeUndefined();
    // The link survives as somewhere to go…
    expect(out.text).toContain("https://pendi.test/media/Arcane");
    // …and the poster as a labelled address rather than a naked URL.
    expect(out.text).toContain("Arcane poster: https://img.test/Arcane.jpg");
  });

  it("prints a picture with no alt text as the bare URL", () => {
    const out = degrade(
      {
        text: "x",
        card: {
          title: "t",
          image: { url: "https://img.test/a.jpg", prominence: "hero" },
        },
      },
      TEXT_CAPS,
    );
    expect(out.text).toContain("https://img.test/a.jpg");
    // No stray separator from an absent label.
    expect(out.text).not.toContain(": https://img.test/a.jpg");
  });

  it("puts links after the card's substance, not between title and rows", () => {
    const lines = cardToLines({
      title: "Arcane",
      subtitle: "sub",
      fields: [{ label: "Kind", value: "tv" }],
      url: "https://pendi.test/x",
      image: { url: "https://img.test/x.jpg", prominence: "inset" },
    });
    expect(lines).toEqual([
      "Arcane",
      "sub",
      "Kind: tv",
      "https://pendi.test/x",
      "https://img.test/x.jpg",
    ]);
  });
});

describe("a card's role", () => {
  /** A playlist row without a poster — the case the renderer's old `inset`
   *  proxy read as "this card is the answer" and captioned with the heading. */
  const entry = (title: string): BotCard => ({
    title,
    role: "entry",
    fields: [{ label: "Kind", value: "tv" }],
  });

  it("means the answer when absent, and spelling that out changes nothing", () => {
    // The published contract: every card written before this field existed
    // folds exactly as it always did.
    const card: BotCard = { title: "Water", subtitle: "today" };
    const plain = degrade({ text: "Logged.", card }, TEXT_CAPS);
    expect(plain.text).toBe("Logged.\nWater\ntoday");
    expect(
      degrade({ text: "Logged.", card: { ...card, role: "answer" } }, TEXT_CAPS)
        .text,
    ).toBe(plain.text);
    expect(cardToLines(card)).toEqual(cardToLines({ ...card, role: "answer" }));
  });

  it("gives each entry a seam where a list folds to words", () => {
    // Without one the rows run together into a single paragraph, and nothing
    // says where the first title stops and the second starts.
    const out = degrade(
      {
        text: "In your playlist:",
        card: entry("Frieren"),
        cards: [entry("Dungeon Meshi")],
      },
      TEXT_CAPS,
    );
    expect(out.text).toBe(
      [
        "In your playlist:",
        "• Frieren",
        "Kind: tv",
        "• Dungeon Meshi",
        "Kind: tv",
      ].join("\n"),
    );
  });

  it("bullets the entry's title only, never its rows", () => {
    expect(cardToLines(entry("Frieren"))).toEqual(["• Frieren", "Kind: tv"]);
  });

  it("does not depend on the card having a picture", () => {
    // The whole defect this field replaces: `image.prominence === "inset"` was
    // a proxy for "row", so a row without a poster stopped being one.
    expect(cardToLines({ ...poster("Frieren"), role: "entry" })[0]).toBe(
      "• Frieren",
    );
    expect(cardToLines(entry("Frieren"))[0]).toBe("• Frieren");
    // And an imageless card that really is the answer keeps its plain title.
    expect(cardToLines({ title: "Frieren" })[0]).toBe("Frieren");
  });

  it("survives having its rows clamped", () => {
    const wide: BotCard = {
      title: "Frieren",
      role: "entry",
      fields: Array.from({ length: 9 }, (_, i) => ({
        label: `l${i}`,
        value: `v${i}`,
      })),
    };
    const out = degrade(
      { text: "In your playlist:", card: wide },
      { ...RICH_CAPS, limits: { cardFields: 2 } },
    );
    expect(out.card?.fields).toHaveLength(2);
    expect(out.card?.role).toBe("entry");
  });

  it("survives the move into a follow-up when a list overflows", () => {
    // A row that spilled is still a row. Dropping the role here is how the tail
    // of a list comes back as a page of answers, each captioned "…and more:".
    const out = degrade(
      {
        text: "In your playlist:",
        card: entry("a"),
        cards: [entry("b"), entry("c")],
      },
      { ...RICH_CAPS, limits: { cards: 1 } },
    );
    expect(out.card?.role).toBe("entry");
    const spilled = (out.followUps ?? []).flatMap((r) => replyCards(r));
    expect(spilled.map((c) => c.role)).toEqual(["entry", "entry"]);
  });
});

describe("one entry, paged — the carousel shape", () => {
  const page = (): Reply => ({
    text: "In your playlist:",
    card: {
      title: "Frieren",
      role: "entry",
      fields: [{ label: "Progress", value: "12 of 28" }],
    },
    paging: {
      page: 2,
      pageCount: 8,
      cursor: "pl:*",
      textFallback: "/playlist list page:3",
    },
    actions: [
      {
        label: "+1 ep",
        style: "secondary",
        action: { kind: "playlist.ep", mediaId: "m:1" },
        textFallback: "/playlist ep Frieren",
      },
    ],
  });

  it("keeps the card, the page and the button, with the page controls paid for", () => {
    // A page of one is just a page size the command chose, so nothing here is
    // new: the card survives whole, paging survives floored, and the button
    // fits because degrade reserved the two page slots before clamping.
    const out = degrade(page(), RICH_CAPS);
    expect(out.card?.role).toBe("entry");
    expect(out.paging).toEqual({
      page: 2,
      pageCount: 8,
      cursor: "pl:*",
      textFallback: "/playlist list page:3",
    });
    expect(out.actions).toHaveLength(1);
    // Nothing spilled: one card is one card, and one button fits in the three
    // slots left of five.
    expect(out.followUps).toBeUndefined();
  });

  it("folds to a heading, the entry, the verb and the position, in that order", () => {
    const out = degrade(page(), TEXT_CAPS);
    expect(out.text).toBe(
      [
        "In your playlist:",
        "• Frieren",
        "Progress: 12 of 28",
        "→ /playlist ep Frieren",
        "Page 2 of 8 — /playlist list page:3",
      ].join("\n"),
    );
    expect(out.card).toBeUndefined();
    expect(out.paging).toBeUndefined();
    expect(out.actions).toBeUndefined();
  });
});

describe("more than one card", () => {
  const four: Reply = {
    text: "Your tracked titles:",
    card: poster("Arcane"),
    cards: [poster("Severance"), poster("Shogun"), poster("Andor")],
  };

  it("reads card and cards as one sequence, in order", () => {
    expect(replyCards(four).map((c) => c.title)).toEqual([
      "Arcane",
      "Severance",
      "Shogun",
      "Andor",
    ]);
    // The two absent cases, which every pre-`cards` caller relies on.
    expect(replyCards({ text: "x" })).toEqual([]);
    expect(replyCards({ text: "x", card: poster("A") })).toHaveLength(1);
  });

  it("draws every card on a platform that takes them all", () => {
    const out = degrade(four, { ...RICH_CAPS, limits: DISCORD_LIMITS });
    expect(replyCards(out).map((c) => c.title)).toEqual([
      "Arcane",
      "Severance",
      "Shogun",
      "Andor",
    ]);
  });

  it("folds every card to text in order, not just the first", () => {
    // The bug this whole field exists to prevent: a list rendered as one row.
    const out = degrade(four, TEXT_CAPS);
    expect(out.card).toBeUndefined();
    expect(out.cards).toBeUndefined();
    for (const title of ["Arcane", "Severance", "Shogun", "Andor"]) {
      expect(out.text).toContain(title);
    }
    expect(out.text.indexOf("Arcane")).toBeLessThan(
      out.text.indexOf("Severance"),
    );
  });

  it("moves cards past the platform's cap into follow-ups rather than dropping them", () => {
    // Per-card BUTTONS do not follow their cards across this split, which is
    // precisely why a long list should page instead of overflowing.
    const out = degrade(four, { ...RICH_CAPS, limits: { cards: 2 } });
    expect(replyCards(out).map((c) => c.title)).toEqual([
      "Arcane",
      "Severance",
    ]);
    const spilled = (out.followUps ?? []).flatMap((r) => replyCards(r));
    expect(spilled.map((c) => c.title)).toEqual(["Shogun", "Andor"]);
  });

  it("clamps every card's rows, not only the first one's", () => {
    const wide = (title: string): BotCard => ({
      title,
      fields: Array.from({ length: 12 }, (_, i) => ({
        label: `l${i}`,
        value: `v${i}`,
      })),
    });
    const out = degrade(
      { text: "x", card: wide("a"), cards: [wide("b")] },
      { ...RICH_CAPS, limits: { cards: 5, cardFields: 3 } },
    );
    for (const c of replyCards(out)) expect(c.fields).toHaveLength(3);
  });

  it("leaves a single-card reply exactly as it was", () => {
    // The published contract: every caller written before `cards` existed must
    // come out the other side unchanged.
    const one: Reply = {
      text: "Water",
      card: { title: "Water", subtitle: "today" },
    };
    const out = degrade(one, RICH_CAPS);
    expect(out.card).toBe(one.card);
    expect(out.cards).toBeUndefined();
    expect(out.followUps).toBeUndefined();
  });

  it("gives card overflow the parent's audience and keeps folding it", () => {
    const many: Reply = {
      text: "x",
      audience: "channel",
      cards: Array.from({ length: 5 }, (_, i) => poster(`t${i}`)),
    };
    const out = degrade(many, { ...RICH_CAPS, limits: { cards: 2 } });
    for (const f of out.followUps ?? []) expect(f.audience).toBe("channel");
  });
});

describe("paging", () => {
  const paged: Reply = {
    text: "Your tracked titles:",
    cards: [poster("Arcane"), poster("Severance")],
    paging: {
      page: 2,
      pageCount: 5,
      cursor: "playlist:tv",
      textFallback: "/playlist list page:3",
    },
  };

  it("leaves the declaration alone where the platform can draw a page turn", () => {
    // Core never draws the affordance: "next" is a button here and a line of
    // text on IRC, and only the adapter knows which.
    const out = degrade(paged, RICH_CAPS);
    expect(out.paging).toEqual(paged.paging);
    expect(out.text).not.toContain("Page 2 of 5");
  });

  it("becomes an instruction in the command's own words at the text tier", () => {
    const out = degrade(paged, TEXT_CAPS);
    expect(out.paging).toBeUndefined();
    expect(out.text).toContain("Page 2 of 5 — /playlist list page:3");
  });

  it("becomes an instruction wherever no button can be drawn", () => {
    // A platform with a card tier but no room for buttons cannot turn a page by
    // tapping, so the text has to carry it — the same test the buttons use.
    const out = degrade(paged, { ...BUTTON_CAPS, maxButtons: 0 });
    expect(out.paging).toBeUndefined();
    expect(out.text).toContain("/playlist list page:3");
  });

  it("drops paging entirely when there is only one page", () => {
    // A list that happened to fit must not draw a dead "next" button, on any
    // tier — so this is decided before the tier is consulted.
    const single: Reply = {
      text: "x",
      paging: {
        page: 1,
        pageCount: 1,
        cursor: "c",
        textFallback: "/playlist list page:2",
      },
    };
    for (const caps of [RICH_CAPS, BUTTON_CAPS, TEXT_CAPS]) {
      const out = degrade(single, caps);
      expect(out.paging).toBeUndefined();
      expect(out.text).not.toContain("Page");
    }
  });

  it("never prints a page number larger than the total it claims", () => {
    const wrong: Reply = {
      text: "x",
      paging: {
        page: 3,
        pageCount: 1,
        cursor: "c",
        textFallback: "/playlist list page:4",
      },
    };
    const out = degrade(wrong, TEXT_CAPS);
    expect(out.text).toContain("Page 3 of 3");
    expect(out.text).not.toContain("of 1");
  });

  it("survives a nonsensical page and total without hanging or printing NaN", () => {
    const broken: Reply = {
      text: "x",
      paging: {
        page: Number.NaN,
        pageCount: -4,
        cursor: "c",
        textFallback: "/playlist list page:2",
      },
    };
    const out = degrade(broken, TEXT_CAPS);
    expect(out.text).not.toContain("NaN");
  });

  it("folds a paged list of cards whole, list then page line", () => {
    const out = degrade(paged, TEXT_CAPS);
    // Both rows, then where you are — the footer reads last because it is one.
    expect(out.text.indexOf("Arcane")).toBeLessThan(
      out.text.indexOf("Page 2 of 5"),
    );
    expect(out.text.indexOf("Severance")).toBeLessThan(
      out.text.indexOf("Page 2 of 5"),
    );
  });

  it("is idempotent with everything new at once", () => {
    for (const caps of [RICH_CAPS, BUTTON_CAPS, TEXT_CAPS]) {
      const once = degrade(paged, caps);
      expect(degrade(once, caps)).toEqual(once);
    }
  });

  it("cannot hang on a nonsensical card cap", () => {
    // The chunking loop's floor, from the same family of bugs as maxButtons: 0.
    const many: Reply = {
      text: "x",
      cards: Array.from({ length: 4 }, (_, i) => poster(`t${i}`)),
    };
    for (const cards of [0, -1, Number.NaN]) {
      const out = degrade(many, { ...RICH_CAPS, limits: { cards } });
      // Nothing is lost, however absurd the number.
      expect(
        [out, ...(out.followUps ?? [])].flatMap((r) => replyCards(r)),
      ).toHaveLength(4);
    }
  });
});

describe("paging and the button budget", () => {
  const pageFallback = "/playlist list page:3";

  function pagedWith(
    paging: Partial<Reply["paging"]> & object,
    actions = 0,
  ): Reply {
    return {
      text: "x",
      paging: {
        page: 2,
        pageCount: 5,
        cursor: "playlist:tv",
        textFallback: pageFallback,
        ...paging,
      },
      ...(actions
        ? {
            actions: Array.from({ length: actions }, (_, i) => ({
              label: `b${i}`,
              style: "secondary" as const,
              action: { kind: "todo.done" as const, todoId: `t:${i}` },
              textFallback: `/todo done ${i}`,
            })),
          }
        : {}),
    };
  }

  it("hands the adapter page numbers the codec will accept", () => {
    // The bug this closes: sanitising for the text line only meant a rich
    // adapter drew "previous" from a raw page of 0 — encoding page -1, which
    // decodeAction refuses, so a button answered "from an older Pendi" the
    // instant it was drawn.
    // A legitimate mid-list page rides along with the nonsense: every bad input
    // floors to page 1, where there IS no previous page, so without it the
    // `page - 1` direction would never be exercised at all.
    let drewPrevious = false;
    for (const bad of [0, -3, Number.NaN, 1.7, 3]) {
      for (const caps of [RICH_CAPS, BUTTON_CAPS]) {
        const out = degrade(pagedWith({ page: bad as number }), caps);
        const page = out.paging?.page as number;
        const pageCount = out.paging?.pageCount as number;
        expect(Number.isInteger(page)).toBe(true);
        expect(page).toBeGreaterThanOrEqual(1);

        // The neighbours an adapter is told to draw, bounded exactly as
        // actions/types.ts prescribes. Unbounded, `page - 1` at the floor is 0
        // — which the codec refuses, recreating the stale-button failure one
        // step downstream.
        const neighbours = [
          ...(page > 1 ? [page - 1] : []),
          ...(page < pageCount ? [page + 1] : []),
        ];
        if (page > 1) drewPrevious = true;
        expect(neighbours.length).toBeGreaterThan(0);

        for (const p of [page, ...neighbours]) {
          const id = encodeAction({
            kind: "page.turn",
            cursor: out.paging?.cursor as string,
            page: p,
          });
          expect(decodeAction(id)).toEqual({
            kind: "page.turn",
            cursor: "playlist:tv",
            page: p,
          });
        }
      }
    }
    // Keeps the claim above honest if anyone edits the input list.
    expect(drewPrevious).toBe(true);
  });

  it("floors a nonsensical total the same way on a rich platform", () => {
    const out = degrade(pagedWith({ page: 3, pageCount: 5.9 }), RICH_CAPS);
    expect(Number.isInteger(out.paging?.pageCount)).toBe(true);
    expect(out.paging?.pageCount).toBeGreaterThanOrEqual(out.paging?.page ?? 0);
  });

  it("reserves room for the page controls before clamping buttons", () => {
    // The adapter must not be handed a full row of buttons AND live paging:
    // Discord drops the overflow row silently, so the page buttons vanish.
    const caps: ReplyCapabilities = { ...RICH_CAPS, maxButtons: 5 };
    const out = degrade(pagedWith({}, 5), caps);
    expect(out.paging).toBeDefined();
    expect(out.actions).toHaveLength(5 - PAGE_CONTROL_SLOTS);
    // Nothing is lost — the displaced buttons ride on follow-ups as ever.
    const all = [out, ...(out.followUps ?? [])].flatMap((r) => r.actions ?? []);
    expect(all).toHaveLength(5);
  });

  it("spends the whole budget on buttons when nothing is paged", () => {
    const caps: ReplyCapabilities = { ...RICH_CAPS, maxButtons: 5 };
    const out = degrade({ ...pagedWith({}, 5), paging: undefined }, caps);
    expect(out.actions).toHaveLength(5);
  });

  it("gives the same budget back when paging folds away", () => {
    // A single page is dropped, so its controls cost nothing. Both fields have
    // to say so: a `page` of 2 over a `pageCount` of 1 is a real list whose
    // total is wrong, and degrade believes the larger rather than deleting the
    // affordance out from under it.
    const caps: ReplyCapabilities = { ...RICH_CAPS, maxButtons: 5 };
    const out = degrade(pagedWith({ page: 1, pageCount: 1 }, 5), caps);
    expect(out.paging).toBeUndefined();
    expect(out.actions).toHaveLength(5);
  });

  it("folds buttons to text when the page controls take the last slot", () => {
    // Budget spent to nothing is the same event as a platform with no buttons:
    // every instruction survives as a line rather than being dropped.
    const caps: ReplyCapabilities = { ...RICH_CAPS, maxButtons: 2 };
    const out = degrade(pagedWith({}, 3), caps);
    expect(out.actions).toBeUndefined();
    expect(out.paging).toBeDefined();
    for (let i = 0; i < 3; i++) expect(out.text).toContain(`/todo done ${i}`);
  });

  it("keeps the page line under the button fallbacks it belongs with", () => {
    const out = degrade(pagedWith({}, 2), TEXT_CAPS);
    expect(out.text.indexOf("/todo done 0")).toBeLessThan(
      out.text.indexOf("Page 2 of 5"),
    );
  });

  it("stays idempotent once the budget is reserved", () => {
    const caps: ReplyCapabilities = { ...RICH_CAPS, maxButtons: 5 };
    const once = degrade(pagedWith({}, 5), caps);
    expect(degrade(once, caps)).toEqual(once);
  });
});

describe("degrade leaves a reply's shape alone", () => {
  it("adds no card keys to a reply that never had one", () => {
    // Inert for every read in this package, which is truthiness-based — but a
    // key that only appears after folding breaks toStrictEqual and anything
    // enumerating keys, and the comment above the card branch claims identity.
    for (const caps of [RICH_CAPS, BUTTON_CAPS, TEXT_CAPS]) {
      const out = degrade({ text: "hi" }, caps);
      expect(Object.hasOwn(out, "card")).toBe(false);
      expect(Object.hasOwn(out, "cards")).toBe(false);
    }
  });

  it("drops the card key when a card folds away entirely", () => {
    const out = degrade({ text: "hi", card: { title: "t" } }, TEXT_CAPS);
    expect(Object.hasOwn(out, "cards")).toBe(false);
    expect(out.card).toBeUndefined();
  });
});

describe("the accent is a fact about the answer, not about one message", () => {
  /** Enough cards to overflow every tier, so `degrade` has to build follow-ups. */
  const many = (accent?: Reply["accent"]): Reply => ({
    text: "In your playlist:",
    card: { title: "1", role: "entry" },
    cards: Array.from({ length: 30 }, (_, i) => ({
      title: String(i + 2),
      role: "entry" as const,
    })),
    ...(accent ? { accent } : {}),
  });

  it("rides onto every follow-up degrade builds", () => {
    // A second message in a different colour from the first reads as a
    // different kind of thing, which is exactly what an unpropagated accent
    // produces: page one in the person's own accent and the rest in the
    // adapter's default.
    const out = degrade(many("sage"), {
      ...RICH_CAPS,
      limits: { ...DISCORD_LIMITS, cards: 4 },
    });
    expect(out.followUps?.length).toBeGreaterThan(0);
    for (const f of out.followUps ?? []) expect(f.accent).toBe("sage");
  });

  it("adds no accent key to a reply that never had one", () => {
    // The claim the card branch makes about identity applies here too: a key
    // that only appears after folding breaks toStrictEqual, and absent has to
    // keep meaning "the adapter's own constant" rather than "undefined".
    const out = degrade(many(), {
      ...RICH_CAPS,
      limits: { ...DISCORD_LIMITS, cards: 4 },
    });
    expect(Object.hasOwn(out, "accent")).toBe(false);
    for (const f of out.followUps ?? []) {
      expect(Object.hasOwn(f, "accent")).toBe(false);
    }
  });

  it("survives folding to the poorest tier untouched", () => {
    // There is nothing to fold an accent INTO at the text tier — a colour has
    // no words — so it passes through rather than being dropped. An adapter
    // that draws no chrome simply ignores it.
    const out = degrade({ text: "hi", accent: "honey" }, TEXT_CAPS);
    expect(out.accent).toBe("honey");
  });
});
