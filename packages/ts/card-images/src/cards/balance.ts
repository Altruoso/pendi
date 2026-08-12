// How a cycle's hours landed against the quotas somebody tends for themselves.
//
// This is the TIME balance — `ProfileQuotas` / `QuotaReport` / `cycleDonutModel`
// (docs/GOALS.md §"Quotas") — and it is the card `progress.ts` reserves as the
// one that finally exercises the `--kind-*` family. It is not the AI meter; that
// is `allowance.ts`, and the two are kept apart because in Pendi's vocabulary
// "balance" and "quotas" both mean TIME.
//
// **Per wake→sleep cycle, never per calendar day.** That is the engine's native
// unit — "calendar dates are just viewports, which keeps quotas meaningful for
// night-shift rhythms" — so nothing here says "today's 24 hours".
//
// **It draws `CycleNeedRow[]`, which is not an implementation detail but the
// whole point.** That type exists so `cycleDonutModel` and `@pendi/ui`'s
// NeedsBars "can never drift"; taking it whole makes this card a third reader of
// one shape rather than a third opinion about balance. Everything hard is
// already decided in it and must NOT be re-decided here:
//
//   - **The axis→hue mapping is the engine's** — sleep `--kind-rest`, obligations
//     `--kind-work`, you-time `--kind-personal`, social `--kind-connection`. It
//     falls out of budget resolution (an obligation is work-kind, a social tag is
//     connection-kind), so it is not a palette choice this card gets to make.
//   - **Suppression is the engine's.** A social target of 0 "is a valid choice
//     and is respected in silence — no thin-connection notes, ever", and
//     `cycleDonutModel` simply omits that row. A card that rebuilt the rows from
//     `QuotaReport` would draw it back and break the silence.
//   - **Reality over allotment is the engine's.** Measured sleep and logged
//     you-time/social already won before the rows were built; `src` is what says
//     which number is speaking.
//
// **Nothing is coloured by state, and that is the tone rule.** `QuotaReport`'s
// states "carry tone, not judgment": `under` you-time is a pressure signal to
// relieve, `high` you-time "is never a warning", and obligated `over` is "an
// honest conflict note, not a veto" — the engine's own words for it are "past
// the ceiling — an honest day, not a failing one". So no bar turns red, none is
// marked short, and a reader sees where each sits against its own tick.
//
// **Two things the app does that this card deliberately does not.** The Balance
// section encodes in-band vs out-of-band as SOLID vs HOLLOW bars, and it can,
// because it ships a legend saying so ("Solid bars sit inside a comfort band;
// hollow ones drifted out"). A 400px card has no room for that legend, and a
// hollow bar nobody can decode reads as a failure state — which is the one
// reading the tone rules forbid. And per-row notes ("squeezed — guard a gap if
// you can") are real copy this card does not print: four of them is a wall, and
// the caller's single `note` is where one warm line belongs.

import type { CycleNeedRow } from "@pendi/types";
import { box, type CardNode, text } from "../node.js";
import type { CardDefinition } from "../render.js";
import type { CardTheme } from "../theme.js";

/**
 * How to speak about the cycle being drawn.
 *
 * An INPUT rather than something derived, because `draw` is contractually pure
 * — "no I/O, no clock, no randomness" — and this package cannot know the
 * reader's local date. docs/GOALS.md fixes the tense strictly and anchors it on
 * the CLIENT's local date: present continuous for today because the day is still
 * unfolding, simple past for a revisit, plan-speak for a cycle ahead. The
 * reflection seam makes it Rule One against the model, so a picture that
 * disagreed with the sentence beside it would be the visible half of that bug.
 */
export type BalanceCardTense = "today" | "past" | "ahead";

export interface BalanceCardSpec {
  tense: BalanceCardTense;
  /**
   * `cycleDonutModel(...).needRows`, passed through unchanged.
   *
   * The caller runs the model — it needs a profile, a `DayBalance`, logged
   * actuals and measured health, none of which belongs in a stored card spec —
   * and hands over only what gets drawn.
   */
  rows: CycleNeedRow[];
  /** One short line in Pendi's voice. The caller writes it; this card never
   *  invents encouragement it has no basis for. */
  note?: string;
}

// ── Vertical rhythm ─────────────────────────────────────────────────────────

const WIDTH = 400;
const PAD_X = 20;
const PAD_Y = 18;
const ROW_TITLE = 27;
const GAP_CAPTION = 2;
const ROW_CAPTION = 18;
const GAP_PLOT = 14;
const ROW_LABEL = 15;
const GAP_LABEL_BAR = 5;
const BAR_H = 10;
const ROW_AXIS = ROW_LABEL + GAP_LABEL_BAR + BAR_H;
const ROW_GAP = 9;
const GAP_FOOTER = 12;
const ROW_FOOTER = 14;
const ROW_NOTE = 34;
const LINE_HEIGHT = 1.35;

const INNER = WIDTH - PAD_X * 2;
/** A need with any minutes at all never renders as nothing. */
const MIN_BAR = 3;
/**
 * Headroom above the largest thing on the chart.
 *
 * Without it, a tick sitting at the maximum lands on the plot's own edge, where
 * it reads as a border rather than as a reference.
 */
