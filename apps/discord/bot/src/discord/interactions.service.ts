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
// **Ephemeral everywhere except the bot's own DM.** A person's day, their
// to-dos and their trackers are theirs, so the question is only ever "is this
// conversation already private?" — and exactly one context is: a DM with THIS
// bot, where the only two parties are the person and Pendi. A guild is
// obviously shared; so is a group DM, and so is a friend DM the bot was carried
// into by a user install, where the other human sees every non-ephemeral
// message. The test is therefore `context === BotDM`, NOT `inGuild()`:
// `inGuild()` is false for both the private one and the shared ones, which
// would publish somebody's life to a room full of their friends.
//
// It fails CLOSED. `context` is nullable, and an unrecognised context is not a
// bot DM, so it gets an ephemeral reply — the wrong-but-private answer.
//
// In the one non-ephemeral place, privacy means a REAL message: editable
// forever, scrollable tomorrow, and the reason a focus card in a DM keeps
// updating long past the fifteen minutes an interaction webhook lives.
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

/**
 * Action kinds that answer with a modal rather than a message.
 *
 * An action listed here is NOT deferred, so `showModal` is still the first
 * acknowledgement Discord sees — which it has to be, because Discord refuses to
 * open a modal on an interaction that has already been acknowledged.
 *
 * `progress.pick` is the core's one two-halved action: `run` answers a picked
 * target by opening a form, and `submit` receives what was typed into it. Its
 * spec states the adapter's side of that contract outright — the modal is
 * labelled with the SAME action id that was just dispatched, so the submission
 * routes itself back with no second lookup table.
 */
const FORM_DRAWING_ACTIONS = new Set<BotActionKind>(['progress.pick']);

/**
 * How long an interaction's webhook stays usable. Discord's own number, and the
 * reason an ephemeral card eventually stops updating on its own.
 */
const INTERACTION_TOKEN_TTL_MS = 15 * 60 * 1000;

/**
 * What to add when a COMMAND answers with a form, which it cannot open.
 *
 * A command is deferred before its handler runs, because the handler reaches
 * the API first — `/progress` reads every pursuit, project and playlist entry
 * before it discovers it needs an amount — and that can outrun Discord's
 * three-second acknowledgement. A deferred interaction can never show a modal,
 * so racing the defer would trade a guaranteed-degraded answer for an
 * occasionally-lost one, and a missed acknowledgement is the failure Discord
 * shows the person in red.
 *
 * So the ask becomes words, and the words name the doors that DO work. Both of
 * them: the argument on this same command, and the bare command whose select
 * menu opens the modal properly. The core supplies the "what" (see
 * `RenderOptions.formNote`); this is the "how", which is a fact about slash
 * commands and belongs to the adapter.
 */
export const COMMAND_FORM_NOTES: Record<string, string> = {
  progress:
    'You can put it straight in the command — `/progress <target> amount:<number>` — ' +
    'or run `/progress` on its own and pick from the list.',
};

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

/**
 * What the bot says when a handler threw.
 *
 * Distinct from {@link NOT_CONFIGURED}, which is about a deployment missing a
 * variable and stays true until somebody redeploys. This one is about a single
 * command that fell over, so it invites the retry that one is worth.
 *
 * It exists because the alternative is silence: a slash command is answered by
 * `deferReply`, which shows "Pendi is thinking…" until something replaces it.
 * A throw with nothing to catch it leaves that placeholder up until Discord
 * times it out fifteen minutes later, so the failure a person actually sees is
 * a bot that stopped mid-sentence rather than one that said it could not.
 */
const SOMETHING_BROKE =
  'That one fell over on my end — nothing you did. Give it another go.';

