import type { ChatNudgeEnvelope } from '@pendi/events';
import type { IntegrationLink, NotificationCategory } from '@pendi/types';
import { BusChatNudgeSink } from './chat-nudge.sink';
import { NotificationsService } from './notifications.service';
import type { PushPayload } from './senders/sender';

/**
 * The chat channel: the three gates it owns, and the person it exists for.
 *
 * Every one of these tests is about NOT sending, or about sending to somebody
 * the device fan-out cannot reach — which are the two things no other layer can
 * check. The gates in particular are silent when they break: a sink that
 * forgets the opt-in speaks first to everybody who ever linked an account to run
 * a command, and nothing anywhere reports it.
 *
 * The population that matters most is the DEVICE-LESS user. They have no
 * `device_token` row, so the notifier's own quiet-hours pass can never place
 * them in time and its `if (!tokens.length)` guard returns before any fan-out
 * that sits after it. They are the reason this channel exists, and the reason
 * two of these tests drive the real `NotificationsService` rather than the sink
 * alone: the unit passing says nothing about where it was called from.
 */

const link = (over: Partial<IntegrationLink> = {}): IntegrationLink => ({
  id: 'l1',
  platform: 'discord',
  platformUserId: '9001',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const payload: PushPayload = {
  title: 'Deep Work',
  body: 'starts in 10 minutes',
  data: { kind: 'planBlock', entityId: 'b1' },
};

/** Fakes for the four reads/writes the sink makes, each recording its calls. */
function harness(opts: {
  prefs?: Record<string, Record<string, boolean>>;
  links?: Record<string, IntegrationLink[]>;
  quiet?: Record<string, { enabled: boolean; from: string; to: string }>;
  profileZone?: Record<string, string>;
  linksThrow?: boolean;
}) {
  const published: ChatNudgeEnvelope[] = [];
  const linkCalls: string[][] = [];
  const commands = {
    sendChatNudge: (n: ChatNudgeEnvelope) => {
      published.push(n);
    },
  };
  const links = {
    listForUsers: jest.fn(async (ids: string[]) => {
      linkCalls.push(ids);
      if (opts.linksThrow) throw new Error('surreal is having a moment');
      const out = new Map<string, IntegrationLink[]>();
      for (const id of ids) {
        const rows = opts.links?.[id];
        if (rows?.length) out.set(id, rows);
      }
      return out;
    }),
  };
  const notifications = {
    getPrefsForUsers: jest.fn(
      async (ids: string[]) =>
        new Map(
          ids.flatMap((id) =>
            opts.prefs?.[id] ? [[id, opts.prefs[id]] as const] : [],
          ),
        ),
    ),
    getQuietHours: jest.fn(async (id: string) => opts.quiet?.[id] ?? null),
  };
  const profiles = {
    get: jest.fn(async (id: string) =>
      opts.profileZone?.[id]
        ? { location: { timezone: opts.profileZone[id] } }
        : null,
    ),
  };
  const sink = new BusChatNudgeSink(
    links as never,
    commands as never,
    notifications as never,
    profiles as never,
  );
  return { sink, published, links, notifications, profiles, linkCalls };
}

/** Opted in, one Discord link, no quiet window — the ordinary happy path. */
const willing = (userId = 'u1', over: Partial<IntegrationLink> = {}) => ({
  prefs: { [userId]: { chatNudges: true } },
  links: { [userId]: [link(over)] },
});

describe('BusChatNudgeSink', () => {
  describe('gate 1 — the chatNudges opt-in', () => {
    it('says nothing to a linked user who never opted in', async () => {
      // The population this protects is everybody who linked an account BEFORE
      // nudges existed: they linked it so they could ask the bot things, and
      // reading that as permission to start DMing them would be inventing a
      // consent nobody gave.
      const h = harness({ prefs: {}, links: { u1: [link()] } });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'planBlocks'),
      ).resolves.toBe(0);
      expect(h.published).toEqual([]);
      // And it never even looked their links up — the switch is off, so there
      // is nothing to resolve.
      expect(h.links.listForUsers).not.toHaveBeenCalled();
    });

    it('treats an explicit false exactly as an absent blob', async () => {
      const h = harness({
        prefs: { u1: { chatNudges: false } },
        links: { u1: [link()] },
      });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'planBlocks'),
      ).resolves.toBe(0);
      expect(h.published).toEqual([]);
    });

    it('speaks to the opted-in half of a mixed audience only', async () => {
      const h = harness({
        prefs: { yes: { chatNudges: true }, no: { chatNudges: false } },
        links: { yes: [link()], no: [link({ platformUserId: 'nope' })] },
      });
      await expect(
        h.sink.nudgeUsers(['yes', 'no'], payload, 'planBlocks'),
      ).resolves.toBe(1);
      expect(h.published.map((n) => n.platformUserId)).toEqual(['9001']);
      // The link read is batched, and asks only about the people who said yes.
      expect(h.linkCalls).toEqual([['yes']]);
    });
  });

  describe('gate 2 — the excluded categories', () => {
    it('withholds billing from a user who opted in and is linked', async () => {
      // `billing` is the one category with no NotificationPrefs key at all, so
      // it cannot be silenced. A category nobody can switch off must not reach
      // a channel whose only opt-out is disconnecting the account.
      const h = harness(willing());
      await expect(h.sink.nudgeUsers(['u1'], payload, 'billing')).resolves.toBe(
        0,
      );
      expect(h.published).toEqual([]);
    });

    it('withholds it before making a single read', async () => {
      // Cheapest and most absolute: no read below the exclusion can change the
      // answer, so none of them happen.
      const h = harness(willing());
      await h.sink.nudgeUsers(['u1'], payload, 'billing');
      expect(h.notifications.getPrefsForUsers).not.toHaveBeenCalled();
      expect(h.links.listForUsers).not.toHaveBeenCalled();
    });

    it('still carries every other category', async () => {
      const h = harness(willing());
      for (const category of [
        'planBlocks',
        'reminders',
        'messages',
        'mediaReleases',
      ] as NotificationCategory[]) {
        const n = await h.sink.nudgeUsers(['u1'], payload, category);
        expect(n).toBe(1);
      }
    });
  });

  describe('gate 3 — quiet hours, against the link’s own clock', () => {
    // 03:00 UTC. In Europe/Berlin that is 04:00 — inside a 22:00–07:00 window,
    // and precisely the 4am DM this gate exists to stop. In America/Denver the
    // same instant is 20:00 the previous evening, which is outside it.
    const at0300Z = Date.parse('2026-03-10T03:00:00Z');
    const nightly = { enabled: true, from: '22:00', to: '07:00' };
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(at0300Z);
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('holds a link whose captured zone is inside the window', async () => {
      const h = harness({
        ...willing('u1', { timezone: 'Europe/Berlin' }),
        quiet: { u1: nightly },
      });
      // `messages` is quietable; `planBlocks` is exempt (see the next test).
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'messages'),
      ).resolves.toBe(0);
      expect(h.published).toEqual([]);
    });

    it('sends to a link whose captured zone is outside the same window', async () => {
      const h = harness({
        ...willing('u1', { timezone: 'America/Denver' }),
        quiet: { u1: nightly },
      });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'messages'),
      ).resolves.toBe(1);
    });

    it('judges per LINK, not per person', async () => {
      // One person, two connected accounts approved from browsers in different
      // places. The device path has one zone per user and could never express
      // this; the link path must, because the zone is a property of the link.
      const h = harness({
        prefs: { u1: { chatNudges: true } },
        links: {
          u1: [
            link({
              id: 'a',
              platformUserId: 'berlin',
              timezone: 'Europe/Berlin',
            }),
            link({
              id: 'b',
              platformUserId: 'denver',
              timezone: 'America/Denver',
            }),
          ],
        },
        quiet: { u1: nightly },
      });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'messages'),
      ).resolves.toBe(1);
      expect(h.published.map((n) => n.platformUserId)).toEqual(['denver']);
    });

    it('never holds a quiet-hours-exempt category', async () => {
      // Same link, same window, same instant as the holding test above. The
      // exemption is the caller's rule and the sink applies the identical one,
      // so the two channels cannot disagree about when a block nudge may fire.
      const h = harness({
        ...willing('u1', { timezone: 'Europe/Berlin' }),
        quiet: { u1: nightly },
      });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'planBlocks'),
      ).resolves.toBe(1);
      // Exempt means the window is never even read.
      expect(h.notifications.getQuietHours).not.toHaveBeenCalled();
    });

    it('falls back to the profile zone when the link captured none', async () => {
      // `IntegrationLink.timezone` is optional — an approval page that sent no
      // zone leaves the link without one, and the profile is the next clock.
      const h = harness({
        ...willing('u1'),
        quiet: { u1: nightly },
        profileZone: { u1: 'Europe/Berlin' },
      });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'messages'),
      ).resolves.toBe(0);
      expect(h.published).toEqual([]);
    });

    it('prefers the link’s own zone over the profile’s', async () => {
      // The link zone was captured from the browser the person approved in,
      // and the port asks for a judgement per link. A profile zone must not
      // override it — that would collapse the per-link pass into a per-user one.
      const h = harness({
        ...willing('u1', { timezone: 'America/Denver' }),
        quiet: { u1: nightly },
        profileZone: { u1: 'Europe/Berlin' },
      });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'messages'),
      ).resolves.toBe(1);
      expect(h.profiles.get).not.toHaveBeenCalled();
    });

    it('fails OPEN with no zone on the link and none on the profile', async () => {
      // Matching `isQuietNow`. Silently swallowing somebody's notifications is
      // the worse failure, so an unplaceable person is sent to.
      const h = harness({ ...willing('u1'), quiet: { u1: nightly } });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'messages'),
      ).resolves.toBe(1);
    });

    it('fails OPEN on an unusable zone id', async () => {
      const h = harness({
        ...willing('u1', { timezone: 'Not/AZone' }),
        quiet: { u1: nightly },
      });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'messages'),
      ).resolves.toBe(1);
    });

    it('does not hold when the window is stored but disabled', async () => {
      const h = harness({
        ...willing('u1', { timezone: 'Europe/Berlin' }),
        quiet: { u1: { ...nightly, enabled: false } },
      });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'messages'),
      ).resolves.toBe(1);
      // Nothing to enforce, so the per-link zone work is skipped entirely.
      expect(h.profiles.get).not.toHaveBeenCalled();
    });
  });

  describe('what reaches the bus', () => {
    it('publishes one envelope per IDENTITY, not per person', async () => {
      const h = harness({
        prefs: { u1: { chatNudges: true } },
        links: {
          u1: [
            link({ id: 'a', platformUserId: 'first' }),
            link({ id: 'b', platformUserId: 'second' }),
          ],
        },
      });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'planBlocks'),
      ).resolves.toBe(2);
      expect(h.published.map((n) => n.platformUserId)).toEqual([
        'first',
        'second',
      ]);
    });

    it('narrows the payload and carries no Pendi user id', async () => {
      // `toChatNudgeData` is an allowlist COPY, and this is what makes the
      // narrowing real: `actorId` and the join keys structurally satisfy
      // `ChatNudgeData`, so assigning the push bag would type-check and leak.
      const h = harness(willing());
      await h.sink.nudgeUsers(
        ['u1'],
        {
          title: 'Sam sent you a message',
          body: 'hey',
          data: {
            kind: 'message',
            actorId: 'u-sam',
            conversationId: 'c-42',
            collapseKey: 'c-42',
          },
        },
        'messages',
      );
      const wire = JSON.stringify(h.published[0]);
      expect(wire).not.toContain('u-sam');
      expect(wire).not.toContain('c-42');
      expect(wire).not.toContain('u1');
      // The collapse key survives as an opaque tag, so an adapter keeps its
      // dedupe without holding the conversation id.
      expect(h.published[0].data.collapseTag).toEqual(expect.any(String));
      expect(h.published[0].data.collapseTag).not.toBe('c-42');
    });

    it('sends the notice’s own title and body, unrewritten', async () => {
      const h = harness(willing());
      await h.sink.nudgeUsers(['u1'], payload, 'planBlocks');
      expect(h.published[0]).toMatchObject({
        platform: 'discord',
        title: 'Deep Work',
        body: 'starts in 10 minutes',
        data: { kind: 'planBlock', entityId: 'b1' },
      });
    });
  });

  describe('it never throws into the caller', () => {
    it('answers 0 when the link read fails', async () => {
      const h = harness({ ...willing(), linksThrow: true });
      await expect(
        h.sink.nudgeUsers(['u1'], payload, 'planBlocks'),
      ).resolves.toBe(0);
    });

    it('answers 0 for an empty audience without reading anything', async () => {
      const h = harness({});
      await expect(h.sink.nudgeUsers([], payload, 'planBlocks')).resolves.toBe(
        0,
      );
      expect(h.notifications.getPrefsForUsers).not.toHaveBeenCalled();
    });
  });
});

