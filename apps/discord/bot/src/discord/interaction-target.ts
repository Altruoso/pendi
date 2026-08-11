// One interaction, seen as the three things a streamed answer needs to do to
// it: edit the message it owns, move to a new message when that one fills up,
// and send the extras a finished reply brings along.
//
// Split out of the interactions service because it is the only part of that
// file that is really about discord.js, and because keeping the relay's port
// small is what lets the relay itself be tested without an interaction at all.

import {
  MessageFlags,
  type Message,
  type RepliableInteraction,
} from 'discord.js';
import type { RelayTarget } from '../ai/stream-relay.service';
import type { DiscordMessage } from '../render/renderer';

/** Where the card this interaction drew currently lives. */
export interface DrawnMessage {
  id: string;
  channelId: string;
}

export class InteractionRelayTarget implements RelayTarget {
  /**
   * The message `edit` currently targets.
   *
   * Undefined means the interaction's own response — the one `editReply`
   * reaches. Once an answer has rolled over into a follow-up, that follow-up
   * becomes the editable message and this holds its id, because `editReply`
   * would go on editing the first one.
   */
  private current: Message | undefined;
  private first: DrawnMessage | undefined;

  constructor(
    private readonly interaction: RepliableInteraction,
    private readonly ephemeral: boolean,
  ) {}

  /** The first message of the answer — the one a live card is drawn on. */
  get primaryMessage(): DrawnMessage | undefined {
    return this.first;
  }

  async edit(message: DiscordMessage): Promise<void> {
    if (this.current) {
      await this.interaction.webhook.editMessage(this.current.id, message);
      return;
    }
    const sent = await this.interaction.editReply(message);
    this.first ??= { id: sent.id, channelId: sent.channelId };
  }

  async continueWith(message: DiscordMessage): Promise<void> {
    this.current = await this.followUp(message);
  }

  async send(message: DiscordMessage): Promise<void> {
    await this.followUp(message);
  }

  private async followUp(message: DiscordMessage): Promise<Message> {
    return this.interaction.followUp({
      ...message,
      // A follow-up does not inherit the response's privacy; it has to be asked
      // for again. Forgetting is how the second half of somebody's to-do list
      // ends up public while the first half was not.
      ...(this.ephemeral ? { flags: MessageFlags.Ephemeral } : {}),
    });
  }
}
