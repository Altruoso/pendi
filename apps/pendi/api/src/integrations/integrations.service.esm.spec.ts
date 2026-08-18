import { NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { IntegrationsService } from './integrations.service';

/**
 * `.esm.spec.ts` rather than `.spec.ts`: this pulls in `better-auth/crypto`
 * (through the service) and `better-auth/node` (through the auth module's
 * types), both ESM, and only the `esm` jest project transforms those.
 *
 * What is pinned here is the set of promises the link flow makes to a person:
 * the code is only ever stored as a hash, an expired code is refused AND spent,
 * the displaced owner is told, revoking takes the sessions with it, and the
 * lookup answers for nobody the caller isn't already friends with.
 */

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const LINK = {
  id: 'link-1',
  platform: 'discord' as const,
  platformUserId: '99',
  label: '@sam',
  timezone: 'Asia/Kolkata',
  createdAt: '2026-08-01T00:00:00.000Z',
  user: 'u1',
};

function build(
  over: {
    request?: unknown;
    identity?: unknown;
    friendship?: unknown;
    displacedUserId?: string;
    sessions?: Array<Record<string, unknown>>;
    storedPrefs?: Record<string, boolean>;
  } = {},
) {
  const links = {
    createRequest: jest.fn(
      async (_req: { codeHash: string; expiresAt: string }) => undefined,
    ),
    findRequestByCodeHash: jest.fn(async () => over.request ?? null),
    consumeRequest: jest.fn(async () => over.request ?? null),
    upsertLink: jest.fn(async () => ({
      link: { ...LINK, user: undefined },
      ...(over.displacedUserId
        ? { displacedUserId: over.displacedUserId }
        : {}),
    })),
    findByIdentity: jest.fn(async () =>
      over.identity === undefined ? LINK : over.identity,
    ),
    listForUser: jest.fn(async () => [{ ...LINK, user: undefined }]),
    deleteById: jest.fn(async () => undefined),
    touchLastUsed: jest.fn(async () => undefined),
  };
  const friendships = {
    between: jest.fn(async () =>
      over.friendship === undefined ? { status: 'accepted' } : over.friendship,
    ),
  };
  const users = {
    publicById: jest.fn(async () => ({ id: 'u1', name: 'Sam' })),
  };
  const createSession = jest.fn(
    async (
      _userId: string,
      _dontRemember: boolean,
      _override: Record<string, unknown>,
      _overrideAll: boolean,
    ) => ({ token: 'tok-abc' }),
  );
  const deleteSession = jest.fn(async () => undefined);
  const listSessions = jest.fn(async () => over.sessions ?? []);
  const auth = {
    $context: Promise.resolve({
      internalAdapter: { createSession, listSessions, deleteSession },
    }),
  };
  const append = jest.fn(async (_row: Record<string, unknown>) => undefined);
  const getPrefs = jest.fn(async () => over.storedPrefs ?? null);
  const setPrefs = jest.fn(
    async (_u: string, _p: Record<string, boolean>) => undefined,
  );
  const emitToUser = jest.fn();
  const svc = new IntegrationsService(
    links as never,
    friendships as never,
    users as never,
    { get: () => 'https://pendi.example' } as never,
    auth as never,
    { append, getPrefs, setPrefs } as never,
    { emitToUser } as never,
  );
  return {
    svc,
    links,
    friendships,
    createSession,
    listSessions,
    deleteSession,
    append,
    getPrefs,
    setPrefs,
    emitToUser,
  };
}

const pending = (expiresAt: string) => ({
  codeHash: sha256('CODE'),
  platform: 'discord' as const,
  platformUserId: '99',
  label: '@sam',
  expiresAt,
  createdAt: '2026-08-01T00:00:00.000Z',
});

const future = () => new Date(Date.now() + 60_000).toISOString();
const past = () => new Date(Date.now() - 60_000).toISOString();

describe('starting a link', () => {
  it('stores only the HASH, never the code, and puts the code in the URL', async () => {
    const w = build();
    const out = await w.svc.startLink({
      platform: 'discord',
      platformUserId: '99',
    });
    const stored = w.links.createRequest.mock.calls[0]?.[0] as {
      codeHash: string;
    };
    const code = new URL(out.approveUrl).searchParams.get('approve');
    expect(code).toBeTruthy();
    // The round trip: what was stored is the hash OF the code that was handed
    // out — so a database dump contains nothing pasteable.
    expect(stored.codeHash).toBe(sha256(code as string));
    expect(stored.codeHash).not.toBe(code);
    expect(
      out.approveUrl.startsWith(
        'https://pendi.example/settings/integrations?approve=',
      ),
    ).toBe(true);
  });

  it('gives the code ten minutes', async () => {
    const w = build();
    const out = await w.svc.startLink({
      platform: 'discord',
      platformUserId: '99',
    });
    const ms = Date.parse(out.expiresAt) - Date.now();
    expect(ms).toBeGreaterThan(9 * 60_000);
    expect(ms).toBeLessThanOrEqual(10 * 60_000);
  });
});

describe('the bot poll', () => {
  it('says linked and echoes the label back, and nothing else', async () => {
    const w = build();
    const out = await w.svc.linkStatus('discord', '99');
    expect(out).toEqual({ linked: true, label: '@sam' });
    // Never a user id, never a name — the shape IS the guarantee.
    expect(JSON.stringify(out)).not.toContain('u1');
  });

  it('says not linked for an unknown identity', async () => {
    const w = build({ identity: null });
    expect(await w.svc.linkStatus('discord', '99')).toEqual({ linked: false });
  });
});

describe('peeking at a pending code', () => {
  it('names the platform and label for a live code', async () => {
    const w = build({ request: pending(future()) });
    expect(await w.svc.requestInfo('CODE')).toEqual({
      platform: 'discord',
      label: '@sam',
    });
    expect(w.links.findRequestByCodeHash).toHaveBeenCalledWith(sha256('CODE'));
  });

  it('does NOT spend the code — the button after it must still work', async () => {
    const w = build({ request: pending(future()) });
    await w.svc.requestInfo('CODE');
    expect(w.links.consumeRequest).not.toHaveBeenCalled();
  });

  it('404s an expired code exactly like an absent one', async () => {
    const expired = build({ request: pending(past()) });
    const absent = build({ request: null });
    await expect(expired.svc.requestInfo('CODE')).rejects.toThrow(
      NotFoundException,
    );
    await expect(absent.svc.requestInfo('CODE')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('approving', () => {
  it('links the identity the request named, with the browser timezone', async () => {
    const w = build({ request: pending(future()) });
    await w.svc.approve('u1', { code: 'CODE', timezone: 'Europe/Berlin' });
    expect(w.links.upsertLink).toHaveBeenCalledWith('u1', {
      platform: 'discord',
      platformUserId: '99',
      label: '@sam',
      timezone: 'Europe/Berlin',
    });
    expect(w.emitToUser).toHaveBeenCalledWith('u1', {
      type: 'integrations.changed',
    });
  });

  it('spends an expired code and still refuses it', async () => {
    const w = build({ request: pending(past()) });
    await expect(w.svc.approve('u1', { code: 'CODE' })).rejects.toThrow(
      NotFoundException,
    );
    // Single-use means the ATTEMPT spends it: leaving a burnt code in the
    // table looking valid is the failure this pins.
    expect(w.links.consumeRequest).toHaveBeenCalledWith(sha256('CODE'));
    expect(w.links.upsertLink).not.toHaveBeenCalled();
  });

  it('tells the displaced owner, naming the platform and not the new owner', async () => {
    const w = build({ request: pending(future()), displacedUserId: 'u9' });
    await w.svc.approve('u1', { code: 'CODE' });
    const row = w.append.mock.calls[0]?.[0] as {
      user: string;
      title: string;
      body: string;
    };
    expect(row.user).toBe('u9');
    expect(`${row.title} ${row.body}`).toContain('Discord');
    expect(`${row.title} ${row.body}`).not.toContain('u1');
    expect(w.emitToUser).toHaveBeenCalledWith('u9', {
      type: 'integrations.changed',
    });
  });

  it('notifies nobody when nothing was displaced', async () => {
    const w = build({ request: pending(future()) });
    await w.svc.approve('u1', { code: 'CODE' });
    expect(w.append).not.toHaveBeenCalled();
  });

  it('revokes the displaced owner’s live sessions, not just their link', async () => {
    // The bot caches by platform identity and is never handed a user id, so a
    // token minted moments ago would keep writing the NEW owner's commands into
    // the OLD owner's account for the rest of its fifteen minutes.
    const w = build({
      request: pending(future()),
      displacedUserId: 'u9',
      sessions: [
        { token: 'displaced-bot', integration: 'discord' },
        { token: 'displaced-browser' },
      ],
    });
    await w.svc.approve('u1', { code: 'CODE' });
    expect(w.listSessions).toHaveBeenCalledWith('u9');
    expect(w.deleteSession).toHaveBeenCalledWith('displaced-bot');
    // Losing a link is not being signed out of your own browser.
    expect(w.deleteSession).not.toHaveBeenCalledWith('displaced-browser');
  });

  it('points the displaced owner at the door that can actually re-link', async () => {
    const w = build({ request: pending(future()), displacedUserId: 'u9' });
    await w.svc.approve('u1', { code: 'CODE' });
    const row = w.append.mock.calls[0]?.[0] as { body: string };
    // Settings approves and disconnects; a link BEGINS in the chat platform.
    expect(row.body).not.toMatch(/from Settings/i);
    expect(row.body).toMatch(/ask the bot/i);
  });
});

/**
 * Consent to be SPOKEN TO, collected at the one moment the person is looking at
 * the connection they are making.
 *
 * Every account linked before nudges existed was linked so the person could ask
 * the bot things, so the switch is opt-in and the approval page is where it
 * belongs — the alternative is a settings screen they have no reason to visit.
 */
describe('approving with the chat-nudge switch', () => {
  it('leaves the channel alone when the box was not ticked', async () => {
    const w = build({ request: pending(future()) });
    await w.svc.approve('u1', { code: 'CODE' });
    expect(w.setPrefs).not.toHaveBeenCalled();
  });

  it('treats an explicit false as the same request as an absent one', async () => {
    // `chatNudges` is ONE account-wide switch and this page is about one link,
    // so a "no" here means "don't switch it on for me" — never "silence the
    // channel I already enabled somewhere else". Settings owns turning it off.
    const w = build({
      request: pending(future()),
      storedPrefs: { chatNudges: true },
    });
    await w.svc.approve('u1', { code: 'CODE', chatNudges: false });
    expect(w.setPrefs).not.toHaveBeenCalled();
  });

  it('turns the channel on when it was ticked', async () => {
    const w = build({ request: pending(future()) });
    await w.svc.approve('u1', { code: 'CODE', chatNudges: true });
    expect(w.setPrefs).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ chatNudges: true }),
    );
  });

  it('MERGES, so a category the person muted stays muted', async () => {
    // The stored blob is content-replaced downstream: writing `{chatNudges:
    // true}` alone would un-mute every category they had ever silenced, which
    // is the loudest possible regression to ship from a consent checkbox.
    const w = build({
      request: pending(future()),
      storedPrefs: { messages: false },
    });
    await w.svc.approve('u1', { code: 'CODE', chatNudges: true });
    const saved = w.setPrefs.mock.calls[0]?.[1] as Record<string, boolean>;
    expect(saved.chatNudges).toBe(true);
    expect(saved.messages).toBe(false);
    // And the pre-split back-compat rule still applies on this path, exactly as
    // it does through `NotificationsService.setPrefs`.
    expect(saved.circleMessages).toBe(false);
  });

  it('still links the account when the prefs write fails', async () => {
    // The link is already written and this is a preference; a failed switch
    // costs a toggle they can set in Settings, never the connection they came
    // here to make.
    const w = build({ request: pending(future()) });
    w.setPrefs.mockRejectedValueOnce(new Error('surreal is down'));
    await expect(
      w.svc.approve('u1', { code: 'CODE', chatNudges: true }),
    ).resolves.toBeDefined();
    expect(w.links.upsertLink).toHaveBeenCalled();
  });
});

describe('minting a session', () => {
  it('mints for fifteen minutes, marked with the platform, overriding all', async () => {
    const w = build();
    const out = await w.svc.mintSession({
      platform: 'discord',
      platformUserId: '99',
    });
    const [userId, dontRemember, override, overrideAll] = w.createSession.mock
      .calls[0] as [
      string,
      boolean,
      { expiresAt: Date; integration: string },
      boolean,
    ];
    expect(userId).toBe('u1');
    expect(dontRemember).toBe(false);
    expect(override.integration).toBe('discord');
    // `overrideAll` is what makes the short expiry stick — Better Auth applies
    // its own default AFTER spreading the override without it.
    expect(overrideAll).toBe(true);
    const ms = override.expiresAt.getTime() - Date.now();
    expect(ms).toBeGreaterThan(14 * 60_000);
    expect(ms).toBeLessThanOrEqual(15 * 60_000);
    expect(out).toMatchObject({
      token: 'tok-abc',
      userId: 'u1',
      timezone: 'Asia/Kolkata',
    });
  });

  it('stamps the link so Settings can say when it last acted', async () => {
    const w = build();
    await w.svc.mintSession({ platform: 'discord', platformUserId: '99' });
    expect(w.links.touchLastUsed).toHaveBeenCalledWith('link-1');
  });

  it('refuses an identity nobody has approved', async () => {
    const w = build({ identity: null });
    await expect(
      w.svc.mintSession({ platform: 'discord', platformUserId: '99' }),
    ).rejects.toThrow(NotFoundException);
    expect(w.createSession).not.toHaveBeenCalled();
  });
});

describe('revoking', () => {
  it('deletes the link AND the sessions that link minted', async () => {
    const w = build({
      sessions: [
        { token: 'bot-1', integration: 'discord' },
        { token: 'browser-1' },
      ],
    });
    await w.svc.remove('u1', 'link-1');
    expect(w.links.deleteById).toHaveBeenCalledWith('u1', 'link-1');
    expect(w.deleteSession).toHaveBeenCalledWith('bot-1');
    // The person's own browser session survives — revoking a link is not a
    // sign-out.
    expect(w.deleteSession).not.toHaveBeenCalledWith('browser-1');
  });

  it('leaves another platform’s sessions alone', async () => {
    const w = build({
      sessions: [{ token: 'other-1', integration: 'somewhere-else' }],
    });
    await w.svc.remove('u1', 'link-1');
    expect(w.deleteSession).not.toHaveBeenCalled();
  });

  it('does nothing at all for an id this user does not own', async () => {
    const w = build();
    await w.svc.remove('u1', 'not-mine');
    expect(w.links.deleteById).not.toHaveBeenCalled();
    expect(w.deleteSession).not.toHaveBeenCalled();
  });
});

describe('the lookup, and its friendship gate', () => {
  it('answers a name for an accepted friend', async () => {
    const w = build();
    expect(await w.svc.lookup('u2', 'discord', '99')).toEqual({
      userId: 'u1',
      name: 'Sam',
    });
  });

  it('404s when the friendship is only pending', async () => {
    const w = build({ friendship: { status: 'pending' } });
    await expect(w.svc.lookup('u2', 'discord', '99')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('404s strangers exactly like unlinked identities', async () => {
    const stranger = build({ friendship: null });
    const unlinked = build({ identity: null });
    await expect(stranger.svc.lookup('u2', 'discord', '99')).rejects.toThrow(
      NotFoundException,
    );
    await expect(unlinked.svc.lookup('u2', 'discord', '99')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('checks the friendship between the CALLER and the link owner', async () => {
    const w = build();
    await w.svc.lookup('u2', 'discord', '99');
    expect(w.friendships.between).toHaveBeenCalledWith('u2', 'u1');
  });
});