/**
 * Whether this reply has to be ephemeral, which is everywhere but the bot's own
 * DM.
 *
 * The question is not "is this a server?" but "is anyone else in the room?",
 * and exactly one context answers no. `inGuild()` cannot express that: it is
 * false for a bot DM *and* for a group DM *and* for a friend DM the bot was
 * carried into by a user install — so using it would answer somebody's `/day`
 * in front of their friends. `context` names the case directly.
 *
 * Nullable, and an unknown context is not a bot DM, so this fails CLOSED: the
 * unrecognised case gets privacy it may not have needed, never exposure it did.
 */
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
      // Fire and forget with a floor: an unhandled rejection in a gateway
      // listener takes the process down, and one person's failed command is not
      // a reason for everybody else's to stop working.
      void this.dispatch(interaction).catch((err) => {
        this.log.error(`Interaction failed: ${String(err)}`);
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
      this.log.error(`Interaction failed: ${String(err)}`);
      await this.confess(interaction);
    }
  }

  /**
   * Tell somebody the thing they asked for fell over.
   *
   * The acknowledgement already sent decides how, and the two are not
   * interchangeable:
   *
   *  - A command was acknowledged with `deferReply`, which posted a "thinking"
   *    placeholder. That placeholder IS this reply, so it is edited. Leaving it
   *    is the bug this method exists for — Discord shows it for fifteen minutes
   *    before giving up, so the person sees a bot that stopped mid-sentence.
   *  - A button was acknowledged with `deferUpdate`, which posted nothing.
   *    `editReply` there rewrites the card they pressed, so the failure is said
   *    BESIDE it as an ephemeral follow-up and the card is left alone.
   *
   * Its own failure is logged and swallowed: this runs inside the handler for a
   * throw, and a second throw here would replace a message nobody got with a
   * crash nobody sees.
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
      this.log.error(`Could not say that it failed: ${String(err)}`);
    }
  }

  // ── Slash commands ───────────────────────────────────────────────────────

  private async onCommand(
    interaction: ChatInputCommandInteraction,
  ): Promise<void> {
    const runtime = this.runtimes.runtime;
    const ephemeral = isEphemeral(interaction);
    await interaction.deferReply(
      ephemeral ? { flags: MessageFlags.Ephemeral } : {},
    );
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
        // form here becomes words — see COMMAND_FORM_NOTES for why, and what
        // gets said instead.
        ...(formNote ? { formNote } : {}),
      }),
    });

    // `/focus` is the one command that draws something the server can change
    // behind the person's back.
    if (interaction.commandName === 'focus') {
      await this.syncLiveCard(interaction, reply, ephemeral, target);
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
        // Only when we deliberately did not defer — see FORM_DRAWING_ACTIONS.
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

  // ── Select menus ─────────────────────────────────────────────────────────

  private async onSelect(
    interaction: StringSelectMenuInteraction,
  ): Promise<void> {
    const runtime = this.runtimes.runtime;

    // The action is the picked VALUE, never the menu's own custom id — one menu
    // carries many actions, so routing on the component would route every row
    // to the same place. The menu's id is a marker that decodes to nothing by
    // design, so deciding the modal question from it would decide it wrongly
    // for every row. See render/custom-id.ts.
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

  // ── Modal submissions ────────────────────────────────────────────────────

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
        target: new InteractionRelayTarget(interaction, ephemeral),
        caps,
        store: this.runtimes.store,
      }),
    });
  }

  // ── Shared ───────────────────────────────────────────────────────────────

  /**
   * Open the modal a reply asked for — or say why one could not be.
   *
   * The warning is the safety net under {@link FORM_DRAWING_ACTIONS}: if an
   * action starts answering with a form and nobody adds it to that set, the ask
   * still reaches the person as words (a core reply's `text` always carries the
   * complete answer) and the log names the one line that would restore the
   * modal. Silence here is how `/progress` shipped asking a question with
   * nothing to type into.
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
      // A form-drawing action that answered with a MESSAGE instead — the
      // stale-target branch of `progress.pick`, say — has already been
      // delivered by the relay, which opens the response itself when nothing
      // has acknowledged yet (see InteractionRelayTarget.edit). So this is not
      // the delivery path; it is the residual case where nothing was sent at
      // all, and an interaction nobody answered shows the person an error.
      // Acknowledging costs one call and removes that.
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

  /**
   * Start or stop watching the focus card this interaction just drew.
   *
   * A reply with a card is a running session; one without is the timer having
   * stopped, and a card nobody should keep editing.
   */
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
    // an ephemeral message exists only inside its interaction and can be
    // reached for fifteen minutes through that webhook, while the real message
    // a bot DM gets is fetchable and editable for as long as it exists. Reading
    // this from anything but `ephemeral` would hand a webhook handle to a
    // message that has a channel, or the reverse.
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

  /**
   * The deployment, not the person, is misconfigured. Say so warmly and stop.
   *
   * It has to cope with both acknowledgement states: a form-drawing action is
   * deliberately left un-deferred so a modal can still open, and `editReply` on
   * an interaction nobody has answered yet fails — which would turn a
   * configuration problem into silence.
   */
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
