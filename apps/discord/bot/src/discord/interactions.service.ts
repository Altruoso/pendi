// Every interaction Discord sends, routed into the core.
//
// One listener, four shapes: a slash command, a pressed button, a picked select
// row, a submitted modal. They differ in almost nothing — each becomes a
// `handleCommand` or a `handleAction`, and the reply comes back through the
// same relay — which is the point of an adapter: the product logic is one place
// away, and this file is transport.
//
// Three decisions here are worth reading, because they are the ones that would
// be easy to get subtly wrong:
//
// **Defer immediately.** Discord gives an application three seconds to
// acknowledge an interaction or the person sees "the application did not
// respond". Anything that touches the API — which is every command — can
// exceed that on a cold session mint, so the acknowledgement goes out before
// the work starts, every time.
//
// **Ephemeral in a guild, not in a DM.** A person's day, their to-dos and their
// trackers are theirs; answering in a shared channel publishes somebody's life
// to a room. A DM is already private, and an ephemeral DM would be an answer
// they cannot scroll back to tomorrow — so privacy there means a REAL message,
// editable forever, which is also what lets a focus card keep updating past
// fifteen minutes.
//
// **A modal must be the first acknowledgement.** Discord will not open one on
// an interaction that has already been deferred, which is why the defer above
// is conditional on exactly one thing: whether the action about to run is known
// to answer with a form.

