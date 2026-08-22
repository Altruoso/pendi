// The chat-nudge permission from the box that grants it to the switch that takes
// it back. The step no unit test can reach is the JOIN — that the blob `approve`
// writes is the blob the sink reads, under the same key, and that a later write
// from a different service lands in the same place — so all three actors are the
// real production classes over ONE prefs store and ONE link store.
//
// The browser half lives in `@pendi/app-core`, which this package does not
// depend on; `integrations-view.test.ts` asserts it, and the two sides meet at
// `ApproveIntegrationLinkRequest`.

import { createHash } from 'node:crypto';
import {
  ApproveIntegrationLinkRequest,
  resolveNotificationPrefs,
  type IntegrationLink,
} from '@pendi/types';
import type { IntegrationLinkInput } from '@pendi/data';
import type { ChatNudgeEnvelope } from '@pendi/events';
import { BusChatNudgeSink } from '../notifications/chat-nudge.sink';
import { NotificationsService } from '../notifications/notifications.service';
import type { PushPayload } from '../notifications/senders/sender';
import { IntegrationsService } from './integrations.service';

const USER = 'usr_chain_01';
const CODE = 'CODE-FROM-THE-BOT';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** A category that is neither billing-excluded nor quiet-hours exempt, so the
 *  opt-in is the only gate under test. */
const payload: PushPayload = {
  title: 'Deep Work',
  body: 'starts in 10 minutes',
  data: { kind: 'planBlock', entityId: 'b1' },
};

/** `prefs` and `links` are plain objects on purpose: every read goes through
 *  them, so "the sink saw what approve wrote" is a property of the structure
 *  rather than an assertion that could be written wrong. */
function world() {
  const prefs: Record<string, Record<string, boolean>> = {};
  const links: Record<string, IntegrationLink[]> = {};
  const published: ChatNudgeEnvelope[] = [];
  /** Empty after a call means the sink never got past gate 1. */
  const linkReads: string[][] = [];

  let pending: {
    codeHash: string;
    platform: 'discord';
    platformUserId: string;
    label: string;
    expiresAt: string;
    createdAt: string;
  } | null = {
    codeHash: sha256(CODE),
    platform: 'discord',
    platformUserId: '9001',
    label: '@sam',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    createdAt: '2026-08-01T00:00:00.000Z',
  };

  const linkRepo = {
    consumeRequest: async (hash: string) => {
      // Single-use, like the real one: spent by the attempt.
      if (!pending || pending.codeHash !== hash) return null;
      const row = pending;
      pending = null;
      return row;
    },
    upsertLink: async (userId: string, input: IntegrationLinkInput) => {
      const link: IntegrationLink = {
        id: 'l1',
        platform: input.platform,
        platformUserId: input.platformUserId,
        ...(input.label ? { label: input.label } : {}),
        ...(input.timezone ? { timezone: input.timezone } : {}),
        createdAt: '2026-08-01T00:00:01.000Z',
      };
      links[userId] = [link];
      return { link };
    },
    listForUsers: async (ids: string[]) => {
      linkReads.push(ids);
      const out = new Map<string, IntegrationLink[]>();
      for (const id of ids) if (links[id]?.length) out.set(id, links[id]);
      return out;
    },
  };

  const notificationRepo = {
    getPrefs: async (userId: string) => prefs[userId] ?? null,
    setPrefs: async (userId: string, blob: Record<string, boolean>) => {
      prefs[userId] = blob;
    },
    getPrefsForUsers: async (ids: string[]) =>
      new Map(
        ids.flatMap((id) => (prefs[id] ? [[id, prefs[id]] as const] : [])),
      ),
    // No stored window, so the sink's third gate cannot be what stops a nudge.
    getQuietHours: async () => null,
  };

  const integrations = new IntegrationsService(
    linkRepo as never,
    {} as never,
    {} as never,
    { get: () => 'https://pendi.example' } as never,
    {} as never,
    notificationRepo as never,
    { emitToUser: () => {} } as never,
  );

  const sink = new BusChatNudgeSink(
    linkRepo as never,
    {
      sendChatNudge: (n: ChatNudgeEnvelope) => {
        published.push(n);
      },
    } as never,
    notificationRepo as never,
    { get: async () => null } as never,
  );

  /** The Settings row's own write path. `{ chatNudges: v }` is exactly the body
   *  `prefsPatch` builds in `@pendi/app-core`. */
  const settings = new NotificationsService(
    {} as never,
    notificationRepo as never,
    {} as never,
    {} as never,
    {} as never,
    { nudgeUsers: async () => 0 } as never,
  );

  const nudge = () => sink.nudgeUsers([USER], payload, 'planBlocks');

  return {
    prefs,
    links,
    published,
    linkReads,
    integrations,
    sink,
    settings,
    nudge,
  };
}

