// Test doubles shared across the suite.
//
// The client fake is a structural partial cast, following the precedent in the
// native shell's local API (`impl as unknown as PendiApi`): `PendiClient` has
// several hundred methods and a test needs four, so implementing the interface
// honestly would bury the thing under test. The cast is safe HERE because a
// test that calls an unstubbed method gets a clear "is not a function" rather
// than a wrong answer.

import type { PendiClient } from "@pendi/client";
import type { BotCtx, RuntimeLinks } from "../ctx";
import { MemoryPendingActionStore, type ReplyPort } from "../ports";
import type { Reply, ReplyCapabilities } from "../replies";

export const RICH_CAPS: ReplyCapabilities = {
  tier: "rich",
  ephemeral: true,
  edits: true,
  maxButtons: 5,
};

export const TEXT_CAPS: ReplyCapabilities = {
  tier: "text",
  ephemeral: false,
  edits: false,
  maxButtons: 0,
};

export const BUTTON_CAPS: ReplyCapabilities = {
  tier: "buttons",
  ephemeral: true,
  edits: true,
  maxButtons: 3,
};

export const LINKS: RuntimeLinks = {
  upgradeUrl: "https://pendi.test/plans",
  appUrl: "https://pendi.test/app",
};

/** Records everything an adapter would have rendered. */
export class RecordingReplyPort implements ReplyPort {
  readonly updates: Reply[] = [];
  readonly finishes: Reply[] = [];

  async update(reply: Reply): Promise<void> {
    this.updates.push(reply);
  }
  async finish(reply: Reply): Promise<void> {
    this.finishes.push(reply);
  }
  /** The reply the person ends up seeing. */
  get final(): Reply | undefined {
    return this.finishes[this.finishes.length - 1];
  }
}

export function fakeClient(stub: Partial<PendiClient>): PendiClient {
  return stub as unknown as PendiClient;
}

/** A context with everything stubbed to something harmless, overridable per
 *  test. Zone is fixed so date assertions don't drift with the wall clock. */
export function fakeCtx(over: Partial<BotCtx> = {}): BotCtx {
  const port = new RecordingReplyPort();
  return {
    platform: { kind: "discord", userId: "u1" },
    link: {
      linked: true,
      pendiUserId: "user:1",
      token: "t",
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
      timezone: "Asia/Kolkata",
    },
    api: fakeClient({}),
    caps: RICH_CAPS,
    zone: {
      timezone: "Asia/Kolkata",
      today: () => "2026-08-11",
      nowMin: () => 600,
      shouldMentionGuess: () => false,
    },
    reply: port,
    store: new MemoryPendingActionStore(),
    links: LINKS,
    unlink: async () => {},
    ...over,
  };
}

/** Build an async generator from a fixed list — the shape `chatStream` and
 *  `subscribeUpdates` have. */
export async function* scripted<T>(events: T[]): AsyncGenerator<T> {
  for (const e of events) yield e;
}
