// Everything a handler is handed, and nothing it has to go looking for.
//
// A handler is a pure-ish function of this context: it never reaches for a
// global, never builds its own client, and never asks which platform it is on
// in order to decide what to DO (only adapters care about that). If a handler
// needs something that isn't here, the something belongs here — that is how the
// package stays portable.

import type { ChatPlatformKind } from "@pendi/types";
import type { PendiClient } from "@pendi/client";
import type {
  BotLog,
  LinkResolution,
  PendingActionStore,
  ReplyPort,
} from "./ports";
import type { ReplyCapabilities } from "./replies";

/** Where the invocation came from. `channelId` and `locale` are the adapter's
 *  to fill when it has them; nothing in core requires either. */
export interface PlatformContext {
  kind: ChatPlatformKind;
  /** The platform's own id for the person — a snowflake, never a Pendi id. */
  userId: string;
  channelId?: string;
  locale?: string;
}

/**
 * How this invocation's identity resolved.
 *
 * The pipeline resolves the link BEFORE dispatching, so a `requiresLink`
 * command — which is all of them but `/link` — only ever runs with
 * `linked: true` and never has to ask. `/link` is the one handler that sees the
 * other branch, because reporting and starting the connection IS its job.
 *
 * Most handlers ignore this entirely: the zone they'd want is already resolved
 * on {@link ZoneContext}, and the Pendi user id is the server's business.
 */
export type LinkContext = LinkResolution;

/**
 * The person's clock, resolved once per invocation.
 *
 * Handlers ask `zone.today()` rather than computing a date, so every command
 * buckets on the same day boundary — and so the fallback chain (link → profile
 * → UTC) lives in exactly one place.
 *
 * It answers three questions about the same moment — which day, which minute,
 * which instant — and answering all three is the point. A handler that needed
 * an instant used to reach past this object to `Date.now()`, which meant one
 * command read two clocks and a test that pinned one still got the other from
 * the wall. `nowMs()` closes that: there is no remaining reason for a handler
 * to ask the host what time it is.
 */
export interface ZoneContext {
  /** The IANA zone in use, or undefined when we are falling back to UTC. */
  timezone?: string;
  /** `YYYY-MM-DD` in the person's zone. */
  today(): string;
  /** Minutes since local midnight, or undefined without a zone — pass straight
   *  to `generateDayPlan`'s `nowMin`. */
  nowMin(): number | undefined;
  /** The absolute instant, in epoch milliseconds — the same moment `today()`
   *  and `nowMin()` are naming, with no zone applied. Millisecond-true, not
   *  derived from `nowMin()`: durations are added onto it ("in 20 minutes"), so
   *  a minute-granular value would quietly round every one of them. */
  nowMs(): number;
  /** True when we are guessing UTC and haven't said so yet this session. The
   *  session flips it off after one mention: a real inaccuracy is worth saying
   *  once and nagging about never. */
  shouldMentionGuess(): boolean;
}

/**
 * The handler's world.
 *
 * `api` is a {@link PendiClient} whose token getter reads the session cache, so
 * a handler that runs for eleven minutes across a token refresh keeps working
 * without knowing that happened.
 */
export interface BotCtx {
  platform: PlatformContext;
  link: LinkContext;
  api: PendiClient;
  /** What the calling adapter can draw. Handlers may consult this to choose
   *  between shapes (buttons vs a select), but never to decide whether to
   *  include something — `degrade` handles what can't be drawn. */
  caps: ReplyCapabilities;
  zone: ZoneContext;
  /** The one editable response. Command handlers that answer in a single shot
   *  can ignore this and return a Reply; the AI turn uses it to stream. */
  reply: ReplyPort;
  store: PendingActionStore;
  /** What this handler is doing, for whoever is reading the deployment's logs.
   *  Always present — the no-op is the default — so a handler never guards a
   *  breadcrumb behind an optional chain. */
  log: BotLog;
  /** Aborted when the platform gives up waiting. Pass it to `chatStream`. */
  signal?: AbortSignal;
  /** Links the runtime was configured with, for the copy that needs them. */
  links: RuntimeLinks;
  /**
   * Disconnect this platform identity.
   *
   * A bound capability rather than the broker itself: `/link`'s unlink step is
   * the only thing in the package that needs it, and handing every handler a
   * broker — one of which holds the deployment's service secret — to satisfy
   * one button would be a poor trade.
   */
  unlink(): Promise<void>;
}

/** URLs that belong to the deployment, not to this package. */
export interface RuntimeLinks {
  /** Where an unentitled person goes to see plans. */
  upgradeUrl: string;
  /** The Pendi app itself — the manual door every command points back at. */
  appUrl: string;
}
