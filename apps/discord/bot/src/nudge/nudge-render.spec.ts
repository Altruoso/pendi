import { MemoryPendingActionStore, decodeAction } from '@pendi/bot-core';
import { type ChatNudgeEnvelope, toChatNudgeData } from '@pendi/events';
import { capabilitiesFor, renderReply } from '../render/renderer';
import { nudgePath, nudgeUrl } from './nudge-links';
import { START_FOCUS_LABEL, nudgeReply } from './nudge-render';

const ORIGIN = 'https://app.pendi.io';

function nudge(
  kind: string,
  data: Partial<ChatNudgeEnvelope['data']> = {},
  over: Partial<ChatNudgeEnvelope> = {},
): ChatNudgeEnvelope {
  return {
    platform: 'discord',
    platformUserId: '1234567890',
    title: 'Deep Work starts in 10 minutes',
    body: 'Your afternoon block is coming up.',
    data: { kind, ...data } as ChatNudgeEnvelope['data'],
    ...over,
  };
}

/** Draw a nudge the way the service does, so the assertions are about the
 *  message a person actually receives rather than an intermediate shape. */
async function draw(envelope: ChatNudgeEnvelope) {
  const rendered = await renderReply(
    nudgeReply(envelope, ORIGIN),
    capabilitiesFor(false),
    new MemoryPendingActionStore(),
  );
  return rendered.primary;
}

describe('nudgeReply — the words belong to the API', () => {
  it('draws the notice as one embed, titled and bodied', async () => {
    const message = await draw(nudge('planBlock'));
    expect(message.embeds).toHaveLength(1);
    expect(message.embeds[0].title).toBe('Deep Work starts in 10 minutes');
    expect(message.embeds[0].description).toBe(
      'Your afternoon block is coming up.',
    );
  });

  it('never says the title twice', async () => {
    // `text` carries title AND body so a text-only surface says everything; the
    // renderer folds the repeated first line away. Neither half may print the
    // heading a second time.
    const message = await draw(nudge('planBlock'));
    expect(message.content).toBe('');
    expect(message.embeds[0].description).not.toContain(
      'Deep Work starts in 10 minutes',
    );
  });

  it('keeps every word when there is no title to hang them on', () => {
    const reply = nudgeReply(
      nudge('story', {}, { title: '', body: 'Sam posted something.' }),
      ORIGIN,
    );
    // No card: an embed with an empty title is a message Discord may refuse
    // outright, and a refused message shows the person nothing.
    expect(reply.card).toBeUndefined();
    expect(reply.text).toBe('Sam posted something.');
  });

  it('carries the whole notice in `text`, for a surface with no embeds', () => {
    const reply = nudgeReply(nudge('planBlock'), ORIGIN);
    expect(reply.text).toBe(
      'Deep Work starts in 10 minutes\nYour afternoon block is coming up.',
    );
  });
});