/**
 * The composition — the half a unit test of the sink cannot see.
 *
 * `notifyUsers` has an `if (!tokens.length) return …` guard, and a chat fan-out
 * placed after it would satisfy every test above while reaching nobody who is
 * device-less in production. So these drive the real service with a device
 * table that is empty on purpose.
 */
describe('notifyUsers reaching a device-less person', () => {
  function service(opts: {
    tokens?: { transport: string; token: string }[];
    stored?: Record<string, boolean>;
  }) {
    const published: ChatNudgeEnvelope[] = [];
    const sink = new BusChatNudgeSink(
      {
        listForUsers: async (ids: string[]) =>
          new Map(ids.map((id) => [id, [link()]] as const)),
      } as never,
      {
        sendChatNudge: (n: ChatNudgeEnvelope) => {
          published.push(n);
        },
      } as never,
      {
        getPrefsForUsers: async (ids: string[]) =>
          new Map(ids.map((id) => [id, { chatNudges: true }] as const)),
        getQuietHours: async () => null,
      } as never,
      { get: async () => null } as never,
    );
    const sent: string[] = [];
    const deviceTokens = {
      listForUsers: jest.fn(async () => opts.tokens ?? []),
      timezonesForUsers: jest.fn(async () => new Map<string, string>()),
      deleteByToken: jest.fn(async () => undefined),
    };
    const notifications = {
      // `planBlocks` defaults to FALSE (a block nudge is three deliberate acts,
      // not something a fresh account opts into), so the stored blob has to say
      // yes or `notifyUsers` suppresses before either fan-out and these tests
      // would pass for the wrong reason.
      getPrefs: jest.fn(async () => opts.stored ?? { planBlocks: true }),
      append: jest.fn(async () => undefined),
      appendOnce: jest.fn(async () => undefined),
    };
    const fcm = {
      transport: 'fcm',
      enabled: true,
      send: jest.fn(async (row: { token: string }) => {
        sent.push(row.token);
        return { prune: false };
      }),
    };
    const svc = new NotificationsService(
      deviceTokens as never,
      notifications as never,
      fcm as never,
      { transport: 'apns', enabled: false, send: jest.fn() } as never,
      { transport: 'webpush', enabled: false, send: jest.fn() } as never,
      sink,
    );
    return { svc, published, sent, notifications };
  }

  it('nudges somebody with no registered device at all', async () => {
    // The whole point. Before the chat channel this person heard nothing at
    // all outside the app, and the `!tokens.length` guard is what would keep
    // it that way if the fan-out sat one line lower.
    const w = service({ tokens: [] });
    const out = await w.svc.notifyUsers(['u1'], payload, 'planBlocks');
    expect(w.published.map((n) => n.platformUserId)).toEqual(['9001']);
    expect(out.nudged).toBe(1);
    // Still nothing DELIVERED: no transport accepted anything for a device.
    expect(out.delivered).toBe(0);
    expect(w.sent).toEqual([]);
  });

  it('counts a nudge separately from a delivery when both happen', async () => {
    // A hard contract: both queue senders read `delivered > 0` as "recorded,
    // stop retrying", and a nudge is an unobservable publish. Folding it in
    // would let a queue mark somebody told on a message that may never have
    // existed.
    const w = service({ tokens: [{ transport: 'fcm', token: 'tok-1' }] });
    const out = await w.svc.notifyUsers(['u1'], payload, 'planBlocks');
    expect(out.delivered).toBe(1);
    expect(out.nudged).toBe(1);
    expect(out.failed).toBe(0);
  });

  it('never nudges a recipient the category preference suppressed', async () => {
    // The sink is handed the ALLOWED set, never the raw audience: a person who
    // muted a category muted it everywhere, and a channel that re-derived that
    // for itself would be the parallel notification system the seam avoids.
    const w = service({ tokens: [], stored: { messages: false } });
    const out = await w.svc.notifyUsers(['u1'], payload, 'messages');
    expect(w.published).toEqual([]);
    expect(out.suppressed).toBe(1);
    // Absent and 0 are the same fact by contract — "nobody has linked an
    // account" and "this deployment does not deliver to chat" are one answer
    // from here — so this reads the field the way a caller is allowed to.
    expect(out.nudged ?? 0).toBe(0);
  });
});