const AXIS_HEADROOM = 1.08;

/**
 * The reference this row is read against: a ceiling to stay under, or a target
 * to reach.
 *
 * `ceilingMode` is obligations, where "under `ceil` is the good place"; every
 * other row carries an optional `target` tick inside its band. The MARK is the
 * same either way and only the words differ, which is a real limitation of a
 * card this size — so `alt` says which it is.
 */
function tickOf(row: CycleNeedRow): number | undefined {
  return row.ceilingMode ? (row.ceil ?? row.target) : row.target;
}

/** True when there is simply nothing shaped in this cycle. */
function isEmpty(rows: CycleNeedRow[]): boolean {
  return rows.length === 0 || rows.every((r) => r.value === 0);
}

/**
 * The minutes the full plot width represents.
 *
 * ONE shared scale across every row, so the rows are comparable to each other
 * and a tick's position is a real quantity rather than a per-row proportion.
 * Never zero.
 */
function axisMax(rows: CycleNeedRow[]): number {
  const largest = Math.max(
    1,
    ...rows.flatMap((r) => [r.value, r.target ?? 0, r.ceil ?? 0, r.floor ?? 0]),
  );
  return largest * AXIS_HEADROOM;
}

/** Present continuous for today, simple past for a revisit, plan-speak ahead —
 *  the same three verbs `quota-day-dialog.svelte` uses. */
function caption(tense: BalanceCardTense): string {
  switch (tense) {
    case "today":
      return "how today is holding";
    case "past":
      return "how that cycle held";
    default:
      return "how this cycle plans to hold";
  }
}

function bodyHeight(spec: BalanceCardSpec): number {
  const plot = isEmpty(spec.rows)
    ? ROW_AXIS
    : spec.rows.length * ROW_AXIS + (spec.rows.length - 1) * ROW_GAP;
  return (
    PAD_Y * 2 +
    ROW_TITLE +
    GAP_CAPTION +
    ROW_CAPTION +
    GAP_PLOT +
    plot +
    GAP_FOOTER +
    ROW_FOOTER +
    (spec.note ? ROW_NOTE : 0)
  );
}

function needRow(row: CycleNeedRow, max: number, t: CardTheme): CardNode {
  const barW =
    row.value > 0 ? Math.max(MIN_BAR, Math.min(1, row.value / max) * INNER) : 0;
  const tick = tickOf(row);

  return box(
    { flexDirection: "column", width: INNER, flexShrink: 0 },

    box(
      {
        height: ROW_LABEL,
        width: INNER,
        alignItems: "baseline",
        justifyContent: "space-between",
      },
      box(
        { flexShrink: 1, overflow: "hidden" },
        text(
          {
            fontSize: 11,
            color: t.token("foreground"),
            display: "-webkit-box",
            WebkitBoxOrient: "vertical",
            WebkitLineClamp: 1,
            overflow: "hidden",
          },
          row.label,
        ),
      ),
      box(
        { flexShrink: 0, alignItems: "baseline", gap: 6 },
        // The engine's own reading ("1½h actually · target 1h"), not a second
        // formatting of the same minutes — the two could only disagree.
        text(
          {
            fontSize: 11,
            color: t.token("foreground"),
            whiteSpace: "nowrap",
          },
          row.amount,
        ),
        // Which number is speaking: the person's own target, Pendi's suggestion,
        // what they logged, or what a device measured. Without it a suggested
        // default reads as something they chose.
        row.src
          ? text(
              {
                fontSize: 11,
                color: t.token("muted-foreground"),
                whiteSpace: "nowrap",
              },
              row.src,
            )
          : undefined,
      ),
    ),

    box(
      {
        position: "relative",
        width: INNER,
        height: BAR_H,
        flexShrink: 0,
        marginTop: GAP_LABEL_BAR,
        alignItems: "center",
      },
      // The hours themselves, in this kind of time's own hue — corrected for
      // legibility on this card's paper, because 6 of the 42 theme × kind
      // pairings do not clear 3:1 raw (see `CardTheme.markOf`).
      barW > 0 &&
        box({
          width: barW,
          height: BAR_H,
          borderRadius: BAR_H / 2,
          backgroundColor: t.markOf(row.color),
        }),
      // The target or ceiling, ON TOP of the bar and dashed.
      //
      // Above rather than beneath for the reason `progress.ts` records about its
      // goal line: underneath, it is occluded by exactly the bars a reader wants
      // to measure it against. Per-SIDE style, never the `borderStyle`
      // shorthand, which satori drops silently while drawing solid.
      tick !== undefined &&
        box({
          position: "absolute",
          left: Math.min(1, tick / max) * INNER,
          top: -2,
          width: 0,
          height: BAR_H + 4,
          borderLeftWidth: 1,
          borderLeftStyle: "dashed",
          borderLeftColor: t.token("muted-foreground"),
        }),
    ),
  );
}

/**
 * Every string this card can draw for one spec — swept by the glyph guard.
 *
 * Keep it in step with `draw`: a literal added there and not here is a
 * character nothing checks. `row.note` is deliberately absent because this card
 * does not draw row notes; if that ever changes, it belongs here too.
 */
