// Every interaction Discord sends, routed into the core. One listener, four
// shapes — slash command, button, select row, modal submission — each becoming
// a `handleCommand` or a `handleAction`, with the reply coming back through the
// same relay. This file is transport.
//
// Three Discord facts the whole file is shaped by:
//
// **Defer immediately.** Discord gives an application THREE SECONDS to
// acknowledge or the person sees "the application did not respond", and
// anything touching the API can exceed that on a cold session mint.
//
// **Ephemeral everywhere except the bot's own DM.** The question is "is anyone
// else in the room?", and exactly one context answers no. The test is
// `context === BotDM` and NOT `inGuild()`: `inGuild()` is false for a bot DM
// *and* for a group DM *and* for a friend DM the bot was carried into by a user
// install, so using it publishes somebody's life to a room full of their
// friends. It fails CLOSED — `context` is nullable, and an unrecognised context
// is not a bot DM. In the one non-ephemeral place privacy means a REAL message:
// editable and fetchable for as long as it exists, which is why a focus card in
// a DM keeps updating past the fifteen minutes a webhook lives.
//
// **A modal must be the FIRST acknowledgement.** Discord will not open one on
// an interaction that has already been deferred, which is why the defer is
// conditional on whether the action is known to answer with a form.

import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import {
  ComponentType,
  Events,
  InteractionContextType,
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

/** Action kinds that answer with a modal rather than a message. An action
 *  listed here is NOT deferred, so `showModal` is still the first
 *  acknowledgement Discord sees — which it has to be. The modal is labelled
 *  with the SAME action id just dispatched, so the submission routes itself
 *  back with no second lookup table. */
const FORM_DRAWING_ACTIONS = new Set<BotActionKind>(['progress.pick']);

/** How long an interaction's webhook stays usable — Discord's own number, and
 *  the reason an ephemeral card eventually stops updating on its own. */
const INTERACTION_TOKEN_TTL_MS = 15 * 60 * 1000;

/**
 * What to add when a COMMAND answers with a form, which it cannot open.
 *
 * A command is deferred before its handler runs — the handler reaches the API
 * first, and that can outrun the three-second acknowledgement — and a deferred
 * interaction can never show a modal. Racing the defer trades a
 * guaranteed-degraded answer for an occasionally-lost one.
 *
 * So the ask becomes words naming the doors that DO work. The core supplies the
 * "what" (`RenderOptions.formNote`); this is the "how", a fact about slash
 * commands and so the adapter's.
 */
export const COMMAND_FORM_NOTES: Record<string, string> = {
  progress:
    'You can put it straight in the command — `/progress <target> amount:<number>` — ' +
    'or run `/progress` on its own and pick from the list.',
};

/** What the bot says when it cannot reach Pendi at all. **Not in `copy` on
 *  purpose:** every string the core owns is about something that happened to
 *  the PERSON, and this is about a deployment missing a variable. */
const NOT_CONFIGURED =
  "I can't reach Pendi from here just yet — that's on us, not you. " +
  'Try again in a little while and I should be back.';

/** What the bot says when a handler threw — distinct from
 *  {@link NOT_CONFIGURED}, which stays true until somebody redeploys, so this
 *  one invites a retry. **The alternative is silence:** `deferReply` shows
 *  "Pendi is thinking…" until something replaces it, and an uncaught throw
 *  leaves that up until Discord times it out fifteen minutes later. */
const SOMETHING_BROKE =
  'That one fell over on my end — nothing you did. Give it another go.';

/** A thrown error's stack for Nest's second argument, and nothing for a
 *  rejected non-error — passing a string there prints a stack that belongs to
 *  no throw. */
function stackOf(err: unknown): string | undefined {
  return err instanceof Error ? err.stack : undefined;
}

/** Whether this reply has to be ephemeral — everywhere but the bot's own DM.
 *  The one place that question is answered; see the file header for why
 *  `inGuild()` cannot express it and why an unknown context fails CLOSED. */
export function isEphemeral(interaction: RepliableInteraction): boolean {
  return interaction.context !== InteractionContextType.BotDM;
}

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
      // An unhandled rejection in a gateway listener takes the PROCESS down,
      // and one person's failed command is not a reason for everybody else's to
      // stop working.
      void this.dispatch(interaction).catch((err) => {
        this.log.error(`Interaction failed: ${String(err)}`, stackOf(err));
      });
    });
  }

  private async dispatch(interaction: Interaction): Promise<void> {
    // `await`, not `return`, on every branch: a returned promise rejects in the
    // caller, past the catch that owes this interaction an answer.
    try {
      if (interaction.isChatInputCommand()) {
        await this.onCommand(interaction);
      } else if (interaction.isButton()) {
        await this.onButton(interaction);
      } else if (interaction.isStringSelectMenu()) {
        await this.onSelect(interaction);
      } else if (interaction.isModalSubmit()) {
        await this.onModalSubmit(interaction);
      }
    } catch (err) {
      this.log.error(`Interaction failed: ${String(err)}`, stackOf(err));
      await this.confess(interaction);
    }
  }

  /**
   * Tell somebody the thing they asked for fell over. **The acknowledgement
   * already sent decides how, and the two are not interchangeable:**
   *
   *  - `deferReply` posted a "thinking" placeholder, which IS this reply, so it
   *    is edited.
   *  - `deferUpdate` posted nothing, and `editReply` there would rewrite the
   *    card they pressed — so the failure is said BESIDE it as an ephemeral
   *    follow-up.
   *
   * Its own failure is logged and swallowed: a second throw inside a throw
   * handler replaces a message nobody got with a crash nobody sees.
   */
  private async confess(interaction: Interaction): Promise<void> {
    if (!interaction.isRepliable()) return;
    const body = { content: SOMETHING_BROKE, embeds: [], components: [] };
    try {
      if (interaction.isChatInputCommand() && interaction.deferred) {
        await interaction.editReply(body);
        return;
      }
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({ ...body, flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.reply({
        ...body,
        ...(isEphemeral(interaction) ? { flags: MessageFlags.Ephemeral } : {}),
      });
    } catch (err) {
      this.log.error(
        `Could not say that it failed: ${String(err)}`,
        stackOf(err),
      );
    }
  }

  private async onCommand(
    interaction: ChatInputCommandInteraction,
  ): Promise<void> {
    const runtime = this.runtimes.runtime;
    const ephemeral = isEphemeral(interaction);
    // Both sides of the acknowledgement, because they fail differently and the
    // core can see neither: nothing before the first line means the gateway
    // never handed this process the interaction, and nothing after the second
    // means the placeholder somebody is looking at was never even posted.
    this.log.log(
      `/${interaction.commandName} received [user=${interaction.user.id} ephemeral=${ephemeral}]`,
    );
    await interaction.deferReply(
      ephemeral ? { flags: MessageFlags.Ephemeral } : {},
    );
    this.log.log(`/${interaction.commandName} deferred`);
    if (!runtime) return this.apologise(interaction);

    this.rememberHandle(interaction);
    const caps = capabilitiesFor(ephemeral);
    const target = new InteractionRelayTarget(interaction, ephemeral);
    const { subcommand, args } = argsFromOptions(interaction.options.data);

    const formNote = COMMAND_FORM_NOTES[interaction.commandName];
    const reply = await runtime.handleCommand({
      platform: this.platformOf(interaction),
      command: interaction.commandName,
      ...(subcommand ? { subcommand } : {}),
      args,
      caps,
      reply: new StreamRelay({
        target,
        caps,
        store: this.runtimes.store,
        // A command is already acknowledged by the time its reply exists, so a
        // form here becomes words — see {@link COMMAND_FORM_NOTES}.
        ...(formNote ? { formNote } : {}),
      }),
    });

    // `/focus` is the one command that draws something the server can change
    // behind the person's back.
    if (interaction.commandName === 'focus') {
      await this.syncLiveCard(interaction, reply, ephemeral, target);
    }
  }

  private async onButton(interaction: ButtonInteraction): Promise<void> {
    const runtime = this.runtimes.runtime;
    const decoded = decodeAction(interaction.customId);
    const drawsForm = decoded ? FORM_DRAWING_ACTIONS.has(decoded.kind) : false;

    // `deferUpdate`, not `deferReply`: a button belongs to a card, and pressing
    // it should change that card rather than post a second one underneath.
    if (!drawsForm) await interaction.deferUpdate();
    if (!runtime) return this.apologise(interaction);

    this.rememberHandle(interaction);
    const ephemeral = isEphemeral(interaction);
    const caps = capabilitiesFor(ephemeral);
    const target = new InteractionRelayTarget(interaction, ephemeral);

    const reply = await runtime.handleAction({
      platform: this.platformOf(interaction),
      actionId: interaction.customId,
      caps,
      reply: new StreamRelay({
        target,
        caps,
        store: this.runtimes.store,
        // Only where we deliberately did not defer — see FORM_DRAWING_ACTIONS.
        ...(drawsForm ? { modalId: interaction.customId } : {}),
      }),
    });

    await this.openModalOrWarn(
      interaction,
      reply,
      interaction.customId,
      drawsForm,
      decoded?.kind,
    );

    if (decoded?.kind === 'pomodoro.ctl') {
      await this.syncLiveCard(interaction, reply, ephemeral, target);
    }
  }

  private async onSelect(
    interaction: StringSelectMenuInteraction,
  ): Promise<void> {
    const runtime = this.runtimes.runtime;

    // The picked VALUE, never the menu's own custom id: one menu carries many
    // actions, and the menu's id is a marker that decodes to nothing by design
    // (render/custom-id.ts) — so deciding the modal question from it decides it
    // wrongly for every row.
    const actionId = interaction.values[0];
    const decoded = actionId ? decodeAction(actionId) : null;
    const drawsForm = decoded ? FORM_DRAWING_ACTIONS.has(decoded.kind) : false;

    if (!drawsForm) await interaction.deferUpdate();
    if (!actionId) return;
    if (!runtime) return this.apologise(interaction);

    this.rememberHandle(interaction);
    const ephemeral = isEphemeral(interaction);
    const caps = capabilitiesFor(ephemeral);

    const reply = await runtime.handleAction({
      platform: this.platformOf(interaction),
      actionId,
      caps,
      reply: new StreamRelay({
        target: new InteractionRelayTarget(interaction, ephemeral),
        caps,
        store: this.runtimes.store,
        ...(drawsForm ? { modalId: actionId } : {}),
      }),
    });

    await this.openModalOrWarn(
      interaction,
      reply,
      actionId,
      drawsForm,
      decoded?.kind,
    );
  }

  private async onModalSubmit(
    interaction: ModalSubmitInteraction,
  ): Promise<void> {
    const runtime = this.runtimes.runtime;
    const ephemeral = isEphemeral(interaction);
    // A modal opened from a card updates that card; one opened from a command
    // is its own answer.
    if (interaction.isFromMessage()) await interaction.deferUpdate();
    else {
      await interaction.deferReply(
        ephemeral ? { flags: MessageFlags.Ephemeral } : {},
      );
    }
    if (!runtime) return this.apologise(interaction);

    this.rememberHandle(interaction);
    const caps = capabilitiesFor(ephemeral);
    // Text inputs only. Discord's modals have grown selects, checkboxes and
    // file uploads; a core `BotForm` asks for text and numbers, so anything
    // else on a submission is not something this bot put there.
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
        target: new InteractionRelayTarget(interaction, ephemeral),
        caps,
        store: this.runtimes.store,
      }),
    });
  }

  /**
   * Open the modal a reply asked for — or say why one could not be.
   *
   * The warning is the safety net under {@link FORM_DRAWING_ACTIONS}: an action
   * that starts answering with a form and is not added to that set still
   * reaches the person as words, and the log names the one line that would
   * restore the modal.
   */
  private async openModalOrWarn(
    interaction: ButtonInteraction | StringSelectMenuInteraction,
    reply: Reply,
    actionId: string,
    drawsForm: boolean,
    kind: string | undefined,
  ): Promise<void> {
    if (drawsForm) {
      const modal = renderModal(reply, actionId);
      if (modal) await interaction.showModal(modal);
      // A form-drawing action that answered with a MESSAGE instead has already
      // been delivered by the relay, which opens the response itself when
      // nothing has acknowledged yet (`InteractionRelayTarget.edit`). This is
      // the residual case where nothing was sent at all, and an interaction
      // nobody answered shows the person an error.
      else if (!interaction.deferred && !interaction.replied) {
        await interaction.deferUpdate();
      }
      return;
    }
    if (reply.form) {
      this.log.warn(
        `Action "${kind}" answered with a form; add it to FORM_DRAWING_ACTIONS to open a modal.`,
      );
    }
  }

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

  /** Start or stop watching the focus card this interaction just drew. A reply
   *  with a card is a running session; one without is a stopped timer, and a
   *  card nobody should keep editing. */
  private async syncLiveCard(
    interaction: RepliableInteraction,
    reply: Reply,
    ephemeral: boolean,
    target: InteractionRelayTarget,
  ): Promise<void> {
    if (!reply.card) {
      await this.live.forget(interaction.user.id);
      return;
    }
    const drawn = target.primaryMessage;
    if (!drawn) return;
    // The handle follows the SAME question as the reply's privacy, and has to:
    // an ephemeral message lives only inside its interaction and is reachable
    // for fifteen minutes through that webhook, while a bot DM's real message
    // is fetchable for as long as it exists. Reading this from anything but
    // `ephemeral` hands a webhook handle to a message that has a channel.
    const handle: LiveCardHandle = ephemeral
      ? {
          kind: 'webhook',
          token: interaction.token,
          messageId: drawn.id,
          expiresAtMs: interaction.createdTimestamp + INTERACTION_TOKEN_TTL_MS,
        }
      : { kind: 'rest', channelId: drawn.channelId, messageId: drawn.id };
    await this.live.register(interaction.user.id, ephemeral, handle);
  }

  /** The deployment, not the person, is misconfigured. Copes with both
   *  acknowledgement states: a form-drawing action is deliberately left
   *  un-deferred, and `editReply` on an unanswered interaction FAILS — which
   *  would turn a configuration problem into silence. */
  private async apologise(interaction: RepliableInteraction): Promise<void> {
    const body = { content: NOT_CONFIGURED, embeds: [], components: [] };
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(body);
      return;
    }
    await interaction.reply({
      ...body,
      ...(isEphemeral(interaction) ? { flags: MessageFlags.Ephemeral } : {}),
    });
  }
}