/** Through the same schema the controller applies: a body the browser could not
 *  have produced is not a test of this chain. */
const approve = (w: ReturnType<typeof world>, chatNudges?: boolean) =>
  w.integrations.approve(
    USER,
    ApproveIntegrationLinkRequest.parse({
      code: CODE,
      timezone: 'Asia/Kolkata',
      ...(chatNudges ? { chatNudges: true } : {}),
    }),
  );

describe('the chat-nudge consent, end to end', () => {
  it('ticks the box, and the DMs start', async () => {
    const w = world();
    await approve(w, true);

    expect(resolveNotificationPrefs(w.prefs[USER]).chatNudges).toBe(true);

    expect(await w.nudge()).toBe(1);
    expect(w.published).toHaveLength(1);
    expect(w.published[0]).toMatchObject({
      platform: 'discord',
      platformUserId: '9001',
      title: 'Deep Work',
    });
  });

  it('turns it off in Settings, and the sink stops at the first gate', async () => {
    const w = world();
    await approve(w, true);
    expect(await w.nudge()).toBe(1);

    await w.settings.setPrefs(USER, { chatNudges: false });

    w.published.length = 0;
    w.linkReads.length = 0;
    expect(await w.nudge()).toBe(0);
    expect(w.published).toHaveLength(0);

    // GATE 1 specifically: a nudge that stopped anywhere later (an empty link
    // map, a quiet window) would show up here as a read that happened, and
    // counting published envelopes cannot tell the two apart.
    expect(w.linkReads).toEqual([]);
  });

  it('leaves the link alone, so saying yes again needs no re-linking', async () => {
    const w = world();
    await approve(w, true);
    await w.settings.setPrefs(USER, { chatNudges: false });
    expect(await w.nudge()).toBe(0);

    expect(w.links[USER]).toHaveLength(1);
    expect(w.links[USER][0]).toMatchObject({ platformUserId: '9001' });

    w.published.length = 0;
    await w.settings.setPrefs(USER, { chatNudges: true });
    expect(await w.nudge()).toBe(1);
    expect(w.published).toHaveLength(1);
  });

  it('keeps every other choice the person had already made', async () => {
    // Blind-replacing would un-mute everything this person had ever silenced,
    // from a page that never mentioned those categories.
    const w = world();
    await w.settings.setPrefs(USER, { stories: false, planBlocks: false });
    await approve(w, true);

    const stored = resolveNotificationPrefs(w.prefs[USER]);
    expect(stored.chatNudges).toBe(true);
    expect(stored.stories).toBe(false);
    expect(stored.planBlocks).toBe(false);
  });
});

describe('the box only ever grants', () => {
  it('sends nothing at all when it was left unticked', async () => {
    const w = world();
    await approve(w);

    expect(w.prefs[USER]).toBeUndefined();
    expect(await w.nudge()).toBe(0);
    expect(w.published).toHaveLength(0);
    // Still a real, usable connection: the two consents are separate.
    expect(w.links[USER]).toHaveLength(1);
  });

  it('cannot revoke a yes given earlier, because unticking is not a no', async () => {
    // `chatNudges` is one account-wide switch while the approval card is about
    // one link, so approving a SECOND account with the box unticked must not
    // silence the first. Two halves guard it — `approve` acts only
    // `if (req.chatNudges)`, and the browser omits the field rather than sending
    // `false` — and this asserts the pair.
    const w = world();
    await approve(w, true);
    expect(resolveNotificationPrefs(w.prefs[USER]).chatNudges).toBe(true);

    // A fresh code for a second account, carrying the first's stored prefs.
    const second = world();
    second.prefs[USER] = w.prefs[USER];
    await approve(second);

    expect(resolveNotificationPrefs(second.prefs[USER]).chatNudges).toBe(true);
    expect(await second.nudge()).toBe(1);
  });

  it('records no false on the wire for an untouched box', () => {
    // `false` and absent mean the same thing to the API, so a `false` would be a
    // no-op dressed as an instruction and the first person to read a captured
    // payload would conclude that unticking revokes.
    const body = ApproveIntegrationLinkRequest.parse({ code: CODE });
    expect(body.chatNudges).toBeUndefined();
  });
});
