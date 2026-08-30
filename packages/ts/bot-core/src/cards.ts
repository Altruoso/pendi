// Pendi drawn as a picture, from a chat command — the only producer, so the
// mint, the appearance, the accent, the TTL and the failure behaviour are
// decided once. The scheme is argued in docs/CARD_IMAGES.md.
//
// **A mint may always fail, and "no picture" is an ordinary answer.** This SDK
// is embedded against self-hosted and older APIs that answer 404, the renderer
// can be down, an on-device shell answers `serverOnly`, and the mint route
// refuses a spec it cannot check. A command that only works when the renderer
// is up is not a door — see {@link mintCard}.
//
// **The spec shapes below are MIRRORED from `@pendi/card-images`, not imported**
// — that package is a Node renderer (satori, a wasm rasteriser, five typefaces
// of binary fonts) and a chat bot installing this SDK from npm has no use for
// it. The cost is that **nothing here can notice a card definition changing its
// spec**, and nothing downstream can either: the serving side passes the stored
// `spec` in as `unknown`, `z.unknown()` accepts it at the door, and the only
// check anywhere is `definition.alt(spec)` inside a try/catch at mint, which
// catches a spec that THROWS and nothing else. So a field neither `alt` nor the
// mint policy reads can go missing, clear both, and reach the picture — absent
// `joinedAt` makes `ordered()` compare `undefined` with `undefined`, every pair
// answers 0, and the rows keep arrival order under a `MAX_ROWS` cap: a
// plausible picture of the wrong people.
//
// **So when a card definition adds a field, it is added HERE in the same
// change.** The API's `cards.mirror.spec.ts` compares the two declarations field
// by field and is the only thing that will tell you. "The renderer will reject
// it" is not a substitute, because this package swallows that rejection by
// design — `watching` once gained three required identity fields, the mirror
// went on compiling without them, and every mint 403'd into a card that
// silently never drew.

import type {
  AppearanceAccent,
  AppearancePrefs,
  CardImageRef,
  CycleNeedRow,
  UsageSummary,
} from "@pendi/types";
import { DEFAULT_APPEARANCE } from "@pendi/types";
import { PendiApiError } from "@pendi/client";
import type { BotCtx } from "./ctx";
import type { BotCardImage, BotImageProminence } from "./replies";

/**
 * The card kinds this package draws, as they appear in a served URL. A kind is a
 * WIRE VALUE — it rides in the URL and in every cache key, so it may be added
 * to but never renamed. Named here so a typo is a compile error rather than a
 * 404 nobody sees until a picture is missing.
 *
 * **`balance` is the TIME side and `allowance` is the AI meter.** Pendi already
 * spends "balance" on hours (`DayBalance`, `ProfileQuotas`, the Goals tab), so
 * the meter could not have it.
 */
export const CARD_KINDS = {
  /** How a wake→sleep cycle's hours landed against the quotas somebody tends. */
  balance: "balance",
  /** What is left of a Pendi AI allowance, over its rolling window. */
  allowance: "allowance",
  /** Where everybody has got to in one title watched together. */
  watching: "watching",
} as const;

/**
 * How long a minted link lives.
 *
 * **It buys nothing against the copy a proxy already took**, and nothing can: a
 * chat platform re-hosts an embedded image on its own CDN for as long as the
 * message exists. The number is chosen for the case it CAN affect — the raw URL
 * `cardToLines` prints at the text tier, where the link is simply a link
 * somebody may forward. An hour is sixty times the DTO's documented floor and
 * short enough that such a link stops working the same afternoon.
 *
 * Passed explicitly rather than left to the DTO's default, because `ttlSeconds`
 * carries a `.default()` and is therefore REQUIRED on the inferred output type.
 */
export const CARD_TTL_SEC = 60 * 60;

/**
 * `allowance` — a Pendi AI allowance against its rolling window, 1:1 onto
 * `EntitlementDTO`.
 *
 * **`entitled` is read FIRST, and that ordering is the whole of the card's
 * honesty**: a free account carries a budget of 0, which makes
 * `usage.exhausted` trivially true from minute one, so reading that as
 * exhaustion tells somebody they used up an allowance they never had.
 *
 * `usage` ABSENT means nothing is metered at all — a deployment with payments
 * unconfigured. That is not "unlimited" and the card does not draw it as one.
 */
export interface AllowanceCardSpec {
  entitled: boolean;
  usage?: UsageSummary;
  note?: string;
}

/** How to speak about the cycle a `balance` card draws. An INPUT rather than
 *  something derived, because the renderer is pure: no clock, and no idea what
 *  the reader's local date is. */
export type BalanceCardTense = "today" | "past" | "ahead";

/** `balance` — how a wake→sleep cycle's hours landed. **`rows` is
 *  `cycleDonutModel(...).needRows` passed through UNCHANGED**, a requirement
 *  rather than a convenience: the engine has already decided the axis→hue
 *  mapping and which rows are SUPPRESSED (a social target of 0 is a valid
 *  choice respected in silence), and rebuilding them from a `QuotaReport` draws
 *  the suppressed row back. */
export interface BalanceCardSpec {
  tense: BalanceCardTense;
  rows: CycleNeedRow[];
  note?: string;
}

