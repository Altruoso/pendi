// Telling Discord what commands exist — and, almost always, telling it nothing.
//
// Registration is a PUT of the whole set, and it is sharply rate-limited (a
// couple of hundred a day, globally). A bot that re-registers on every boot
// therefore spends its budget on deploys that changed nothing, and then cannot
// register the one time it matters. So the sync reads what Discord already
// holds, normalises both sides to the fields that decide behaviour, and writes
// only on a real difference.
//
// The commands themselves are never hand-listed. They come from
// `BOT_COMMAND_DESCRIPTORS`, which is every core command already flattened —
// so a new command, or a new argument on an old one, reaches Discord without
// anybody editing this file. That is the deal the descriptors exist for, and
// hand-listing would quietly break it the first time the two disagreed.

import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { REST, Routes } from 'discord.js';
import { BOT_COMMAND_DESCRIPTORS } from '@pendi/bot-core';
import {
  DiscordBotConfig,
  type DiscordCredentials,
} from '../config/discord-bot.config';
import { normalizeCommand, toApplicationCommands } from './spec-mapper';

export interface SyncResult {
  /** Where the commands went: one guild, or everywhere. */
  scope: 'guild' | 'global';
  /** False when Discord already held exactly this set. */
  written: boolean;
  /** Stale global commands cleared because a dev guild is configured. */
  clearedGlobals: number;
}

/**
 * Bring Discord's idea of this application's commands in line with the core's.
 *
 * Exported as a function, not just a service, because `register.ts` runs it as
 * a one-shot without booting the rest of the app — one code path for "on every
 * deploy" and "by hand right now" means the two can never register different
 * things.
 */
export async function syncCommands(
  credentials: DiscordCredentials,
  log: Logger,
  restClient?: REST,
): Promise<SyncResult> {
  const rest = restClient ?? new REST().setToken(credentials.token);
  const guildId = credentials.devGuildId;
  // Guild-scoped bodies carry no `contexts`/`integration_types`: Discord does
  // not echo them for a guild command, so sending them would make the
  // comparison below permanently unequal and re-PUT the whole set every boot —
  // the exact waste the diff exists to prevent.
  const desired = toApplicationCommands(
    BOT_COMMAND_DESCRIPTORS,
    guildId ? 'guild' : 'global',
  );

  const route = guildId
    ? Routes.applicationGuildCommands(credentials.applicationId, guildId)
    : Routes.applicationCommands(credentials.applicationId);

  const existing = (await rest.get(route)) as unknown[];
  const written = !sameCommands(existing, desired);
  if (written) {
    await rest.put(route, { body: desired });
    log.log(
      `Registered ${desired.length} commands ${guildId ? `to guild ${guildId}` : 'globally'}`,
    );
  } else {
    log.log('Commands already up to date — nothing registered');
  }

  // A dev guild means the guild copy is the one being used. Any global set left
  // from an earlier run would show up ALONGSIDE it, so every command appears
  // twice in the picker — which looks like a bug and behaves like one, because
  // the two copies can be different versions.
  let clearedGlobals = 0;
  if (guildId) {
    const globals = (await rest.get(
      Routes.applicationCommands(credentials.applicationId),
    )) as unknown[];
    if (globals.length > 0) {
      await rest.put(Routes.applicationCommands(credentials.applicationId), {
        body: [],
      });
      clearedGlobals = globals.length;
      log.log(
        `Cleared ${clearedGlobals} stale global commands (DISCORD_DEV_GUILD_ID is set)`,
      );
    }
  }

  return { scope: guildId ? 'guild' : 'global', written, clearedGlobals };
}

/** Compare by behaviour, not by bytes. See `normalizeCommand`. */
export function sameCommands(a: unknown[], b: unknown[]): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(commands: unknown[]): unknown[] {
  return commands
    .map(normalizeCommand)
    .sort((x, y) =>
      String((x as { name: string }).name).localeCompare(
        String((y as { name: string }).name),
      ),
    );
}

@Injectable()
export class CommandRegistryService implements OnApplicationBootstrap {
  private readonly log = new Logger(CommandRegistryService.name);

  constructor(private readonly config: DiscordBotConfig) {}

  async onApplicationBootstrap(): Promise<void> {
    const credentials = this.config.discord();
    if (!credentials) return; // already warned by DiscordClientProvider

    if (credentials.skipCommandSync) {
      this.log.log(
        'DISCORD_SKIP_COMMAND_SYNC=true — leaving the registered commands alone',
      );
      return;
    }

    try {
      await syncCommands(credentials, this.log);
    } catch (err) {
      // Registration is over REST and needs no gateway, so a failure here means
      // the token or the application id is wrong — worth saying loudly, and not
      // worth refusing to serve the interactions Discord already knows about.
      this.log.error(`Could not sync commands: ${String(err)}`);
    }
  }
}
