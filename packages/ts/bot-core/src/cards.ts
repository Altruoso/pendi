// Pendi drawn as a picture, from a chat command.
//
// `BotCardImage` and `PendiClient.mintCardImage` have both existed for a while;
// what was missing was anything that CALLED them. This file is that producer,
// and it is the only one — three commands draw pictures and all three come
// through `mintCard`, so the mint, the appearance, the accent, the TTL and the
// failure behaviour are decided once.
//
// ── Two halves, and only one of them is ours ────────────────────────────────
//
// `POST /cards` mints (authenticated; the owner is whoever is holding the
// session) and `GET /cards/{id}.png` serves (unauthenticated; the id IS the
// capability). docs/CARD_IMAGES.md argues that asymmetry — an image proxy
// carries no session and can never present one — and it is the reason a card is
// referenced by URL and never uploaded: docs/BOT.md asks for Embed Links and
// explicitly NOT Attach Files, and every existing installer is on that grant.
//
// **The route exists now, and the degradation still has to.** `POST /cards` and
// `GET /cards/{id}.png` are both served, so a mint against a CURRENT deployment
// reaches a real renderer. It is not the only deployment a bot talks to: this
// SDK is embedded against self-hosted and older APIs that answer 404, the
// renderer can be down, the shell may be on-device and answer `serverOnly`, and
// the mint route refuses a spec it cannot check. All of those look the same from
// here, which is why {@link mintCard} treats "no picture" as an ordinary answer
// rather than an error. A command that only works when the renderer is up is not
// a door.
//
// ── Why bot-core declares the spec shapes instead of importing them ─────────
//
// The authority for what a card's `spec` contains is that card's own
// `CardDefinition` in `@pendi/card-images`, and this package deliberately does
// not depend on it. That package is a Node renderer: satori, a wasm rasteriser
// and five typefaces' worth of binary font files, none of which a chat bot
// embedding this SDK from npm has any use for. So the shapes below are the WIRE
// shapes bot-core sends, mirrored rather than imported.
//
// That is the same trade `CardImageKind` itself makes — a free string in
// `@pendi/types` rather than an enum, so that adding a card stays one line in
// one registry instead of an edit to shared types. The cost is real and worth
// naming: **nothing in this package can notice if a card definition changes its
// spec.** What contains it is that these shapes are small, that each one is
// documented with the rule it is carrying rather than just its fields, and that
// the API holds a structural mirror test over the two declarations
// (`cards.mirror.spec.ts`), which compares them field by field and therefore
// covers fields nothing at runtime ever reads.
//
// **What does NOT contain it is the renderer**, and an earlier note here said it
// did: that a mismatch "fails as a card that does not render — never as a wrong
// picture, because the renderer parses `spec` against the definition `kind`
// selects". Nothing parses it. `CardDefinition<Spec>` is a plain TypeScript
// generic, and the serving side passes the stored `spec` — declared `unknown` —
// straight into `renderCard` beside a `CardDefinition<unknown>`. The appearance
// blob alongside it IS resolved defensively; the spec is not. `spec` is
// `z.unknown()` on the request too, so it is unchecked at the door as well.
//
// The only spec check anywhere is at MINT, where the route calls
// `definition.alt(spec)` inside a try/catch — which catches a spec that makes
// `alt` THROW, and nothing else. The mint POLICY schema is not a shape check
// either: `watching`'s reads `comparisonId`, `viewerId` and `people[].id`, the
// three fields consent is decided from.
//
// So a field neither of those reads can go missing, clear both, and reach the
// picture. `joinedAt` is the one to hold in mind: absent, `ordered()` compares
// `undefined` with `undefined`, every pair answers 0, and the sort becomes a
// silent no-op. Nothing throws, `alt` still returns a well-formed sentence, the
// mint passes — and the rows then keep arrival order, so the `MAX_ROWS` cap
// draws whichever of them that happened to leave at the front. A plausible
// picture of the wrong people in the wrong order, which is exactly what the old
// sentence promised could not happen.
//
// **That cost has already been paid once, and the shape of it is worth keeping.**
// `watching` gained three REQUIRED identity fields so its mint could be checked
// at all (see {@link WatchingCardSpec}). Because the shape here is mirrored and
// not imported, the mirror went on compiling without them while every mint 403'd
// — a card that silently never drew, invisible to `tsc` on both sides. So when
// a card definition adds a field, it is added HERE in the same change: the
// mirror is only safe while somebody keeps it faithful, and "the renderer will
// reject it" is not a substitute, because this package swallows that rejection
// by design.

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
 * The card kinds this package draws, as they appear in a served URL.
 *
 * A kind is a WIRE VALUE: it rides in the URL and in every cache key, so it may
 * be added to but never renamed. Named here rather than spelled at three call
 * sites so a typo is a compile error instead of a 404 nobody sees until a
 * picture is missing.
 *
 * **`balance` is the TIME side and `allowance` is the AI meter, and the two are
 * not interchangeable.** Pendi's vocabulary already spends "balance" on hours —
 * `DayBalance`, `BalanceDay`, `ProfileQuotas`, the Goals tab's Balance section —
 * so the meter could not have it. One word for one thing, and a wire value is
 * the one place that decision is permanent.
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
 * **It buys nothing against the copy a proxy already took**, and nothing can —
 * Discord re-hosts an embedded image on its own CDN, public and unauthenticated,
 * for as long as the message exists. That is a property of posting a picture
 * into a channel rather than a defect in the scheme, and it is why the copy says
 * so out loud (see `copy.card.publishes`) instead of leaving somebody to find
 * out.
 *
 * So the number is chosen for the case it CAN affect: the raw URL that
 * {@link import("./replies").cardToLines} prints at the text tier, where there
 * is no embed and no proxy and the link is simply a link somebody may forward.
 * An hour is sixty times the "under a minute is not long enough for an image
 * proxy to fetch it" floor the DTO documents, and short enough that such a link
 * stops working the same afternoon. Nothing is lost when it does: every reply
 * here says the whole thing in words, so the picture was never load-bearing.
 *
 * Passed explicitly rather than left to the DTO's own default, because
 * `ttlSeconds` carries a `.default()` and is therefore REQUIRED on the inferred
 * output type — the trap AI.md names.
 */
