import { Injectable } from '@nestjs/common';
import { WebhookClient } from 'discord.js';
import { DiscordBotConfig } from '../config/discord-bot.config';
import { DiscordClientProvider } from '../discord/discord-client.provider';
import type { DiscordMessage } from '../render/renderer';
import type { LiveCardEditor, LiveCardHandle } from './live-view.registry';

/**
 * The discord.js half of {@link LiveCardEditor}.
 *
 * Split from the registry so the registry's rules — dedup, expiry, one card per
 * person — are testable against a fake, and so the two kinds of handle are
 * turned into API calls in exactly one place.
 */
@Injectable()
export class DiscordLiveCardEditor implements LiveCardEditor {
  constructor(
    private readonly clients: DiscordClientProvider,
    private readonly config: DiscordBotConfig,
  ) {}

  async edit(handle: LiveCardHandle, message: DiscordMessage): Promise<void> {
    if (handle.kind === 'webhook') {
      const credentials = this.config.discord();
      if (!credentials) throw new Error('No Discord credentials configured');
      // An ephemeral reply has no channel to fetch it from: the interaction's
      // own webhook is the only door, and it closes after fifteen minutes.
      const webhook = new WebhookClient({
        id: credentials.applicationId,
        token: handle.token,
      });
      try {
        await webhook.editMessage(handle.messageId, message);
      } finally {
        await webhook.destroy();
      }
      return;
    }

    const client = this.clients.client;
    if (!client) throw new Error('No Discord client connected');
    const channel = await client.channels.fetch(handle.channelId);
    if (!channel || !channel.isTextBased() || !('messages' in channel)) {
      throw new Error(`Channel ${handle.channelId} cannot hold a live card`);
    }
    await channel.messages.edit(handle.messageId, message);
  }
}
