// The reference card: how a tracker has actually been going.
//
// It exists to prove the seam end to end — stored appearance in, a picture in
// that person's theme and accent out — and it is deliberately the simplest card
// that is still worth sending: a title, one honest readout, a bar for every day
// in the window, and a line in Pendi's voice. Everything a richer card needs is
// already exercised here (display and body faces, the accent, the style axis's
// per-side edge, a dashed reference line, a dashed empty slot, and a warm empty
// state), so a track building the balance ring or the comparison card can copy
// the shape rather than invent one. It does NOT exercise the `--kind-*` family;
// the balance ring is the card that will, and `color.test.ts` already proves
// those resolve.
//
// **The axis comes from `robustBand`, not from `Math.max`.** That is the same
// model the comparison chart uses, and it is the difference between a card that
// stays readable and one where a single enormous day squashes the rest of the
// week into the floor. Reusing it also means the bars on this card and the lines
// on the full view agree about how tall a day is.
//
// Tone follows PRODUCT.md: a day with nothing logged is a day with nothing
// logged. There is no scold, no streak, and no red.

import { robustBand } from "@pendi/types";
import { box, type CardNode, text } from "../node.js";
import type { CardDefinition } from "../render.js";
import type { CardTheme } from "../theme.js";

export interface ProgressCardSpec {
  /** The tracker's name, as the person wrote it. */
  title: string;
  /** What is being counted — "pages", "min", "glasses". Optional; a count of
   *  nameless things is still a count. */
  unit?: string;
  /** The window, oldest first, as `YYYY-MM-DD`. Days with no entry belong here
   *  too: a gap is information, and leaving it out would redraw the week. */
  days: string[];
  /** Day → value. Sparse: a missing key is a day that was not logged, which is
   *  NOT the same as a logged zero and is not drawn as one. */
  counts: Record<string, number>;
  /** Per-day goal, when the tracker has one. */
  goal?: number;
  /** One short line, in Pendi's voice. The caller writes it; this card never
   *  invents encouragement it has no basis for. */
  note?: string;
}

// ── Vertical rhythm ─────────────────────────────────────────────────────────
// Every row states its own height and `size()` adds them up, so the card's
// height and its contents cannot disagree. They did on the first draft: the
// rows summed to more than a hard-coded 196, satori shrank them to fit, and the
// closing line vanished off the bottom of an otherwise plausible-looking card.
// A number that has to be kept in sync by hand is a number that won't be.

const WIDTH = 400;
const PAD_X = 20;
const PAD_Y = 18;
const ROW_TITLE = 27;
const GAP_TITLE = 2;
const ROW_READOUT = 34;
const GAP_PLOT = 14;
const PLOT_HEIGHT = 64;
const GAP_FOOTER = 9;
const ROW_FOOTER = 14;
/** Two lines' worth. A closing line is written by a caller and its length is
 *  not this card's to control, so the row reserves the space a wrap needs and
 *  clamps at two — one line simply sits in a little more air. Reserving one and
 *  hoping was the first draft, and a note that wrapped climbed into the footer
 *  above it. */
const ROW_NOTE = 34;
const NOTE_LINE_HEIGHT = 1.35;

const BODY_HEIGHT =
  PAD_Y * 2 +
  ROW_TITLE +
  GAP_TITLE +
  ROW_READOUT +
  GAP_PLOT +
  PLOT_HEIGHT +
  GAP_FOOTER +
  ROW_FOOTER;

const BAR_GAP = 4;
/** A logged day never renders as nothing — a one-page day is still a day. */
const MIN_BAR = 3;

const round = (n: number): number => Math.round(n * 10) / 10;

