// Where somebody is with their Pendi AI allowance.
//
// **It is called `allowance`, not `balance`, and the name is load-bearing.**
// "Balance" is already spoken for by the TIME side of the product — `DayBalance`
// and `BalanceDay` in @pendi/types, the Goals tab's "Balance" section, and the
// balance RING that `progress.ts` names as the card which will exercise the
// `--kind-*` family. That card is about sleep, you-time, social and obligated
// minutes (`ProfileQuotas`), and it has nothing to do with this one. A `kind` is
// a wire value that may be added to but never renamed (docs/CARD_IMAGES.md), so
// spending `balance` on the AI meter would misname it permanently.
//
// **What a Pendi AI allowance actually is** (`UsageSummary` in billing.ts, via
// `EntitlementDTO.usage`): a token count against a budget, over a **sliding**
// window of `periodDays`. Four facts follow, and each one removes something a
// card like this normally shows:
//
//  - **There is no reset date, and drawing one would be a lie.** The service
//    says so where the value is built: *"No `resetsAt`: this is a rolling
//    window, not a dated reset. The client renders the window length instead of
//    a misleading date."* Usage ages off one UTC day at a time. So this card
//    prints the WINDOW LENGTH and never a date, a countdown, or a "renews on".
//    `EntitlementDTO` does carry `expiresAt` and `trialEndsAt` — those are
//    SUBSCRIPTION dates, and putting either next to this gauge would manufacture
//    exactly the reset the API refuses to emit.
//  - **Tokens are not a unit anybody thinks in.** Nothing in the product has
//    ever shown a user a token count; the only place they render is the admin
//    console. So the card draws the SHARE left and never the raw numbers.
//  - **Running out is not a failure, and never an upsell.** The over-budget path
//    is a 429 whose client constant is documented "NEVER an upsell (upselling an
//    already-paying user is wrong)", and the limits themselves are described as
//    "Generous / abuse-only". So the exhausted state is warm, keeps the same
//    accent, and carries no red, no alarm and no call to action.
//  - **Free is not "0 left".** A free user is stopped by entitlement, not by the
//    meter — their stored budget is 0, which makes `exhausted` trivially true
//    from minute one. Reading that as exhaustion would print "you have used your
//    whole allowance" at somebody who never had one. `entitled` is the field
//    that decides, and it is checked first.
//
// **One word for one thing: the bound is a LIMIT, everywhere a person reads
// it.** This card is the first surface in the product to name that quantity —
// there is no shipped meter anywhere else — which makes the choice load-bearing
// rather than cosmetic, and the app already says "limit" in the one place it
// speaks about it at all ("You've reached your Pendi AI limit for now"). An
// earlier revision used three nouns for one bound — "allowance", "cap" and
// "limit" — plus "ceiling" in the types, which would have taught a reader that
// a card and a chat message were describing different things. The `kind` stays
// `allowance`: that is a wire value, it may never be renamed, and it names the
// CARD rather than the quantity.
//
// Tone follows PRODUCT.md and DESIGN.md's empty-state rule the same way
// `progress.ts` does: no "0 of 0", no scold, no red.

import type { UsageSummary } from "@pendi/types";
import { box, type CardNode, text } from "../node.js";
import type { CardDefinition } from "../render.js";
import type { CardTheme } from "../theme.js";

export interface AllowanceCardSpec {
  /**
   * Whether Pendi AI is switched on for this account at all —
   * `EntitlementDTO.aiEntitled`.
   *
   * Checked BEFORE the meter, because a free account carries a zero budget and
   * therefore an `exhausted: true` that means nothing. Someone who is not
   * entitled has not run out of anything.
   */
  entitled: boolean;
  /**
   * The rolling window, straight off `EntitlementDTO.usage` — the same four
   * fields, so a manual surface and this card cannot drift.
   *
   * ABSENT means nothing is metered at all: a self-hosted deployment with
   * payments unconfigured, or a client running on its own key or on-device.
   * That is not "unlimited" and must not be drawn as one — nobody is counting,
   * which is a different statement from counting with no limit.
   */
  usage?: UsageSummary;
  /** One short line in Pendi's voice. The caller writes it; when the allowance
   *  is spent and the caller says nothing, the card supplies the one line that
   *  makes that state honest rather than a dead end. */
  note?: string;
}

// ── Vertical rhythm ─────────────────────────────────────────────────────────
// Every row states its own height and `size()` adds them up.

const WIDTH = 400;
const PAD_X = 20;
const PAD_Y = 18;
const ROW_TITLE = 27;
const GAP_TITLE = 2;
const ROW_READOUT = 34;
const GAP_GAUGE = 14;
const GAUGE_H = 14;
const GAP_FOOTER = 12;
const ROW_FOOTER = 14;
/**
 * ONE line at 13px, and the copy is kept short enough to stay that way.
 *
 * `CardDefinition.size` is handed the spec and NOT the theme, so a card cannot
 * reserve less height for a narrow face than for a wide one — the worst case is
 * the only case. Reserving two lines for copy that only wraps on OpenDyslexic
 * therefore left a visible dead band under every Inter rendering, which is
 * DESIGN.md's "fill the box, don't float in it". Shortening the lines until
 * they fit once in the WIDEST face is the fix that costs nothing;
 * `PLAIN_LINE_BUDGET` is what stops a later edit from quietly undoing it.
 */
