import { DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';
import type { DiscordClientProvider } from '../discord/discord-client.provider';
import type { DiscordMessage } from '../render/renderer';
import { DiscordNudgeDm } from './nudge-dm.sender';

const MESSAGE: DiscordMessage = {
  content: '',
  embeds: [{ title: 'Deep Work starts in 10 minutes' }],
  components: [],
};

/** The three REST calls a DM costs, each able to fail on cue. No gateway, no
 *  Client — the sender only ever touches `users.fetch → createDM → send`. */
function clientWith(
  fail: { at: 'fetch' | 'createDM' | 'send'; err: unknown } | null = null,
) {
  const sent: DiscordMessage[] = [];
  const fetched: string[] = [];
  const boom = (at: 'fetch' | 'createDM' | 'send') => {
    if (fail?.at === at) throw fail.err;
  };
  const client = {
    users: {
      async fetch(id: string) {
        fetched.push(id);
        boom('fetch');
        return {
          async createDM() {
            boom('createDM');
            return {
              async send(message: DiscordMessage) {
                boom('send');
                sent.push(message);
              },
            };
          },
        };
      },
    },
  };
  const provider = { client } as unknown as DiscordClientProvider;
  return { sender: new DiscordNudgeDm(provider), sent, fetched };
}

/** A real `DiscordAPIError`, because the sender narrows on `instanceof`. */
function apiError(code: number): DiscordAPIError {
  return new DiscordAPIError(
    { code, message: 'Cannot send messages to this user' },
    code,
    403,
    'POST',
    'https://discord.com/api/v10/channels/1/messages',
    {},
  );
}

describe('DiscordNudgeDm — the happy path', () => {
  it('opens a DM with the person and says the thing', async () => {
    const { sender, sent, fetched } = clientWith();
    await expect(sender.send('1234567890', MESSAGE)).resolves.toBe('sent');
    expect(fetched).toEqual(['1234567890']);
    expect(sent).toEqual([MESSAGE]);
  });

  it('throws when this deployment has no Discord credentials', async () => {
    const provider = { client: null } as unknown as DiscordClientProvider;
    await expect(
      new DiscordNudgeDm(provider).send('1', MESSAGE),
    ).rejects.toThrow('No Discord client connected');
  });
});

describe('DiscordNudgeDm — when Discord says no', () => {
  // Discord answers ONE condition with two codes, and both arrive with the
  // identical message "Cannot send messages to this user". Matching on either
  // number alone would leave half of these looking like an outage.
  it('reads 50007 (the person blocked the app) as a refusal', async () => {
    const { sender } = clientWith({
      at: 'send',
      err: apiError(RESTJSONErrorCodes.CannotSendMessagesToThisUser),
    });
    await expect(sender.send('1', MESSAGE)).resolves.toBe('refused');
  });

  it('reads 50278 (DMs closed to this app) as the same refusal', async () => {
    const { sender } = clientWith({
      at: 'send',
      err: apiError(
        RESTJSONErrorCodes.CannotSendMessagesToThisUserDueToHavingNoMutualGuilds,
      ),
    });
    await expect(sender.send('1', MESSAGE)).resolves.toBe('refused');
  });

  it('reads a refusal raised while OPENING the channel, not only while sending', async () => {
    const { sender } = clientWith({
      at: 'createDM',
      err: apiError(RESTJSONErrorCodes.CannotSendMessagesToThisUser),
    });
    await expect(sender.send('1', MESSAGE)).resolves.toBe('refused');
  });

  it('keeps "no such user" separate from "will not accept DMs"', async () => {
    // A different failure with a different owner: the person declined nothing,
    // the LINK points at a snowflake Discord has never heard of.
    const { sender } = clientWith({
      at: 'fetch',
      err: apiError(RESTJSONErrorCodes.UnknownUser),
    });
    await expect(sender.send('1', MESSAGE)).resolves.toBe('unknownUser');
  });
});

describe('DiscordNudgeDm — what is NOT a refusal', () => {
  it('rethrows another Discord error rather than calling it a refusal', async () => {
    // Silently swallowing this would mute a person for an hour over an outage.
    const { sender } = clientWith({
      at: 'send',
      err: apiError(RESTJSONErrorCodes.MissingAccess),
    });
    await expect(sender.send('1', MESSAGE)).rejects.toBeInstanceOf(
      DiscordAPIError,
    );
  });

  it('rethrows a plain failure — a socket, a timeout', async () => {
    const { sender } = clientWith({
      at: 'send',
      err: new Error('socket hang up'),
    });
    await expect(sender.send('1', MESSAGE)).rejects.toThrow('socket hang up');
  });
});
