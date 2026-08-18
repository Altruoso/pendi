// `node dist/register` — sync the slash commands and exit.
//
// The bot already does this on boot, so this entry point is for the two moments
// when that is not what you want: registering to a fresh dev guild without
// waiting for a deploy, and clearing a set by hand after changing
// `DISCORD_DEV_GUILD_ID`.
//
// It shares `syncCommands` with the service, so the two can never register
// different things — and it boots ONLY the configuration, never the gateway,
// so running it does not briefly bring a second bot online alongside the real
// one.

import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { ENV_FILE_PATHS } from './app.module';
import { DiscordBotConfig } from './config/discord-bot.config';
import { syncCommands } from './discord/command-registry.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ENV_FILE_PATHS }),
  ],
  providers: [DiscordBotConfig],
})
class RegisterModule {}

async function main(): Promise<void> {
  const log = new Logger('Register');
  const context = await NestFactory.createApplicationContext(RegisterModule, {
    logger: ['log', 'warn', 'error'],
  });
  try {
    const credentials = context.get(DiscordBotConfig).discord();
    if (!credentials) {
      log.error(
        'DISCORD_BOT_TOKEN / DISCORD_APPLICATION_ID are not set — nothing to register.',
      );
      process.exitCode = 1;
      return;
    }
    const result = await syncCommands(credentials, log);
    log.log(
      `Done: ${result.scope}, ${result.written ? 'updated' : 'unchanged'}` +
        (result.clearedGlobals
          ? `, ${result.clearedGlobals} global commands cleared`
          : ''),
    );
  } finally {
    await context.close();
  }
}

void main().catch((err) => {
  new Logger('Register').error(String(err));
  process.exitCode = 1;
});