const ROW_LINE = 20;
/**
 * The longest a plain line may be, in characters.
 *
 * The inner width is 360px and OpenDyslexic at 13px runs about 9.5px per
 * character — so ~37 fit, and 34 leaves room for the fact that the estimate is
 * an estimate. Enforced by `allowance-card.test.ts`.
 */
export const PLAIN_LINE_BUDGET = 34;
const ROW_NOTE = 34;
const LINE_HEIGHT = 1.35;

const INNER = WIDTH - PAD_X * 2;
/** A share that is real but tiny still shows. */
const MIN_FILL = 4;

/**
 * The shipped words for the spent state, from the chat's own 429 handler.
 *
 * Reused VERBATIM rather than reworded, so the card and the place a person first
 * meets this say the same thing. "over the next few days" is the load-bearing
 * half and was dropped once: it is the only concrete horizon in the sentence,
 * and without it the line whose whole job is to make a spent limit feel like a
 * wait reads as a wall. A sliding window has no single moment when it returns,
 * which is why the horizon is vague rather than a date — vague is not the same
 * as absent.
 */
const ROLLS_OFF =
  "It frees up gradually over the next few days as your recent use rolls off.";

/** What this card is about. Constant, not a spec field: there is exactly one
 *  Pendi AI allowance and a caller naming it something else would be wrong. */
const TITLE = "Pendi AI";

/** The four honest states. Not a gradient, and not orderable. */
type Reading =
  /** A real budget with a real remainder. */
  | {
      kind: "metered";
      percentLeft: number;
      exhausted: boolean;
      periodDays: number;
    }
  /** Entitled, metered, no limit — `tokenBudget: null`. */
  | { kind: "uncapped" }
  /** Entitled and nothing is counted — `usage` absent. */
  | { kind: "unmetered" }
  /** No Pendi AI on this account. */
  | { kind: "off" };

/**
 * The share still available, as a whole number.
 *
 * Clamped away from both ends on purpose. A remainder that rounds to 0 would
 * print "0%" at somebody who still has room, and a barely-touched allowance
 * that rounds to 100 would print "100%" at somebody who has spent some — both
 * are guarantees true of a number nobody would ever see, which is the mistake
 * `ensureContrast` exists to record.
 */
function share(left: number, budget: number): number {
  const raw = (left / budget) * 100;
  if (raw >= 100) return 100;
  return Math.min(99, Math.max(1, Math.round(raw)));
}

function reading(spec: AllowanceCardSpec): Reading {
  // **A spec that never says `entitled` is unreadable, not a "no".**
  //
  // `!spec.entitled` alone made this the ONE card in the package that accepts
  // anything: `{}`, `{ title: "…" }` and even a bare string all came back as a
  // confident "All of Pendi's planning, no AI." That is the same conflation the
  // `usage` field's own docs refuse — absent is not a value — applied to the
  // field beside it, and it costs more here than it looks.
  //
  // The mint route (`apps/pendi/api/src/cards/cards.service.ts`) has NO other
  // way to validate a spec: a card owns its schema and does not export one, so
  // the route calls `alt` and treats a throw as "that spec is not a valid card".
  // A card whose `alt` shrugs at nonsense therefore mints a row and hands out a
  // public URL that draws a picture nobody asked for — and the serve route is
  // unauthenticated and answers 404 to every failure, so the only trace of the
  // mistake would be a log line. `progress`, `balance` and `watching` all throw
  // here already; this is what makes the guarantee true of all four.
  if (typeof (spec as { entitled?: unknown } | null)?.entitled !== "boolean") {
    throw new TypeError("allowance card: `entitled` must be a boolean.");
  }
  if (!spec.entitled) return { kind: "off" };
  const u = spec.usage;
  if (!u) return { kind: "unmetered" };
  if (u.tokenBudget === null) return { kind: "uncapped" };
  const budget = u.tokenBudget;
  const left = budget > 0 ? Math.max(0, budget - u.tokensUsed) : 0;
  // `exhausted` is the server's own word over the same two numbers, and it is
  // what the API gates the 429 on — so the picture and the product agree about
  // whether somebody is limited, rather than agreeing only by arithmetic.
  const exhausted = u.exhausted || left <= 0;
  return {
    kind: "metered",
    // Forced to 0 when spent, so the gauge can never contradict the words
    // beside it.
    percentLeft: exhausted ? 0 : share(left, budget),
    exhausted,
    periodDays: u.periodDays,
  };
}

/**
 * The one-line body for every state that has no gauge to draw.
 *
 * Each stays inside {@link PLAIN_LINE_BUDGET} so it renders on ONE line in
 * every face this package ships, including the two accessibility ones.
 */