export function balanceCopy(spec: BalanceCardSpec): string[] {
  return [
    "Balance",
    caption(spec.tense),
    ...(isEmpty(spec.rows)
      ? ["Nothing planned yet."]
      : spec.rows.flatMap((r) => [r.label, r.amount, r.src ?? ""])),
    "per wake-to-sleep cycle",
    "Pendi",
    spec.note ?? "",
  ].filter((s) => s.length > 0);
}

export const balanceCard: CardDefinition<BalanceCardSpec> = {
  kind: "balance",

  size: (spec) => ({ width: WIDTH, height: bodyHeight(spec) }),

  alt(spec) {
    const head = `Balance, ${caption(spec.tense)}`;
    // The shipped empty line, not an invented one — and never a bare count of
    // what is not there (DESIGN.md's empty states invite).
    if (isEmpty(spec.rows)) return `${head} — nothing planned yet.`;
    const parts = spec.rows.map((r) => {
      // `amount` USUALLY carries the distinction already — the engine writes
      // "· ceiling 8h" for obligations and "· target 3½h" for the rest — so this
      // suffix normally reads as a stutter. It stays anyway, because `amount` is
      // an opaque caller string this card must not parse to find out what kind
      // of bound it describes, and `ceilingMode` is the structural statement of
      // the same fact. A caller whose reading says only "9h" would otherwise
      // publish a ceiling as though it were a target.
      const shape = r.ceilingMode ? " (a ceiling)" : "";
      const src = r.src ? ` (${r.src})` : "";
      return `${r.label} ${r.amount}${shape}${src}`;
    });
    return `${head} — ${parts.join("; ")}. Per wake-to-sleep cycle.`;
  },

  draw(spec, t) {
    const empty = isEmpty(spec.rows);
    const max = axisMax(spec.rows);

    return box(
      {
        width: WIDTH,
        height: bodyHeight(spec),
        flexDirection: "column",
        paddingLeft: PAD_X,
        paddingRight: PAD_X,
        paddingTop: PAD_Y,
        paddingBottom: PAD_Y,
        backgroundColor: t.token("background"),
        borderStyle: "solid",
        borderColor: t.edgeColor,
        borderTopWidth: t.containerEdge.top,
        borderRightWidth: t.containerEdge.right,
        borderBottomWidth: t.containerEdge.bottom,
        borderLeftWidth: t.containerEdge.left,
        borderRadius: t.radius + 4,
        fontFamily: t.fonts.sans,
        color: t.token("foreground"),
      },

      box(
        { height: ROW_TITLE, flexShrink: 0, alignItems: "center" },
        text(
          {
            fontFamily: t.fonts.display,
            fontSize: 21,
            fontWeight: 600,
            color: t.token("foreground"),
          },
          "Balance",
        ),
      ),

      box(
        {
          height: ROW_CAPTION,
          flexShrink: 0,
          marginTop: GAP_CAPTION,
          alignItems: "center",
        },
        text(
          { fontSize: 13, color: t.token("muted-foreground") },
          caption(spec.tense),
        ),
      ),

      box({ height: GAP_PLOT, flexShrink: 0 }),

      empty
        ? box(
            { height: ROW_AXIS, flexShrink: 0, alignItems: "center" },
            text(
              { fontSize: 12, color: t.token("muted-foreground") },
              "Nothing planned yet.",
            ),
          )
        : box(
            {
              flexDirection: "column",
              width: INNER,
              flexShrink: 0,
              gap: ROW_GAP,
            },
            ...spec.rows.map((row) => needRow(row, max, t)),
          ),

      box(
        {
          height: ROW_FOOTER,
          flexShrink: 0,
          marginTop: GAP_FOOTER,
          justifyContent: "space-between",
          alignItems: "center",
          width: INNER,
        },
        text(
          { fontSize: 11, color: t.token("muted-foreground") },
          // The framing that makes every number above mean what it says: a
          // calendar day is a viewport, the cycle is the unit.
          //
          // "wake-to-sleep", never "wake→sleep": the `@fontsource/*-latin-`
          // subsets this package ships carry no U+2192, so the arrow rendered
          // as a TOFU BOX in every theme — caught by looking at a sample, not by
          // any assertion. The app's own quotas form already writes it this way.
          "per wake-to-sleep cycle",
        ),
        text(
          {
            fontFamily: t.fonts.display,
            fontSize: 11,
            color: t.token("muted-foreground"),
          },
          "Pendi",
        ),
      ),

      spec.note
        ? box(
            {
              height: ROW_NOTE,
              flexShrink: 0,
              marginTop: 2,
              alignItems: "flex-start",
              overflow: "hidden",
            },
            text(
              {
                fontSize: 12,
                lineHeight: LINE_HEIGHT,
                color: t.token("muted-foreground"),
                display: "-webkit-box",
                WebkitBoxOrient: "vertical",
                WebkitLineClamp: 2,
                overflow: "hidden",
              },
              spec.note,
            ),
          )
        : undefined,
    );
  },
};