/**
 * Where one person is, as a `watching` card is ALLOWED to draw them.
 *
 * **A covered point carries NO position, and the emptiness is the
 * enforcement.** `CardImage.spec` is STORED, so a spec holding everybody's raw
 * `furthest` and letting the renderer hide it would persist the spoiler in a
 * database for a picture that never shows it. The last-watched day survives
 * covering: it is not a position and cannot spoil one.
 *
 * Which branch a member gets is {@link import("./commands/spoiler").pastViewer}.
 */
export type WatchingCardPoint =
  | { kind: "open"; furthest: number }
  | { kind: "covered"; lastWatched?: string }
  | { kind: "unmarked" };

/** One participant, as drawn. `joinedAt` is carried because the card sorts by
 *  it ITSELF: the refusal to rank is executable rather than trusted to every
 *  caller, so a position-sorted array still draws join-ordered. */
export interface WatchingCardPerson {
  /** Whose row this is — their `userId`. The mint route derives the set it
   *  checks consent against from these, so a row cannot reach a pixel without
   *  reaching the filter: the drawing IS the declaration. Required on EVERY
   *  row, the viewer's own included, so no drawn row needs a clause after
   *  it. */
  id: string;
  name: string;
  joinedAt: string;
  point: WatchingCardPoint;
  /** True on the row for the person this card was drawn for. */
  you?: boolean;
}

/**
 * `watching` — one title, and where everybody in it has got to.
 *
 * **Three fields are deliberately absent and must stay absent:** `furthest` for
 * a covered member (the whole defence), `completedAt` (nothing is paid out for
 * finishing), and per-member `total` (two members may honestly disagree, and it
 * publishes a run length nobody typed).
 *
 * **And three are deliberately REQUIRED** — `comparisonId`, `viewerId`, and an
 * `id` on every row of `people`. This is the only card here that names other
 * people and so the only one the mint route has a policy for; a spec that will
 * not say which comparison it is of, whose view it was drawn to, or who it
 * names is one the server refuses. Required rather than optional so omitting
 * one is a compile error instead of a 403 this file swallows into a permanently
 * picture-less command.
 *
 * None of the three is drawn — they exist for a reader that is not the
 * renderer.
 */
export interface WatchingCardSpec {
  /** Which comparison this is a picture of, so membership and consent are
   *  questions the mint route has answers to. */
  comparisonId: string;
  /** Whose spoiler frontier this card was drawn to — the MINTER's own `userId`.
   *  Stated rather than assumed precisely so the server can DISAGREE: a card
   *  drawn to somebody else's frontier publishes how far that person has got
   *  and uncovers material the minter has not reached. */
  viewerId: string;
  title: string;
  /** What is being counted. A point is still a point without a noun for it. */
  unit?: string;
  people: WatchingCardPerson[];
  note?: string;
}

/** What came back from asking for a picture. A union rather than two optional
 *  fields, so "an image with no accent" is unrepresentable: the accent's whole
 *  justification is that it is the one the picture was DRAWN in, and an edge
 *  agreeing with nothing is just a colour (replies.ts). */
export type MintedCard =
  | { drawn: true; image: BotCardImage; accent: AppearanceAccent }
  | { drawn: false };

/**
 * The appearance a bot draws in — `DEFAULT_APPEARANCE`, which
 * docs/CARD_IMAGES.md sanctions for "a caller with none to hand".
 *
 * **NOTE: a gap rather than a decision.** The preference IS stored
 * (`appearance_prefs:⟨userId⟩`); there is simply no reader yet, since
 * `PendiClient` has no appearance method and the API no appearance controller.
 * When one lands this function is the single line that changes, and both the
 * picture and `Reply.accent` follow — which is why it is a function rather than
 * a constant.
 */
export function appearanceFor(_ctx: BotCtx): AppearancePrefs {
  return DEFAULT_APPEARANCE;
}

/**
 * Ask for a picture, and answer honestly when there isn't one.
 *
 * **Every failure is "no picture", and no failure is an error** — bar one. The
 * person still gets the complete answer in words, because replies.ts's floor is
 * that `text` always carries the whole thing.
 *
 * **The exception is a 401, which is rethrown**: the minted session lapsed
 * mid-handler, the pipeline has a warm line for it, and every read that got us
 * this far used the same token — so a 401 arriving only on the mint is news.
 */
export async function mintCard(
  ctx: BotCtx,
  kind: string,
  spec: unknown,
  prominence: BotImageProminence,
): Promise<MintedCard> {
  const appearance = appearanceFor(ctx);
  let ref: CardImageRef;
  try {
    ref = await ctx.api.mintCardImage({
      kind,
      spec,
      appearance,
      ttlSeconds: CARD_TTL_SEC,
    });
  } catch (err) {
    if (err instanceof PendiApiError && err.status === 401) throw err;
    // Every other failure is answered in words, so the operator is the only one
    // who ever learns a picture was refused — a mint 403ing on every call looks
    // from the outside exactly like a deployment that draws no cards.
    ctx.log.error("card mint refused", err, { kind });
    return { drawn: false };
  }
  return {
    drawn: true,
    image: {
      url: ref.url,
      prominence,
      // The renderer's own words for its own picture, never ours: one author
      // means the alternative text and the drawing cannot describe different
      // things.
      alt: ref.alt,
    },
    accent: appearance.accent,
  };
}