describe('nudgeReply — the affordances', () => {
  it('offers a plan block a real focus timer, and a typed door to it', async () => {
    const message = await draw(nudge('planBlock', { entityId: 'blk-1' }));
    const buttons = message.components[0].components;
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toMatchObject({ label: START_FOCUS_LABEL });

    // The button is a REAL core action, not a label — pressing it routes
    // through the same dispatch a typed `/focus start` reaches.
    const custom = (buttons[0] as { custom_id: string }).custom_id;
    expect(decodeAction(custom)).toEqual({ kind: 'pomodoro.ctl', op: 'start' });

    const reply = nudgeReply(nudge('planBlock', { entityId: 'blk-1' }), ORIGIN);
    expect(reply.actions?.[0].textFallback).toBe('/focus start');
  });

  it('gives every other kind exactly one door, and no dead verb', async () => {
    for (const kind of [
      'message',
      'friendRequest',
      'friendAccepted',
      'circleInvite',
      'story',
      'project',
      'planTogether',
      'reminder',
      'comparison',
      'mediaComparison',
      'dayBrief',
      'mediaRelease',
      'rhythmNudge',
    ]) {
      const message = await draw(nudge(kind, { entityId: 'x' }));
      const buttons = message.components[0].components;
      expect(buttons).toHaveLength(1);
      // A link button carries a url and no custom id: it needs no session and
      // cannot go stale, so it works for somebody whose link lapsed.
      expect(buttons[0]).toMatchObject({ url: expect.any(String) });
      expect(buttons[0]).not.toHaveProperty('custom_id');
    }
  });

  it('gives every button a way to be reached without pressing it', () => {
    for (const kind of ['planBlock', 'comparison', 'message']) {
      const reply = nudgeReply(nudge(kind, { entityId: 'x' }), ORIGIN);
      for (const button of reply.actions ?? []) {
        expect(button.textFallback.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('renders an unknown kind rather than dropping it', async () => {
    // `kind` is an OPEN set: a kind added after this bot shipped must still
    // arrive as a message, because the API already wrote the words.
    const message = await draw(nudge('someFutureKind'));
    expect(message.embeds[0].title).toBe('Deep Work starts in 10 minutes');
    expect(message.components[0].components).toHaveLength(1);
    expect(message.components[0].components[0]).toMatchObject({
      url: `${ORIGIN}/`,
    });
  });
});

describe('nudgePath — only a target the wire can actually address', () => {
  it('opens the day ON the block, degrading a field at a time', () => {
    expect(nudgePath('planBlock', 'uid-1', '2026-08-12')).toBe(
      '/?d=2026-08-12&w=your-day&focus=uid-1',
    );
    expect(nudgePath('planBlock', 'uid-1')).toBe('/?w=your-day&focus=uid-1');
    expect(nudgePath('planBlock', undefined, '2026-08-12')).toBe(
      '/?d=2026-08-12&w=your-day',
    );
    // A malformed date is dropped rather than trusted into the query.
    expect(nudgePath('planBlock', 'uid-1', 'not-a-date')).toBe(
      '/?w=your-day&focus=uid-1',
    );
  });

  it('opens the comparison itself, and its list without an id', () => {
    expect(nudgePath('comparison', 'cmp-1')).toBe('/social/compare/cmp-1');
    expect(nudgePath('comparison')).toBe('/social');
  });

  it('opens a MEDIA comparison on its own route, never the tracker one', () => {
    // Two tables, two routes. Sending this id to `/social/compare` would resolve
    // it against tracker comparisons — a page about somebody else's rows, or a
    // 404, and no way for a reader to tell which.
    expect(nudgePath('mediaComparison', 'mcmp-1')).toBe('/social/watch/mcmp-1');
    // The same guard as its neighbour, and it stays whatever any one publisher
    // currently sends: the set of publishers grows without this file being told.
    expect(nudgePath('mediaComparison')).toBe('/social');
  });

  it('escapes an id rather than pasting it into a URL', () => {
    expect(nudgePath('comparison', 'a/b?c')).toBe('/social/compare/a%2Fb%3Fc');
    expect(nudgePath('mediaComparison', 'a/b?c')).toBe(
      '/social/watch/a%2Fb%3Fc',
    );
    expect(nudgePath('planBlock', 'a&b')).toBe('/?w=your-day&focus=a%26b');
  });

  it('sends a reminder to the list, and does NOT smuggle its id into the URL', () => {
    // A reminder's `entityId` is a `reminder`-table id and no route consumes
    // it; putting it in a link would imply a landing that does not happen.
    expect(nudgePath('reminder', 'rem-1')).toBe('/todos');
  });

  it('sends planTogether to the list, because it cannot tell what it holds', () => {
    // Hangout or meetup is distinguished only by `circleId`, which the
    // narrowing drops. Guessing would be wrong about half of them.
    expect(nudgePath('planTogether', 'hangout-or-meetup')).toBe('/social');
  });

  it('lands every id-less kind on the surface that lists it', () => {
    expect(nudgePath('message')).toBe('/social');
    expect(nudgePath('friendRequest')).toBe('/social');
    expect(nudgePath('friendAccepted')).toBe('/social');
    expect(nudgePath('circleInvite')).toBe('/social');
    expect(nudgePath('story')).toBe('/social');
    expect(nudgePath('project')).toBe('/projects');
    expect(nudgePath('mediaRelease')).toBe('/life?tab=you');
    expect(nudgePath('dayBrief')).toBe('/');
  });

  it('sends a rhythm nudge to Life › You, id or no id', () => {
    // Life › You is where rhythms are listed and edited, and no page exists for
    // a single one — so this is the target rather than a fallback from one, and
    // an `entityId` a publisher sends is deliberately not read.
    expect(nudgePath('rhythmNudge')).toBe('/life?tab=you');
    expect(nudgePath('rhythmNudge', 'rhy-1')).toBe('/life?tab=you');
  });

  it('gives an unknown kind a working door', () => {
    expect(nudgePath('someFutureKind')).toBe('/');
  });

  it('builds a full URL on the deployment web origin', () => {
    expect(nudgeUrl(ORIGIN, 'comparison', 'cmp-1')).toBe(
      'https://app.pendi.io/social/compare/cmp-1',
    );
  });
});

describe('a watching-together invitation still arrives as `comparison`', () => {
  /** Push `data` exactly as the API builds it, narrowed the way the sink
   *  narrows it — so these assertions are about the bytes that really arrive,
   *  not about a shape written here to agree with the assertion. */
  function arriving(data: Record<string, string>) {
    return nudge('comparison', toChatNudgeData(data as never));
  }

  it('opens a TRACKER comparison on the comparison itself', () => {
    // `tracker-comparisons.service.ts` sends the row id as `entityId`.
    const reply = nudgeReply(
      arriving({
        kind: 'comparison',
        entityId: 'cmp-1',
        actorId: 'u-2',
        collapseKey: 'comparison-invite-cmp-1',
      }),
      ORIGIN,
    );
    expect(reply.actions?.at(-1)?.url).toBe(`${ORIGIN}/social/compare/cmp-1`);
  });

  it('lands a MEDIA comparison on /social rather than on an undefined id', () => {
    // `media-comparisons.service.ts` sends NO `entityId` on purpose: THIS kind's
    // route addresses the tracker table, so a media id would resolve against the
    // wrong rows. Interpolating what is absent would put the literal string
    // "undefined" in the URL of every watching-together invitation — a button
    // that leads nowhere, which is worse than no button at all.
    //
    // A `mediaComparison` kind now exists and `/social/watch/:id` takes its id,
    // so that publisher can stop withholding it. This case does not retire when
    // it does: payloads saying `comparison` with no id are already in inbox rows
    // and on devices, and they must keep landing somewhere true forever.
    const reply = nudgeReply(
      arriving({
        kind: 'comparison',
        actorId: 'u-2',
        collapseKey: 'media-comparison-invite-mc-1',
      }),
      ORIGIN,
    );
    const url = reply.actions?.at(-1)?.url ?? '';
    expect(url).toBe(`${ORIGIN}/social`);
    expect(url).not.toContain('undefined');
  });

  it('carries no Pendi user id into the message, from either publisher', () => {
    // Both publishers put `actorId` in the push bag and interpolate it into the
    // "joined" collapse key. The narrowing is an allowlist and the key travels
    // as a digest, so neither reaches the wire — asserted here because this
    // adapter is the surface where such a leak would become visible.
    const data = toChatNudgeData({
      kind: 'comparison',
      actorId: 'u-secret',
      collapseKey: 'media-comparison-joined-mc-1-u-secret',
    } as never);
    expect(JSON.stringify(data)).not.toContain('u-secret');
  });
});