/** The values actually logged, in window order. */
function loggedValues(spec: ProgressCardSpec): number[] {
  return spec.days
    .map((day) => spec.counts[day])
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

function summary(spec: ProgressCardSpec): {
  logged: number[];
  typical: number;
  axisMax: number;
} {
  const logged = loggedValues(spec);
  const band = robustBand(logged, spec.goal ? { target: spec.goal } : {});
  return { logged, typical: band.center, axisMax: band.axisMax };
}

function bars(spec: ProgressCardSpec, t: CardTheme): CardNode {
  const { axisMax } = summary(spec);
  const count = Math.max(spec.days.length, 1);
  const innerWidth = WIDTH - PAD_X * 2;
  const barWidth = Math.max(2, (innerWidth - BAR_GAP * (count - 1)) / count);

  const goalY =
    spec.goal && axisMax > 0
      ? PLOT_HEIGHT - Math.min(1, spec.goal / axisMax) * PLOT_HEIGHT
      : null;

  return box(
    {
      position: "relative",
      width: innerWidth,
      height: PLOT_HEIGHT,
      flexShrink: 0,
      alignItems: "flex-end",
      gap: BAR_GAP,
    },
    ...spec.days.map((day) => {
      const value = spec.counts[day];
      const logged = typeof value === "number" && Number.isFinite(value);
      const height = logged
        ? Math.max(MIN_BAR, Math.min(1, value / axisMax) * PLOT_HEIGHT)
        : PLOT_HEIGHT;
      return box({
        width: barWidth,
        height,
        borderRadius: Math.min(4, barWidth / 2),
        // An unlogged day is a full-height SLOT, not a short bar: a short bar
        // says "barely did it" and the truth is "nothing recorded".
        //
        // It is drawn as a dashed outline rather than a faint fill. The fill
        // version measured 1.05:1 against the paper on `contrast` — a theme
        // app.css deliberately gives extra separation, handed the same softening
        // as Dawn — which is not "faint", it is absent. `--muted-foreground` is
        // app.css's secondary TEXT colour, so it clears AA against the surface
        // in all seven themes by construction, and dashed reads as "placeholder"
        // in a way no fill weight can.
        //
        // Per-SIDE style properties, not the `borderStyle` shorthand: satori
        // silently drops the shorthand and draws a solid outline, which is a
        // difference no assertion about colour would ever catch.
        ...(logged
          ? { backgroundColor: t.mark }
          : {
              borderWidth: 1,
              borderTopStyle: "dashed",
              borderRightStyle: "dashed",
              borderBottomStyle: "dashed",
              borderLeftStyle: "dashed",
              borderColor: t.token("muted-foreground"),
            }),
      });
    }),
    // The goal line goes ON TOP of the bars, and is dashed.
    //
    // Underneath, it was occluded by every bar that cleared it — which is every
    // bar a reader actually wants to compare against it — leaving a 1.3:1 line
    // visible only in the gaps. A reference line is meant to be read ACROSS the
    // marks; that is what makes it a reference.
    goalY !== null &&
      box({
        position: "absolute",
        left: 0,
        top: goalY,
        width: innerWidth,
        height: 0,
        borderTopWidth: 1,
        borderTopStyle: "dashed",
        borderTopColor: t.token("muted-foreground"),
      }),
  );
}

/** Every string this card can draw for one spec — swept by the glyph guard.
 *  Keep it in step with `draw`: a literal added there and not here is a
 *  character nothing checks. */
export function progressCopy(spec: ProgressCardSpec): string[] {
  const { logged, typical } = summary(spec);
  const unit = spec.unit ?? "";
  return [
    spec.title,
    logged.length === 0 ? "—" : String(round(typical)),
    logged.length === 0
      ? "nothing logged yet"
      : `${unit ? `${unit} ` : ""}on a typical day`,
    [
      logged.length === 0
        ? `all ${spec.days.length} days still open`
        : `${logged.length} of ${spec.days.length} days`,
      spec.goal ? `goal ${round(spec.goal)}${unit ? ` ${unit}` : ""}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
    "Pendi",
    spec.note ?? "",
  ].filter((s) => s.length > 0);
}

export const progressCard: CardDefinition<ProgressCardSpec> = {
  kind: "progress",

  // A closing line makes the card taller, because the alternative is reserving
  // room for one that isn't there and printing a card with a hole in it.
  size: (spec) => ({
    width: WIDTH,
    height: BODY_HEIGHT + (spec.note ? ROW_NOTE : 0),
  }),

  alt(spec) {
    const { logged, typical } = summary(spec);
    const unit = spec.unit ? ` ${spec.unit}` : "";
    // The empty card never counts to zero. "0 of 7 days logged" is DESIGN.md's
    // "0 blocks" verbatim — the bare-count empty state it rules out — and the
    // alt text is where a reader who cannot see the picture meets it, so the
    // rule applies at least as hard here as on the face of the card.
    if (logged.length === 0) {
      return `${spec.title} — nothing logged yet; all ${spec.days.length} days still open.`;
    }
    const head = `${spec.title} — ${logged.length} of ${spec.days.length} days logged`;
    const goal = spec.goal ? `, goal ${round(spec.goal)}${unit} a day` : "";
    return `${head}, ${round(typical)}${unit} on a typical day${goal}.`;
  },

  draw(spec, t) {
    const { logged, typical } = summary(spec);
    const unit = spec.unit ?? "";

    return box(
      {
        width: WIDTH,
        height: BODY_HEIGHT + (spec.note ? ROW_NOTE : 0),
        flexDirection: "column",
        paddingLeft: PAD_X,
        paddingRight: PAD_X,
        paddingTop: PAD_Y,
        paddingBottom: PAD_Y,
        // Opaque, always. The card is posted onto surfaces this package cannot
        // see — a light Slack, a dark Discord — and a transparent PNG would
        // take whichever one it landed on and lose the person's theme entirely.
        backgroundColor: t.token("background"),
        // The edge, per side: the theme decides both the colour and the 2/4/4/2
        // displacement the neobrutalist style is actually made of. What this
        // buys is a picture that always reads as a bounded object — the edge
        // clears 3:1 against the card's own paper in every theme, so the
        // boundary is visible whatever surface the card is dropped onto.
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
          spec.title,
        ),
      ),

      box(
        {
          height: ROW_READOUT,
          flexShrink: 0,
          marginTop: GAP_TITLE,
          alignItems: "baseline",
          gap: 6,
        },
        // The accent belongs to a value. With nothing logged there is no value,
        // and a 28px em-dash in the accent reads as a stray orange bar rather
        // than as an absence — so the placeholder takes the muted colour and
        // lets the caption beside it carry the meaning.
        text(
          logged.length === 0
            ? {
                fontSize: 28,
                fontWeight: 600,
                color: t.token("muted-foreground"),
              }
            : { fontSize: 28, fontWeight: 600, color: t.mark },
          logged.length === 0 ? "—" : String(round(typical)),
        ),
        text(
          { fontSize: 13, color: t.token("muted-foreground") },
          logged.length === 0
            ? "nothing logged yet"
            : `${unit ? `${unit} ` : ""}on a typical day`,
        ),
      ),

      box({ height: GAP_PLOT, flexShrink: 0 }),
      bars(spec, t),

      box(
        {
          height: ROW_FOOTER,
          flexShrink: 0,
          marginTop: GAP_FOOTER,
          justifyContent: "space-between",
          alignItems: "center",
          width: WIDTH - PAD_X * 2,
        },
        text(
          { fontSize: 11, color: t.token("muted-foreground") },
          [
            // Never "0 of 7 days". An empty tracker has not failed at anything
            // yet, and DESIGN.md's empty states invite rather than count what
            // is not there.
            logged.length === 0
              ? `all ${spec.days.length} days still open`
              : `${logged.length} of ${spec.days.length} days`,
            spec.goal
              ? `goal ${round(spec.goal)}${unit ? ` ${unit}` : ""}`
              : null,
          ]
            .filter(Boolean)
            .join(" · "),
        ),
        // The wordmark rides at the same weight as the counts — a shared picture
        // should say where it came from, and should not shout it.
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
                lineHeight: NOTE_LINE_HEIGHT,
                color: t.token("muted-foreground"),
                // Clamp rather than let a long line push the card open: the
                // height is already committed by `size()`, so overflow would be
                // drawn outside the picture instead of wrapping into it.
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