export const CARD_TTL_SEC = 60 * 60;

// ── The wire shapes, mirrored from @pendi/card-images ───────────────────────

/**
 * `allowance` — a Pendi AI allowance against its rolling window.
 *
 * Maps 1:1 onto `EntitlementDTO`: `entitled` is `aiEntitled` and `usage` is
 * `usage`, passed through whole rather than picked apart. **`entitled` is read
 * FIRST and that ordering is the whole of the card's honesty**: a free account
 * carries a budget of 0, which makes `usage.exhausted` trivially true from
 * minute one, and reading that as exhaustion tells somebody they used up an
 * allowance they never had.
 *
 * `usage` ABSENT means nothing is metered at all — a deployment with payments
 * unconfigured. That is not "unlimited" and the card does not draw it as one.
 */
export interface AllowanceCardSpec {
  entitled: boolean;
  usage?: UsageSummary;
  note?: string;
}

/** How to speak about the cycle a `balance` card draws — present continuous for
 *  a day still unfolding, simple past for a revisit, plan-speak for one ahead.
 *  An input rather than something derived, because the renderer is pure and has
 *  no clock and no idea what the reader's local date is. */
export type BalanceCardTense = "today" | "past" | "ahead";

/**
 * `balance` — how a wake→sleep cycle's hours landed.
 *
 * `rows` is `cycleDonutModel(...).needRows` passed through UNCHANGED, and that
 * is a requirement rather than a convenience. The engine has already decided the
 * axis→hue mapping, which rows are suppressed (a social target of 0 is a valid
 * choice respected in silence), and whether reality or allotment is speaking.
 * Rebuilding the rows from a `QuotaReport` here would draw the suppressed row
 * back and break that silence — which is why this package takes the dependency
 * on `@pendi/engine` rather than re-deriving four bars.
 */
export interface BalanceCardSpec {
  tense: BalanceCardTense;
  rows: CycleNeedRow[];
  note?: string;
}

/**
 * Where one person is, as a `watching` card is ALLOWED to draw them.
 *
 * **A covered point carries NO position, and the emptiness is the enforcement.**
 * `CardImage.spec` is STORED, so a spec holding everybody's raw `furthest` and
 * letting the renderer decide what to hide would persist the spoiler in a
 * database for a picture that never shows it. A surface holding one of these
 * cannot print a number it was not given.
 *
 * The last-watched day survives covering, because it is not a position and
 * cannot spoil one — it is the whole of the warm reading the field exists for,
 * which is whether the two of you are both still going.
 *
 * Which branch a member gets is {@link import("./commands/spoiler").pastViewer}.
 */
export type WatchingCardPoint =
  | { kind: "open"; furthest: number }
  | { kind: "covered"; lastWatched?: string }
  | { kind: "unmarked" };

/** One participant, as drawn. `joinedAt` is carried because the card sorts by it
 *  ITSELF — the refusal to rank is executable there rather than trusted to every
 *  caller, and a caller handing over a position-sorted array still gets a
 *  join-ordered picture. */
