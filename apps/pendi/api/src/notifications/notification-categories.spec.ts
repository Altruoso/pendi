// The controller decorates with AuthGuard, whose import chain reaches
// better-auth's ESM-only build. These tests call controller methods directly,
// so auth never runs — stub the boundary rather than teach jest to transform
// the dependency.
jest.mock('../auth/auth.guard', () => ({
  AuthGuard: class {
    canActivate() {
      return true;
    }
  },
  CurrentUserId: () => () => undefined,
}));

import { NotificationPrefs, resolveNotificationPrefs } from '@pendi/types';
import { NOOP_CHAT_NUDGE_SINK } from './chat-nudge.port';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { notifyFriendChange } from './friend-notice';

/**
 * The category layer: what a stored preference blob means, and what the send
 * path does with it. The interesting cases are all about NOT sending — a
 * suppression bug is silent by definition, so it only ever shows up here.
 */
describe('notification categories', () => {
  describe('resolveNotificationPrefs (messages → circleMessages split)', () => {
    it('carries a pre-split opt-out across to circle messages', () => {
      // The whole point of the helper: this blob was written when one key
      // covered both, so the user silenced BOTH. A bare parse would resurrect
      // circle messages at the default and start pushing to someone who opted
      // out — the loudest possible regression.
      const prefs = resolveNotificationPrefs({ messages: false });
      expect(prefs.messages).toBe(false);
      expect(prefs.circleMessages).toBe(false);
    });

    it('leaves an explicit circleMessages choice alone', () => {
      // Post-split blob: the user deliberately kept circles on while muting
      // DMs. The back-compat rule must not overwrite a real answer.
      const prefs = resolveNotificationPrefs({
        messages: false,
        circleMessages: true,
      });
      expect(prefs.circleMessages).toBe(true);
    });

    it('does not silence circles when DMs were left on', () => {
      const prefs = resolveNotificationPrefs({ messages: true });
      expect(prefs.circleMessages).toBe(true);
    });

    it('defaults an empty blob to on for person-initiated categories', () => {
      const prefs = resolveNotificationPrefs({});
      expect(prefs.messages).toBe(true);
      expect(prefs.circleMessages).toBe(true);
      expect(prefs.projects).toBe(true);
      expect(prefs.planTogether).toBe(true);
      // The user authored the reminder and picked its time: that IS consent.
      expect(prefs.reminders).toBe(true);
    });

    it('keeps product-initiated categories opt-IN', () => {
      const prefs = resolveNotificationPrefs({});
      expect(prefs.planBlocks).toBe(false);
      expect(prefs.dayBrief).toBe(false);
      expect(prefs.mediaReleases).toBe(false);
      // `rhythms` is the most product-initiated of the lot — Pendi decides on
      // its own that a practice has gone quiet — so a `.default(true)` here
      // would enrol every account that predates the category into a nudge
      // nobody asked for. The test is named for the whole class; it has to
      // assert the whole class, or the one member whose default matters most
      // is the one it silently stops covering.
      expect(prefs.rhythms).toBe(false);
    });

    it('treats an absent blob as all defaults rather than throwing', () => {
      expect(() => resolveNotificationPrefs(null)).not.toThrow();
      expect(resolveNotificationPrefs(undefined).messages).toBe(true);
    });
  });

  describe('NotificationsService.notifyUsers gating', () => {
    function build(stored: Record<string, unknown>) {
      const sent: string[] = [];
      const deviceTokens = {
        listForUsers: jest.fn(async (ids: string[]) =>
          ids.map((id) => ({ transport: 'fcm', token: `tok-${id}` })),
        ),
        // Quiet hours resolves a zone per recipient before deciding to hold.
        timezonesForUsers: jest.fn(async () => new Map<string, string>()),
        deleteByToken: jest.fn(async () => undefined),
      };
      const notifications = {
        getPrefs: jest.fn(async () => stored),
        append: jest.fn(async () => undefined),
      };
      const fcm = {
        transport: 'fcm',
        enabled: true,
        send: jest.fn(async (row: { token: string }) => {
          sent.push(row.token);
          return { prune: false };
        }),
      };
      const off = { transport: 'apns', enabled: false, send: jest.fn() };
      const web = { transport: 'webpush', enabled: false, send: jest.fn() };
      const svc = new NotificationsService(
        deviceTokens as never,
        notifications as never,
        fcm as never,
        off as never,
        web as never,
        NOOP_CHAT_NUDGE_SINK,
      );
      return { svc, sent, notifications };
    }

    const payload = {
      title: 'Hi',
      body: 'There',
      data: { kind: 'message' as const },
    };

    it('suppresses circle messages for a user who opted out before the split', async () => {
      const { svc, sent } = build({ messages: false });
      const out = await svc.notifyUsers(['u1'], payload, 'circleMessages');
      expect(sent).toEqual([]);
      expect(out.suppressed).toBe(1);
      expect(out.delivered).toBe(0);
    });

    it('still delivers a category the same user never silenced', async () => {
      // The split must be surgical: muting messages pre-split says nothing
      // about project handoffs, which used to ride the same key.
      const { svc, sent } = build({ messages: false });
      const out = await svc.notifyUsers(['u1'], payload, 'projects');
      expect(sent).toEqual(['tok-u1']);
      expect(out.delivered).toBe(1);
    });

    it('writes no inbox row for a suppressed recipient', async () => {
      // Suppression means silence everywhere, not "no push but a bell anyway".
      const { svc, notifications } = build({ reminders: false });
      await svc.notifyUsers(['u1'], payload, 'reminders');
      expect(notifications.append).not.toHaveBeenCalled();
    });

    it('delivers to the allowed subset of a mixed audience', async () => {
      const sent: string[] = [];
      const deviceTokens = {
        listForUsers: jest.fn(async (ids: string[]) =>
          ids.map((id) => ({ transport: 'fcm', token: `tok-${id}` })),
        ),
        // Quiet hours resolves a zone per recipient before deciding to hold.
        timezonesForUsers: jest.fn(async () => new Map<string, string>()),
        deleteByToken: jest.fn(async () => undefined),
      };
      const notifications = {
        getPrefs: jest.fn(async (uid: string) =>
          uid === 'muted' ? { planTogether: false } : {},
        ),
        append: jest.fn(async () => undefined),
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
        NOOP_CHAT_NUDGE_SINK,
      );
      const out = await svc.notifyUsers(
        ['ok', 'muted'],
        payload,
        'planTogether',
      );
      expect(sent).toEqual(['tok-ok']);
      expect(out.suppressed).toBe(1);
    });
  });

  describe('setPrefs merge (no client can clobber what it omits)', () => {
    function build(stored: Record<string, unknown>) {
      const saved: Record<string, unknown>[] = [];
      const notifications = {
        getPrefs: jest.fn(async () => stored),
        setPrefs: jest.fn(async (_u: string, p: Record<string, unknown>) => {
          saved.push(p);
        }),
        append: jest.fn(),
      };
      const svc = new NotificationsService(
        { listForUsers: jest.fn(), deleteByToken: jest.fn() } as never,
        notifications as never,
        { transport: 'fcm', enabled: false, send: jest.fn() } as never,
        { transport: 'apns', enabled: false, send: jest.fn() } as never,
        { transport: 'webpush', enabled: false, send: jest.fn() } as never,
        NOOP_CHAT_NUDGE_SINK,
      );
      return { svc, saved };
    }

    it('keeps a pre-split opt-out when a partial payload omits it', async () => {
      // The permanent-unmute bug: a client that PUTs only the keys it knows
      // about would otherwise reset the rest to schema defaults, turning a
      // muted category back on with an EXPLICIT true that
      // resolveNotificationPrefs can never undo.
      const { svc, saved } = build({ messages: false });
      const out = await svc.setPrefs('u1', { stories: false });
      expect(out.messages).toBe(false);
      expect(out.circleMessages).toBe(false);
      expect(out.stories).toBe(false);
      expect(saved[0].messages).toBe(false);
    });

    it('applies the keys the caller did send', async () => {
      const { svc } = build({ messages: false });
      const out = await svc.setPrefs('u1', { messages: true });
      expect(out.messages).toBe(true);
    });

    it('does not let a non-boolean value overwrite a stored answer', async () => {
      const { svc } = build({ projects: false });
      const out = await svc.setPrefs('u1', {
        projects: undefined,
      } as Partial<NotificationPrefs>);
      expect(out.projects).toBe(false);
    });

    it('persists a complete blob even from a one-key write', async () => {
      const { svc, saved } = build({});
      await svc.setPrefs('u1', { dayBrief: true });
      expect(Object.keys(saved[0]).sort()).toEqual(
        Object.keys(NotificationPrefs.parse({})).sort(),
      );
    });

    /**
     * The merge above is only half the rule, and the tests above hand it an
     * already-partial object — which is exactly why the other half went unseen.
     *
     * The ROUTE parses first, and it parsed with `NotificationPrefs.partial()`.
     * `.partial()` marks a key optional but leaves its `.default()` firing, so
     * a body naming one category arrived at `setPrefs` as EVERY key at its
     * default, every one of them a boolean, and the merge dutifully layered
     * the lot over what was stored. These go through the real controller, so
     * the parse is part of what is under test.
     */
    function route(stored: Record<string, unknown>) {
      const saved: Record<string, unknown>[] = [];
      const notifications = {
        getPrefs: jest.fn(async () => stored),
        setPrefs: jest.fn(async (_u: string, p: Record<string, unknown>) => {
          saved.push(p);
        }),
        append: jest.fn(),
      };
      const svc = new NotificationsService(
        { listForUsers: jest.fn(), deleteByToken: jest.fn() } as never,
        notifications as never,
        { transport: 'fcm', enabled: false, send: jest.fn() } as never,
        { transport: 'apns', enabled: false, send: jest.fn() } as never,
        { transport: 'webpush', enabled: false, send: jest.fn() } as never,
        NOOP_CHAT_NUDGE_SINK,
      );
      return { ctrl: new NotificationsController(svc), saved };
    }

    it('does not resurrect a silenced category through the PUT route', async () => {
      const { ctrl } = route({ messages: false, circleMessages: false });
      const out = await ctrl.setPrefs({ stories: false }, 'u1');
      expect(out.stories).toBe(false);
      // The permanent un-mute: an explicit `true` written here is an answer,
      // not an absence, so `resolveNotificationPrefs` can never take it back.
      expect(out.messages).toBe(false);
      expect(out.circleMessages).toBe(false);
    });

    it('does not force the opt-INs off through the PUT route', async () => {
      // The other direction, and the quieter one: every opt-IN category
      // defaults to FALSE, so a partial body used to switch off a daily note
      // the person had deliberately invited. Seed and assert ALL of them —
      // an opt-IN missing from this list is one the regression can come back
      // through, and the list grows every time a category is added.
      const { ctrl } = route({
        dayBrief: true,
        planBlocks: true,
        mediaReleases: true,
        rhythms: true,
      });
      const out = await ctrl.setPrefs({ stories: false }, 'u1');
      expect(out.dayBrief).toBe(true);
      expect(out.planBlocks).toBe(true);
      expect(out.mediaReleases).toBe(true);
      expect(out.rhythms).toBe(true);
    });

    it('still writes the categories the body did name', async () => {
      const { ctrl } = route({});
      const out = await ctrl.setPrefs({ dayBrief: true, stories: false }, 'u1');
      expect(out.dayBrief).toBe(true);
      expect(out.stories).toBe(false);
    });

    it('still refuses a body that is not booleans', async () => {
      const { ctrl } = route({});
      await expect(ctrl.setPrefs({ messages: 'yes' }, 'u1')).rejects.toThrow();
    });
  });

  describe('notifyFriendChange (the consolidated sender)', () => {
    it('sends one wording under friendRequests for both callers', async () => {
      const notifications = {
        notifyUsers: jest.fn(
          async (
            _ids: string[],
            _payload: { title: string; body: string; data: unknown },
            _category: string,
          ) => undefined,
        ),
      };
      const users = { publicById: jest.fn(async () => ({ name: 'Priya' })) };
      await notifyFriendChange(
        notifications as never,
        users as never,
        'r1',
        'a1',
        'friendRequest',
      );
      const [ids, payload, category] = notifications.notifyUsers.mock.calls[0];
      expect(ids).toEqual(['r1']);
      expect(payload.title).toBe('Priya wants to connect');
      expect(payload.data).toEqual({ kind: 'friendRequest', actorId: 'a1' });
      expect(category).toBe('friendRequests');
    });

    it('falls back to a neutral name rather than leaking an id', async () => {
      const notifications = {
        notifyUsers: jest.fn(
          async (
            _ids: string[],
            _payload: { title: string; body: string; data: unknown },
            _category: string,
          ) => undefined,
        ),
      };
      const users = { publicById: jest.fn(async () => null) };
      await notifyFriendChange(
        notifications as never,
        users as never,
        'r1',
        'a1',
        'friendAccepted',
      );
      expect(notifications.notifyUsers.mock.calls[0][1].title).toBe(
        'Someone accepted your request',
      );
    });

    it('never throws into the caller when the push fails', async () => {
      // The friendship write already happened; a push failure must not undo it.
      const notifications = {
        notifyUsers: jest.fn(async () => {
          throw new Error('transport down');
        }),
      };
      const users = { publicById: jest.fn(async () => ({ name: 'A' })) };
      await expect(
        notifyFriendChange(
          notifications as never,
          users as never,
          'r1',
          'a1',
          'friendRequest',
        ),
      ).resolves.toBeUndefined();
    });

    it('is a no-op when push is not configured', async () => {
      await expect(
        notifyFriendChange(
          undefined,
          { publicById: jest.fn() } as never,
          'r1',
          'a1',
          'friendRequest',
        ),
      ).resolves.toBeUndefined();
    });
  });
});
