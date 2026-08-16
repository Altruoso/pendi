// The runtime: what happens between "somebody typed a command" and "a reply
// exists".
//
// The order is the design.
//
// 1. Resolve the link — BEFORE the handler, never inside it. A handler that had
//    to check would be a handler that could forget, and forgetting means an
//    unauthenticated API call instead of a warm invitation.
// 2. Build a per-user client whose token getter reads the session cache, so a
//    refresh mid-handler is invisible.
// 3. Resolve the person's zone once, so every command agrees about "today".
// 4. Run the handler.
// 5. Default the audience to private, and finish the response exactly once.
//
// **`degrade` is deliberately NOT called here.** Capabilities are a rendering
// fact and the same runtime can serve a rich guild and a text-only bridge in
// one process, so the adapter folds the reply at render time with the caps it
// actually holds. The runtime hands back everything it built.

import { PendiClient } from "@pendi/client";
import type { ChatPlatformKind } from "@pendi/types";
import { dispatchAction } from "./actions";
import { decodeAction } from "./actions/codec";
import type { BotAction } from "./actions/types";
import { BOT_COMMANDS, dispatchCommand } from "./commands";
import { copy } from "./copy";
import type { BotCtx, PlatformContext, RuntimeLinks, ZoneContext } from "./ctx";
import {
  MemoryPendingActionStore,
  type PendingActionStore,
  type ReplyPort,
  type TokenBroker,
} from "./ports";
import type { Reply, ReplyCapabilities } from "./replies";
import { SessionCache, isAuthLapse } from "./session";
import { nowMinutes, resolveZone, today } from "./time";

/** What an adapter hands in for a typed command. */
export interface CommandInvocation {
  platform: PlatformContext;
  command: string;
  subcommand?: string;
  /** Raw arguments straight off the platform; the registry parses them. */
  args?: unknown;
  caps: ReplyCapabilities;
  reply: ReplyPort;
  signal?: AbortSignal;
}

/** What an adapter hands in for a pressed button or a submitted form. */
export interface ActionInvocation {
  platform: PlatformContext;
  /** The opaque id the platform gave back — exactly what was drawn. */
  actionId: string;
  /** Present for a form submission; absent for a plain press. */
  values?: Record<string, string>;
  caps: ReplyCapabilities;
  reply: ReplyPort;
  signal?: AbortSignal;
}

export interface BotRuntime {
  handleCommand(invocation: CommandInvocation): Promise<Reply>;
  handleAction(invocation: ActionInvocation): Promise<Reply>;
}

export interface BotRuntimeOptions {
  broker: TokenBroker;
  /** The Pendi API root the per-user clients point at. */
  apiBaseUrl: string;
  store?: PendingActionStore;
  links: RuntimeLinks;
  fetch?: typeof fetch;
}

