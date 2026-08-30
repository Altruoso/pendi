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
import {
  MemoryPendingActionStore,
  type BotLog,
  type LogFields,
  type ReplyPort,
} from "../ports";
import type { Reply, ReplyCapabilities } from "../replies";
import { nowMinutes, today } from "../time";

/**
 * The one instant the fixture person is standing on: Tuesday 11 August 2026,
 * 10:00 in Kolkata.
 *
 * **Every clock answer below is derived from this, never spelled beside it.**
 * A hand-written `today: () => "2026-08-11"` next to a hand-written
 * `nowMs: () => <some ms>` is two facts that can disagree, and the disagreement
 * does not show up as a broken fixture — it shows up as a command refusing a
 * time that has not happened yet, five files away.
 */
export const FIXTURE_NOW_MS = Date.parse("2026-08-11T04:30:00.000Z");

/** The zone the fixture person is in. */
export const FIXTURE_ZONE = "Asia/Kolkata";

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

/** A {@link BotLog} that keeps what it was told, so a test can assert on the
 *  breadcrumb a failure leaves rather than on the apology it produces. */
export class RecordingLog implements BotLog {
  readonly lines: {
    level: "info" | "error";
    event: string;
    err?: unknown;
    fields?: LogFields;
  }[] = [];

  info(event: string, fields?: LogFields): void {
    this.lines.push({ level: "info", event, ...(fields ? { fields } : {}) });
  }
  error(event: string, err: unknown, fields?: LogFields): void {
    this.lines.push({
      level: "error",
      event,
      err,
      ...(fields ? { fields } : {}),
    });
  }
  events(level?: "info" | "error"): string[] {
    return this.lines
      .filter((l) => !level || l.level === level)
      .map((l) => l.event);
  }
}

/** A context with everything stubbed to something harmless, overridable per
 *  test. `zone` answers all three of its questions — day, minute AND instant —
 *  from {@link FIXTURE_NOW_MS}, so a handler that asks the time gets the
 *  fixture's answer whichever of the three it asks for, and whatever the wall
 *  clock says. */
export function fakeCtx(over: Partial<BotCtx> = {}): BotCtx {
  const port = new RecordingReplyPort();
  const at = new Date(FIXTURE_NOW_MS);
  return {
    platform: { kind: "discord", userId: "u1" },
    link: {
      linked: true,
      pendiUserId: "user:1",
      token: "t",
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
      timezone: FIXTURE_ZONE,
    },
    api: fakeClient({}),
    caps: RICH_CAPS,
    zone: {
      timezone: FIXTURE_ZONE,
      today: () => today(FIXTURE_ZONE, at),
      nowMin: () => nowMinutes(FIXTURE_ZONE, at),
      nowMs: () => FIXTURE_NOW_MS,
      shouldMentionGuess: () => false,
    },
    reply: port,
    store: new MemoryPendingActionStore(),
    log: new RecordingLog(),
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
