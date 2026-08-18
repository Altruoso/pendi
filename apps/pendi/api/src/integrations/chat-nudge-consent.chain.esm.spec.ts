// The chat-nudge permission, from the box that grants it to the switch that
// takes it back — one chain, not three units.
//
// **Why this file exists.** The consent was built in two halves that could not
// see each other. One branch added `ApproveIntegrationLinkRequest.chatNudges`,
// `IntegrationsService.approve`'s write and the sink that reads it; the other
// added the Settings row that withdraws it. Each was verified on its own, and
// each unit test that covers a step here already passes in isolation — which is
// exactly the situation where a chain breaks without any of them noticing. The
// step that no unit can check is the JOIN: that the blob `approve` writes is the
// blob the sink reads, under the same key, through the same schema, and that a
// later write from a completely different service still lands in the same place.
//
// So there is ONE prefs store and ONE link store behind all three actors, and
// every actor is the real production class. Nothing here asserts against a
// literal somebody typed twice.
//
// **What it deliberately does not reach.** The browser half — the unticked box
// and the body it builds — lives in `@pendi/app-core`, which this package does
// not depend on and should not. Its assertions are in
// `integrations-view.test.ts`, and the contract joining the two sides is
// `ApproveIntegrationLinkRequest`, parsed here at the door exactly as the API
// parses it. That is the same arrangement as the publisher/consumer nudge seam,
// where `chat-nudge.seam.spec.ts` and the bot's `nudge-seam.spec.ts` meet at a
// shared envelope rather than importing each other.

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

/** An ordinary notice, in a category that is neither billing-excluded nor
 *  quiet-hours exempt, so the only gate under test is the opt-in. */
const payload: PushPayload = {
  title: 'Deep Work',
  body: 'starts in 10 minutes',
  data: { kind: 'planBlock', entityId: 'b1' },
};

/**
 * The world the three actors share.
 *
 * `prefs` and `links` are plain objects on purpose: every read below goes
 * through them, so "the sink saw what approve wrote" is a property of the test's
 * structure rather than an assertion it could get wrong.
 */
function world() {
  const prefs: Record<string, Record<string, boolean>> = {};
  const links: Record<string, IntegrationLink[]> = {};
  const published: ChatNudgeEnvelope[] = [];
  /** Every id list the sink asked the link table about. Empty after a call
   *  means the sink never got past gate 1. */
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
    // No stored window, so the sink's third gate is out of the picture and the
    // opt-in is the only thing that can stop a nudge.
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

  /** The Settings row's own write path — the real service, whose `setPrefs`
   *  merges rather than replaces. `{ chatNudges: v }` is exactly the body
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

/** Approve the pending code, through the same schema the controller applies. A
 *  body the browser could not have produced is not a test of this chain. */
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

    // The write landed where the SINK looks, not merely somewhere.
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

    // The Settings row, flipping one key. Nothing else is sent.
    await w.settings.setPrefs(USER, { chatNudges: false });

    w.published.length = 0;
    w.linkReads.length = 0;
    expect(await w.nudge()).toBe(0);
    expect(w.published).toHaveLength(0);

    // GATE 1 specifically. `getPrefsForUsers` filtered the batch to nobody and
    // returned before `listForUsers` — so a nudge that stopped anywhere later
    // (an empty link map, a quiet window) would show up here as a read that
    // happened. Counting only the published envelopes cannot tell them apart.
    expect(w.linkReads).toEqual([]);
  });

  it('leaves the link alone, so saying yes again needs no re-linking', async () => {
    const w = world();
    await approve(w, true);
    await w.settings.setPrefs(USER, { chatNudges: false });
    expect(await w.nudge()).toBe(0);

    // The connection is still there — withdrawing the permission is not
    // quitting the room. Nothing above consumed a code to get back here.
    expect(w.links[USER]).toHaveLength(1);
    expect(w.links[USER][0]).toMatchObject({ platformUserId: '9001' });

    w.published.length = 0;
    await w.settings.setPrefs(USER, { chatNudges: true });
    expect(await w.nudge()).toBe(1);
    expect(w.published).toHaveLength(1);
  });

  it('keeps every other choice the person had already made', async () => {
    // `enableChatNudges` merges onto the resolved blob rather than writing
    // `{ chatNudges: true }` alone. Blind-replacing would un-mute everything
    // this person had ever silenced, from a page that never mentioned them.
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
    // Still a real, usable connection — the two consents are separate.
    expect(w.links[USER]).toHaveLength(1);
  });

  it('cannot revoke a yes given earlier, because unticking is not a no', async () => {
    // The semantic the copy on both pages depends on. `chatNudges` is one
    // account-wide switch while the approval card is about one link, so
    // approving a SECOND account with the box alone must not silence the first.
    // `approve` acts only `if (req.chatNudges)`, and the browser omits the field
    // entirely rather than sending `false` — either half alone would be enough,
    // and this asserts the pair.
    const w = world();
    await approve(w, true);
    expect(resolveNotificationPrefs(w.prefs[USER]).chatNudges).toBe(true);

    // A fresh code for a second account, box untouched.
    const second = world();
    second.prefs[USER] = w.prefs[USER];
    await approve(second);

    expect(resolveNotificationPrefs(second.prefs[USER]).chatNudges).toBe(true);
    expect(await second.nudge()).toBe(1);
  });

  it('records no false on the wire for an untouched box', () => {
    // What the browser is allowed to send. `false` and absent mean the same
    // thing to the API, so a `false` would be a no-op dressed as an instruction
    // — and the first person to read a captured payload would conclude that
    // unticking revokes. The browser-side omission is pinned in
    // `integrations-view.test.ts`; this is the schema agreeing it is legal.
    const body = ApproveIntegrationLinkRequest.parse({ code: CODE });
    expect(body.chatNudges).toBeUndefined();
  });
});