export function createBotRuntime(opts: BotRuntimeOptions): BotRuntime {
  const sessions = new SessionCache(opts.broker);
  const store = opts.store ?? new MemoryPendingActionStore();

  /** Wrap the adapter's port so `finish` lands exactly once however many code
   *  paths reach for it — `/pendi` finishes its own streamed turn, and the
   *  pipeline would otherwise finish the returned frame a second time. */
  function once(port: ReplyPort): ReplyPort & { finished: boolean } {
    let finished = false;
    return {
      get finished() {
        return finished;
      },
      update: (r) => (finished ? Promise.resolve() : port.update(r)),
      finish: (r) => {
        if (finished) return Promise.resolve();
        finished = true;
        return port.finish(r);
      },
    };
  }

  /**
   * The one clock a handler is given.
   *
   * Every accessor reads the host clock when it is CALLED — the closure holds
   * the resolved zone strings and nothing else. Hoisting a `Date` in here would
   * be the tempting simplification and the wrong one: the object is built per
   * invocation, but a handler can run across a day boundary, and it would then
   * keep reporting the day the command arrived on rather than the day it is.
   */
  function buildZone(
    platform: ChatPlatformKind,
    platformUserId: string,
    linkZone: string | undefined,
    profileZone: string | undefined,
  ): ZoneContext {
    const { timezone, guessed } = resolveZone(linkZone, profileZone);
    return {
      timezone: guessed ? undefined : timezone,
      today: () => today(guessed ? undefined : timezone),
      nowMin: () => nowMinutes(guessed ? undefined : timezone),
      nowMs: () => Date.now(),
      shouldMentionGuess: () =>
        guessed && sessions.claimZoneGuessMention(platform, platformUserId),
    };
  }

  /** Everything both entry points need: resolve, build a context, run, finish. */
  async function withCtx(
    platform: PlatformContext,
    caps: ReplyCapabilities,
    port: ReplyPort,
    signal: AbortSignal | undefined,
    requiresLink: boolean,
    run: (ctx: BotCtx) => Promise<Reply>,
  ): Promise<Reply> {
    const guarded = once(port);
    try {
      return await withResolvedCtx(
        guarded,
        platform,
        caps,
        signal,
        requiresLink,
        run,
      );
    } catch {
      // **Every failure reaches the person.** Resolving the link happens before
      // the handler's own try, and a broker that throws there — the API down,
      // the service secret unset, DNS gone — used to escape past a caller that
      // had already deferred a reply, leaving a command silently unanswered
      // forever. An adapter can add its own catch, and the README shows one,
      // but the apology is the core's to make: it is the only layer that knows
      // a ReplyPort is waiting.
      const reply: Reply = {
        text: copy.general.failed(),
        audience: "private",
      };
      await guarded.finish(reply).catch(() => {});
      return reply;
    }
  }

  async function withResolvedCtx(
    guarded: ReplyPort,
    platform: PlatformContext,
    caps: ReplyCapabilities,
    signal: AbortSignal | undefined,
    requiresLink: boolean,
    run: (ctx: BotCtx) => Promise<Reply>,
  ): Promise<Reply> {
    const resolution = await sessions.resolve(platform.kind, platform.userId);

    if (!resolution.linked && requiresLink) {
      // The warm invitation. A URL button needs no custom id and never comes
      // back to us, which is why this works before there is any session.
      const text = resolution.userCode
        ? `${copy.link.needed()}\n\n${copy.link.deviceCode(resolution.userCode)}`
        : copy.link.needed();
      const reply: Reply = {
        text,
        audience: "private",
        actions: [
          {
            label: copy.link.button,
            style: "primary",
            url: resolution.linkUrl,
            textFallback: `Connect Pendi: ${resolution.linkUrl}`,
          },
        ],
      };
      await guarded.finish(reply);
      return reply;
    }

    const api = new PendiClient({
      baseUrl: opts.apiBaseUrl,
      // A getter, not a value: a handler that outlives a refresh keeps sending
      // the token that is currently valid rather than the one it started with.
      token: () => sessions.currentToken(platform.kind, platform.userId),
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });

    // The profile is only fetched if the link carried no zone — one request
    // saved on the common path, and none at all for an unlinked caller. It is
    // fetched eagerly right here rather than behind a getter: the zone is read
    // by nearly every handler, and a "lazy" wrapper that the very next lines
    // always trigger is a thunk pretending to be an optimisation.
    let profileZone: string | undefined;
    const linkZone = resolution.linked ? resolution.timezone : undefined;
    if (!linkZone && resolution.linked) {
      try {
        const profile = await api.getProfile();
        profileZone = profile?.location?.timezone;
      } catch {
        // No profile, or unreadable: the chain falls through to UTC, and the
        // person is told once. A failed zone lookup must not fail the command.
      }
    }

    const ctx: BotCtx = {
      platform,
      link: resolution,
      api,
      caps,
      zone: buildZone(platform.kind, platform.userId, linkZone, profileZone),
      reply: guarded,
      store,
      links: opts.links,
      ...(signal ? { signal } : {}),
      unlink: () => sessions.unlink(platform.kind, platform.userId),
    };

    let reply: Reply;
    try {
      reply = await run(ctx);
    } catch (err) {
      if (isAuthLapse(err)) {
        // Drop the rejected session so the next command mints fresh — and ask
        // rather than retrying. A handler can be mid-mutation when this lands,
        // and re-running it would log the same thing twice. See session.ts.
        sessions.invalidate(platform.kind, platform.userId);
        reply = { text: copy.general.signedOut(), audience: "private" };
      } else {
        throw err;
      }
    }

    // Private unless a handler explicitly said otherwise — the fail-safe
    // direction, applied to follow-ups too so an overflow row can't be more
    // public than the message it overflowed from.
    const finalReply = withAudience(reply);
    // One gentle note, once, when we are guessing UTC — a day bucketed wrong is
    // a wrong answer, but it is not an emergency.
    if (ctx.zone.shouldMentionGuess()) {
      finalReply.text = `${finalReply.text}\n\n${copy.general.noTimezone()}`;
    }
    await guarded.finish(finalReply);
    return finalReply;
  }

  return {
    async handleCommand(inv): Promise<Reply> {
      const spec = findRequiresLink(inv.command);
      return withCtx(
        inv.platform,
        inv.caps,
        inv.reply,
        inv.signal,
        spec,
        (ctx) => dispatchCommand(ctx, inv.command, inv.subcommand, inv.args),
      );
    },

    async handleAction(inv): Promise<Reply> {
      const decoded = decodeAction(inv.actionId);
      if (!decoded) {
        // An unknown version or kind. The person pressed something real; it is
        // just older than this build.
        const reply: Reply = {
          text: copy.general.staleButton(),
          audience: "private",
        };
        await inv.reply.finish(reply);
        return reply;
      }

      // Every button belongs to somebody's own data, so a press always needs a
      // session — there is no unlinked action.
      return withCtx(
        inv.platform,
        inv.caps,
        inv.reply,
        inv.signal,
        true,
        async (ctx) => {
          const action = await resolveRef(ctx, decoded);
          if (!action) return { text: copy.general.staleButton() };
          return dispatchAction(ctx, action, inv.values);
        },
      );
    },
  };

  /** A `ref` is an envelope around an action too big to encode inline. Unwrap
   *  it here so no spec ever sees one. `peek`, not `take`: the action's own
   *  handler may consume a nonce of its own, and a button that is pressed twice
   *  should fail on ITS rules rather than on the envelope's. */
  async function resolveRef(
    ctx: BotCtx,
    action: BotAction,
  ): Promise<BotAction | null> {
    if (action.kind !== "ref") return action;
    const payload = await ctx.store.peek(action.nonce);
    if (!payload || typeof payload !== "object") return null;
    const inner = payload as BotAction;
    return inner.kind === action.of ? inner : null;
  }
}

/** Apply the private default through the whole reply tree. */
function withAudience(reply: Reply): Reply {
  const audience = reply.audience ?? "private";
  return {
    ...reply,
    audience,
    ...(reply.followUps
      ? {
          followUps: reply.followUps.map((r) => ({
            ...withAudience(r),
            audience: r.audience ?? audience,
          })),
        }
      : {}),
  };
}

/** Look up whether a command needs a session, defaulting to yes for anything
 *  unrecognised — an unknown name must not become an unguarded path. */
function findRequiresLink(command: string): boolean {
  const spec = BOT_COMMANDS.find((c) => c.name === command);
  return spec ? spec.requiresLink !== false : true;
}
