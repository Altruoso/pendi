import { describe, expect, it } from "vitest";
import { BUTTON_CAPS, RICH_CAPS, TEXT_CAPS } from "./testing/fakes";
import { degrade, type Reply, type ReplyCapabilities } from "./replies";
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
