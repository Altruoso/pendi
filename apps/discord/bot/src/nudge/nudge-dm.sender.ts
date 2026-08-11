// Opening a DM and saying one thing in it — the discord.js half of {@link NudgeDm}.
//
// Split from the service for the same reason `live-card.editor.ts` is split from
// its registry: the rules worth testing (dedupe, suppression, what gets drawn)
// are testable against a fake, and the three REST calls that actually reach
// Discord are turned into an outcome in exactly one place.
//
// **This is the first thing the bot ever says unprompted, and it still needs no
// intent.** `users.fetch` is `GET /users/{id}`, `createDM` is `POST
// /users/@me/channels`, `send` is `POST /channels/{id}/messages` — three REST
// calls, none of them gated by a gateway intent. Intents gate what a bot may
// RECEIVE (message content, members, presences), and nudges receive nothing, so
// `intents: []` in discord-client.provider.ts — "the whole security posture of
// this process" — is untouched by this feature and must stay that way. Reading a
// reply to a nudge WOULD need `DirectMessages` + `MessageContent`; that is the
// line, and a button is how a person answers instead.
//
// **Discord may still refuse, and the refusal is not an error in our sense.**
// Its own guidance on `POST /users/@me/channels` is "DMs should generally be
// initiated by a user action", and opening many quickly can get an app blocked
// from opening more. Everyone reachable here linked their account and ran a
// command, which is that user action — but consent is not capability: a person
// can block the app afterwards, and one who only ever used the bot inside a
// guild has no open DM channel with it. So refusal is a NORMAL outcome with a
// name, not an exception to swallow.

import { Injectable } from '@nestjs/common';
import {
  CannotSendMessagesToThisUserErrorCodes,
  DiscordAPIError,
  RESTJSONErrorCodes,
} from 'discord.js';
import { DiscordClientProvider } from '../discord/discord-client.provider';
import type { DiscordMessage } from '../render/renderer';
import type { DmOutcome, NudgeDm } from './nudge.service';

/**
 * Whether Discord has told us this person cannot be reached, as opposed to
 * something having gone wrong on the way.
 *
 * The code list is discord-api-types' own — Discord answers this one condition
 * with TWO codes (50007 when the person blocked the app, 50278 when their
 * settings or the absence of a mutual guild forbid it) and both arrive with the
 * identical message "Cannot send messages to this user", so matching on either
 * number alone leaves half the cases looking like an outage. Taking the
 * library's constant rather than writing the pair out means a third code, if
 * Discord ever splits this again, arrives with a dependency bump instead of an
 * incident.
 */
function refusalOf(err: unknown): DmOutcome | null {
  if (!(err instanceof DiscordAPIError)) return null;
  const codes: readonly (string | number)[] =
    CannotSendMessagesToThisUserErrorCodes;
  if (codes.includes(err.code)) return 'refused';
  // A snowflake Discord does not recognise at all. Not the same failure: the
  // person did not decline anything, the LINK is wrong — so it is worth its own
  // name and its own log line rather than being counted as somebody's privacy
  // setting.
  if (err.code === RESTJSONErrorCodes.UnknownUser) return 'unknownUser';
  return null;
}

@Injectable()
export class DiscordNudgeDm implements NudgeDm {
  constructor(private readonly clients: DiscordClientProvider) {}

  async send(
    platformUserId: string,
    message: DiscordMessage,
  ): Promise<DmOutcome> {
    const client = this.clients.client;
    // Thrown rather than reported as a refusal: an unconfigured deployment is
    // not a person declining a message, and the service's own guard means this
    // is unreachable while the bot has credentials.
    if (!client) throw new Error('No Discord client connected');

    try {
      const user = await client.users.fetch(platformUserId);
      // Idempotent, and returns the existing channel when there is one — which
      // there is for anybody who has run a command in the bot's DM.
      const channel = await user.createDM();
      await channel.send(message);
      return 'sent';
    } catch (err) {
      const refusal = refusalOf(err);
      if (refusal) return refusal;
      // Anything else — a 500, a rate limit, a socket — is transient and belongs
      // to the caller, which logs it and moves on. Retrying is not ours to
      // decide: the message is acked either way (a nudge is worthless late), and
      // the notice already reached the inbox and every registered device.
      throw err;
    }
  }
}
