import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DiscordBotConfig } from './config/discord-bot.config';
import { CommandRegistryService } from './discord/command-registry.service';
import { DiscordClientProvider } from './discord/discord-client.provider';
import { InteractionsService } from './discord/interactions.service';
import { HealthController } from './health.controller';
import { TokenBrokerService } from './link/token-broker.service';
import { DiscordLiveCardEditor } from './live/live-card.editor';
import { BotRealtimeConsumerController } from './live/realtime-consumer.controller';
import { LIVE_CARD_EDITOR, LiveViewRegistry } from './live/live-view.registry';
import { NudgeConsumerController } from './nudge/nudge-consumer.controller';
import { DiscordNudgeDm } from './nudge/nudge-dm.sender';
import { NUDGE_DM, NudgeService } from './nudge/nudge.service';
import { BotRuntimeService } from './runtime/bot-runtime.service';

/**
 * The monorepo-root `.env` first (shared `INTEGRATION_SERVICE_SECRET`,
 * `RABBITMQ_URL`, `PUBLIC_URL`), then a local one, then the real environment —
 * the same order every other app in this repo uses, so a variable set once in
 * one place reaches all of them.
 */
export const ENV_FILE_PATHS = [join(__dirname, '../../../../.env'), '.env'];

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ENV_FILE_PATHS }),
  ],
  controllers: [
    HealthController,
    BotRealtimeConsumerController,
    NudgeConsumerController,
  ],
  providers: [
    DiscordBotConfig,
    TokenBrokerService,
    BotRuntimeService,
    // Provider order no longer decides when the bot is reachable, and this is
    // the one place somebody would look for that promise. The client OBJECT is
    // built in this provider's constructor, so the interaction listener has
    // something to attach to whenever Nest gets to it; the CONNECTION is opened
    // by `bootstrap` after the HTTP port is bound, which is strictly later than
    // every hook here. Both listener and command registry are therefore in
    // place before the first interaction can arrive.
    DiscordClientProvider,
    DiscordLiveCardEditor,
    { provide: LIVE_CARD_EDITOR, useExisting: DiscordLiveCardEditor },
    LiveViewRegistry,
    // Nudges: the discord.js half behind the same kind of port the live card
    // uses, so the delivery rules stay testable without a gateway.
    DiscordNudgeDm,
    { provide: NUDGE_DM, useExisting: DiscordNudgeDm },
    NudgeService,
    CommandRegistryService,
    InteractionsService,
  ],
})
export class AppModule {}