import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import {
  ComponentType,
  Events,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  type ModalSubmitInteraction,
  type RepliableInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { decodeAction, type BotActionKind, type Reply } from '@pendi/bot-core';
import { StreamRelay } from '../ai/stream-relay.service';
import { TokenBrokerService } from '../link/token-broker.service';
import type { LiveCardHandle } from '../live/live-view.registry';
import { LiveViewRegistry } from '../live/live-view.registry';
import { capabilitiesFor, renderModal } from '../render/renderer';
import { BotRuntimeService } from '../runtime/bot-runtime.service';
import { DiscordClientProvider } from './discord-client.provider';
import { InteractionRelayTarget } from './interaction-target';
import { argsFromOptions } from './spec-mapper';

/**
 * Action kinds that answer with a modal rather than a message.
 *
 * Empty, because no `@pendi/bot-core` action draws a form today — and named
 * anyway, because the day one does, this set is the single line that has to
 * change: an action in here is NOT deferred, so `showModal` is still the first
 * acknowledgement Discord sees.
 */
const FORM_DRAWING_ACTIONS = new Set<BotActionKind>();

/**
 * How long an interaction's webhook stays usable. Discord's own number, and the
 * reason an ephemeral card eventually stops updating on its own.
 */
const INTERACTION_TOKEN_TTL_MS = 15 * 60 * 1000;

/**
 * What the bot says when it cannot reach Pendi at all.
 *
 * Not in `copy` on purpose: every string the core owns is about something that
 * happened to the PERSON, and this one is about a deployment missing a variable
 * — nothing they did, and nothing they can fix. It still says what to expect,
 * because "something went wrong" helps nobody.
 */
const NOT_CONFIGURED =
  "I can't reach Pendi from here just yet — that's on us, not you. " +
  'Try again in a little while and I should be back.';

@Injectable()
export class InteractionsService implements OnApplicationBootstrap {
  private readonly log = new Logger(InteractionsService.name);

  constructor(
    private readonly clients: DiscordClientProvider,
    private readonly runtimes: BotRuntimeService,
    private readonly brokers: TokenBrokerService,
    private readonly live: LiveViewRegistry,
  ) {}

  onApplicationBootstrap(): void {
    const client = this.clients.client;
    if (!client) return;
    client.on(Events.InteractionCreate, (interaction) => {
      // Fire and forget with a floor: an unhandled rejection in a gateway
      // listener takes the process down, and one person's failed command is not
      // a reason for everybody else's to stop working.
      void this.dispatch(interaction).catch((err) => {
        this.log.error(`Interaction failed: ${String(err)}`);
      });
    });
  }

  private async dispatch(interaction: Interaction): Promise<void> {
    if (interaction.isChatInputCommand()) return this.onCommand(interaction);
    if (interaction.isButton()) return this.onButton(interaction);
    if (interaction.isStringSelectMenu()) return this.onSelect(interaction);
    if (interaction.isModalSubmit()) return this.onModalSubmit(interaction);
  }

  // ── Slash commands ───────────────────────────────────────────────────────

  private async onCommand(
    interaction: ChatInputCommandInteraction,
  ): Promise<void> {
    const runtime = this.runtimes.runtime;
    const inGuild = interaction.inGuild();
    await interaction.deferReply(
      inGuild ? { flags: MessageFlags.Ephemeral } : {},
    );
    if (!runtime) return this.apologise(interaction);

    this.rememberHandle(interaction);
    const caps = capabilitiesFor(inGuild);
    const target = new InteractionRelayTarget(interaction, inGuild);
    const { subcommand, args } = argsFromOptions(interaction.options.data);

    const reply = await runtime.handleCommand({
      platform: this.platformOf(interaction),
      command: interaction.commandName,
      ...(subcommand ? { subcommand } : {}),
      args,
      caps,
      reply: new StreamRelay({ target, caps, store: this.runtimes.store }),
    });

    // `/focus` is the one command that draws something the server can change
    // behind the person's back.
    if (interaction.commandName === 'focus') {
      await this.syncLiveCard(interaction, reply, inGuild, target);
    }
  }

  // ── Buttons ──────────────────────────────────────────────────────────────

  private async onButton(interaction: ButtonInteraction): Promise<void> {
    const runtime = this.runtimes.runtime;
    const decoded = decodeAction(interaction.customId);
    const drawsForm = decoded ? FORM_DRAWING_ACTIONS.has(decoded.kind) : false;

    // `deferUpdate`, not `deferReply`: a button belongs to a card, and pressing
    // it should change that card rather than post a second one underneath.
    if (!drawsForm) await interaction.deferUpdate();
    if (!runtime) return this.apologise(interaction);

    this.rememberHandle(interaction);
    const inGuild = interaction.inGuild();
    const caps = capabilitiesFor(inGuild);
    const target = new InteractionRelayTarget(interaction, inGuild);

    const reply = await runtime.handleAction({
      platform: this.platformOf(interaction),
      actionId: interaction.customId,
      caps,
      reply: new StreamRelay({
        target,
        caps,
        store: this.runtimes.store,
        // Only when we deliberately did not defer — see FORM_DRAWING_ACTIONS.
        ...(drawsForm ? { modalId: interaction.customId } : {}),
      }),
    });

    if (drawsForm) {
      const modal = renderModal(reply, interaction.customId);
      if (modal) await interaction.showModal(modal);
    } else if (reply.form) {
      // The reply wanted a modal and we had already acknowledged, so it went
      // out as words. Nothing was lost — a core reply's `text` always carries
      // the complete answer — but the affordance was, and the fix is one line.
      this.log.warn(
        `Action "${decoded?.kind}" answered with a form; add it to FORM_DRAWING_ACTIONS to open a modal.`,
      );
    }

    if (decoded?.kind === 'pomodoro.ctl') {
      await this.syncLiveCard(interaction, reply, inGuild, target);
    }
  }

  // ── Select menus ─────────────────────────────────────────────────────────

  private async onSelect(
    interaction: StringSelectMenuInteraction,
  ): Promise<void> {
    const runtime = this.runtimes.runtime;
    await interaction.deferUpdate();
    if (!runtime) return this.apologise(interaction);

    this.rememberHandle(interaction);
    const inGuild = interaction.inGuild();
    const caps = capabilitiesFor(inGuild);

    // The action is the picked VALUE, never the menu's own custom id — one menu
    // carries many actions, so routing on the component would route every row
    // to the same place. See render/custom-id.ts.
    const actionId = interaction.values[0];
    if (!actionId) return;

    await runtime.handleAction({
      platform: this.platformOf(interaction),
      actionId,
      caps,
      reply: new StreamRelay({
        target: new InteractionRelayTarget(interaction, inGuild),
        caps,
        store: this.runtimes.store,
      }),
    });
  }

  // ── Modal submissions ────────────────────────────────────────────────────

  private async onModalSubmit(
    interaction: ModalSubmitInteraction,
  ): Promise<void> {
    const runtime = this.runtimes.runtime;
    const inGuild = interaction.inGuild();
    // A modal opened from a card updates that card; one opened from a command
    // is its own answer.
    if (interaction.isFromMessage()) await interaction.deferUpdate();
    else {
      await interaction.deferReply(
        inGuild ? { flags: MessageFlags.Ephemeral } : {},
      );
    }
    if (!runtime) return this.apologise(interaction);

    this.rememberHandle(interaction);
    const caps = capabilitiesFor(inGuild);
    // Text inputs only. Discord's modals have grown selects, checkboxes and file
    // uploads; a core `BotForm` asks for text and numbers, so anything else on
    // a submission is not something this bot put there.
    const values: Record<string, string> = {};
    for (const field of interaction.fields.fields.values()) {
      if (field.type === ComponentType.TextInput) {
        values[field.customId] = field.value;
      }
    }

    await runtime.handleAction({
      platform: this.platformOf(interaction),
      // The modal's id IS the action that drew it, so the submission routes
      // back to the same spec with no routing of its own.
      actionId: interaction.customId,
      values,
      caps,
      reply: new StreamRelay({
        target: new InteractionRelayTarget(interaction, inGuild),
        caps,
        store: this.runtimes.store,
      }),
    });
  }

  // ── Shared ───────────────────────────────────────────────────────────────

  private platformOf(interaction: RepliableInteraction) {
    return {
      kind: 'discord' as const,
      userId: interaction.user.id,
      ...(interaction.channelId ? { channelId: interaction.channelId } : {}),
      ...(interaction.locale ? { locale: interaction.locale } : {}),
    };
  }

  /** What Discord shows for this person, for the approval page to name. */
  private rememberHandle(interaction: RepliableInteraction): void {
    this.brokers.noteHandle(
      interaction.user.id,
      interaction.user.displayName || interaction.user.username,
    );
  }

  /**
   * Start or stop watching the focus card this interaction just drew.
   *
   * A reply with a card is a running session; one without is the timer having
   * stopped, and a card nobody should keep editing.
   */
  private async syncLiveCard(
    interaction: RepliableInteraction,
    reply: Reply,
    inGuild: boolean,
    target: InteractionRelayTarget,
  ): Promise<void> {
    if (!reply.card) {
      await this.live.forget(interaction.user.id);
      return;
    }
    const drawn = target.primaryMessage;
    if (!drawn) return;
    const handle: LiveCardHandle = inGuild
      ? {
          kind: 'webhook',
          token: interaction.token,
          messageId: drawn.id,
          expiresAtMs: interaction.createdTimestamp + INTERACTION_TOKEN_TTL_MS,
        }
      : { kind: 'rest', channelId: drawn.channelId, messageId: drawn.id };
    await this.live.register(interaction.user.id, inGuild, handle);
  }

  /** The deployment, not the person, is misconfigured. Say so warmly and stop. */
  private async apologise(interaction: RepliableInteraction): Promise<void> {
    await interaction.editReply({
      content: NOT_CONFIGURED,
      embeds: [],
      components: [],
    });
  }
}