export interface WatchingCardPerson {
  /**
   * Whose row this is — their `userId`.
   *
   * The mint route derives the set it checks against consent from these, so a
   * row cannot reach a pixel without reaching the filter: the drawing IS the
   * declaration. It replaced a `memberIds` list that sat beside `people` and
   * was checked instead of it, which let a card name somebody the checked list
   * did not mention.
   *
   * Required on EVERY row, including the viewer's own, so that every drawn row
   * is checked with no clause after it.
   */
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
 * Three fields are deliberately absent and must stay absent: `furthest` for a
 * covered member (the whole defence), `completedAt` (nothing is paid out for
 * finishing), and per-member `total` (two members may honestly disagree, and it
 * publishes a run length nobody typed).
 *
 * **And three are deliberately REQUIRED**: `comparisonId`, `viewerId`, and an
 * `id` on every row of {@link WatchingCardSpec.people}. This is the only card in
 * the package that names other people, so it is the only one the mint route has
 * a policy for, and a spec that declines to say which comparison it is of, whose
 * view it was drawn to, or who it names is one the server cannot check and
 * therefore refuses. They are required rather than optional so that omitting one
 * is a compile error here instead of a 403 this file would swallow into a
 * permanently picture-less command.
 *
 * The third used to be a `memberIds` list beside `people`. It is a per-row id
 * now because the two lists could disagree: the route filtered the list and the
 * card published the rows, so a row could name somebody the filter never saw.
 *
 * None of the three is drawn. The renderer reads `title`, `people[].name`,
 * `people[].point`, `unit` and `note` and nothing else; these exist for a reader
 * that is not the renderer.
 */
export interface WatchingCardSpec {
  /** Which comparison this is a picture of — `MediaComparison.id`, so membership
   *  and consent are questions the mint route has answers to. */
  comparisonId: string;
  /**
   * Whose spoiler frontier this card was drawn to: the MINTER's own `userId`,
   * which is the person the `you` row belongs to.
   *
   * Stated rather than assumed precisely so the server can disagree with it. A
   * member is entitled to a card of their OWN view, not of anybody's — one drawn
   * to somebody else's frontier would publish how far that person has got and
   * uncover material the minter has not reached. The mint route refuses when
   * this is not the caller's own id.
   */
  viewerId: string;
  title: string;
  /** What is being counted — "episodes", "chapters". A point is still a point
   *  without a noun for it. */
  unit?: string;
  people: WatchingCardPerson[];
  note?: string;
}

/**
 * What came back from asking for a picture.
 *
 * A discriminated union rather than two optional fields, so "an image with no
 * accent" and "an accent with no image" are unrepresentable. They travel
 * together because the accent's entire justification is that it is the accent
 * the picture was DRAWN in — an edge agreeing with nothing is just a colour, and
 * a colour is what this package does not carry (see replies.ts).
 */
export type MintedCard =
  | { drawn: true; image: BotCardImage; accent: AppearanceAccent }
  | { drawn: false };

/**
 * The appearance a bot draws in.
 *
 * `DEFAULT_APPEARANCE` — Dawn + Clementine, app.css's own `:root` — and
 * docs/CARD_IMAGES.md sanctions exactly this: "a caller with none to hand (a
 * bot, a scheduled job) passes `DEFAULT_APPEARANCE` rather than guessing."
 *
 * **It is a gap rather than a decision, and worth being plain about which.** The
 * preference IS stored (`appearance_prefs:⟨userId⟩`), so a bot acting with
 * somebody's own session could in principle draw them their own theme — there is
 * simply no reader for it yet: `PendiClient` has no appearance method and the
 * API has no appearance controller. When one lands, this function is the single
 * line that changes, and both the picture and {@link Reply.accent} follow at
 * once because both are taken from whatever it returns.
 *
 * A function rather than a constant for that reason: the call sites are already
 * written against a lookup, so gaining one is not a change to any of them.
 */
export function appearanceFor(_ctx: BotCtx): AppearancePrefs {
  return DEFAULT_APPEARANCE;
}

/**
 * Ask for a picture, and answer honestly when there isn't one.
 *
 * **Every failure is "no picture", and no failure is an error** — bar one. The
 * serving route may not be built on this deployment, the renderer may be down,
 * the shell may be on-device and answer `serverOnly`, the request may simply
 * time out. In all of those the person still gets the complete answer in words,
 * because replies.ts's floor is that `text` always carries the whole thing and a
 * card is an enrichment. Swallowing them is what makes these commands doors
 * rather than demos.
 *
 * **The exception is a 401, which is rethrown.** That is the one failure that is
 * not about pictures: the minted session lapsed mid-handler, and the pipeline
 * has a warm line for it that asks the person to run the command again. Catching
 * it here would answer with a card-less reply and hide the reason — and since
 * every read that got us this far used the same token, a 401 arriving only on
 * the mint is genuinely news.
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
    return { drawn: false };
  }
  return {
    drawn: true,
    image: {
      url: ref.url,
      prominence,
      // The renderer's own words for its own picture, never ours. One author
      // means the alternative text and the drawing cannot come to describe
      // different things — and at the text tier this is the label that keeps
      // the URL from arriving naked.
      alt: ref.alt,
    },
    accent: appearance.accent,
  };
}