export function plainLine(kind: Exclude<Reading["kind"], "metered">): string {
  switch (kind) {
    case "uncapped":
      return "No limit on your use.";
    case "unmetered":
      // True of a self-hosted deployment and of a client on its own key or
      // device alike — nobody is counting, which is not the same as no limit.
      return "Nothing is metered here.";
    default:
      // Leads with what a person HAS, the way the free plan's own copy does.
      return "All of Pendi's planning, no AI.";
  }
}

function bodyHeight(spec: AllowanceCardSpec): number {
  const r = reading(spec);
  const middle =
    r.kind === "metered"
      ? ROW_READOUT + GAP_GAUGE + GAUGE_H + GAP_FOOTER + ROW_FOOTER
      : // No gauge, no window, and no footer text — DESIGN.md's remove-empty
        // chrome rule: a row renders only when it has something to do.
        ROW_LINE + GAP_FOOTER + ROW_FOOTER;
  return (
    PAD_Y * 2 + ROW_TITLE + GAP_TITLE + middle + (noteOf(spec) ? ROW_NOTE : 0)
  );
}

/** The caller's line, or the one the spent state needs to stay warm. */
function noteOf(spec: AllowanceCardSpec): string | undefined {
  if (spec.note) return spec.note;
  const r = reading(spec);
  return r.kind === "metered" && r.exhausted ? ROLLS_OFF : undefined;
}

function gauge(percentLeft: number, t: CardTheme): CardNode {
  // The fill is what is LEFT, not what is spent, so the bar and the numeral
  // beside it say the same thing — a reader glancing at a mostly-full pill next
  // to "78%" must not have to work out which quantity is which.
  const inner = INNER - 2;
  const filled = (percentLeft / 100) * inner;
  return box(
    {
      width: INNER,
      height: GAUGE_H,
      flexShrink: 0,
      borderRadius: GAUGE_H / 2,
      // No `borderStyle` — satori defaults a width-bearing edge to solid, and
      // the shorthand is the property it silently drops.
      borderWidth: 1,
      borderColor: t.token("muted-foreground"),
      alignItems: "center",
      overflow: "hidden",
    },
    percentLeft > 0 &&
      box({
        width: Math.max(MIN_FILL, filled),
        height: GAUGE_H - 2,
        borderRadius: (GAUGE_H - 2) / 2,
        backgroundColor: t.mark,
      }),
  );
}

export const allowanceCard: CardDefinition<AllowanceCardSpec> = {
  kind: "allowance",

  size: (spec) => ({ width: WIDTH, height: bodyHeight(spec) }),

  alt(spec) {
    const r = reading(spec);
    if (r.kind !== "metered") return `${TITLE} — ${plainLine(r.kind)}`;
    if (r.exhausted) {
      // Never "0% left" in words: the number is in the picture, and what a
      // reader who cannot see it needs is the state and the way out of it.
      return `${TITLE} — you have reached your limit for now. ${ROLLS_OFF}`;
    }
    return `${TITLE} — ${r.percentLeft}% of your limit left, over the last ${r.periodDays} days.`;
  },

  draw(spec, t) {
    const r = reading(spec);
    const note = noteOf(spec);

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
          TITLE,
        ),
      ),

      r.kind === "metered"
        ? box(
            {
              height: ROW_READOUT,
              flexShrink: 0,
              marginTop: GAP_TITLE,
              alignItems: "baseline",
              gap: 6,
            },
            // 28px semibold is large text, which is the bar `t.mark` clears.
            // A spent allowance keeps the accent rather than turning muted or
            // red: 0% is a real reading, and this is not a failure state.
            text(
              { fontSize: 28, fontWeight: 600, color: t.mark },
              `${r.percentLeft}%`,
            ),
            text(
              { fontSize: 13, color: t.token("muted-foreground") },
              "of your limit left",
            ),
          )
        : box(
            {
              height: ROW_LINE,
              flexShrink: 0,
              marginTop: GAP_TITLE,
              alignItems: "flex-start",
              overflow: "hidden",
            },
            text(
              {
                fontSize: 13,
                lineHeight: LINE_HEIGHT,
                color: t.token("foreground"),
                display: "-webkit-box",
                WebkitBoxOrient: "vertical",
                // One line, matching the one line `ROW_LINE` reserves — so a
                // line that outgrew its budget would be visibly clipped rather
                // than drawn outside the card.
                WebkitLineClamp: 1,
                overflow: "hidden",
              },
              plainLine(r.kind),
            ),
          ),

      r.kind === "metered" && box({ height: GAP_GAUGE, flexShrink: 0 }),
      r.kind === "metered" && gauge(r.percentLeft, t),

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
          // The window LENGTH, never a date. This is the whole of what the
          // rolling window can honestly say about time.
          r.kind === "metered" ? `over the last ${r.periodDays} days` : "",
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

      note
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
              note,
            ),
          )
        : undefined,
    );
  },
};
