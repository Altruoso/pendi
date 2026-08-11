// The routing layer, driven by plain objects.
//
// discord.js is never connected here: an interaction is an object with a
// handful of fields and a few methods, and every decision this service makes is
// a function of those fields. The absence of this file is why the ephemerality
// bug below shipped — `inGuild()` reads correctly right up until you write down
// the three contexts and notice one of them is a room full of people.

import {
  ComponentType,
  InteractionContextType,
  MessageFlags,
} from 'discord.js';
import {
  BOT_COMMAND_DESCRIPTORS,
  encodeAction,
  MemoryPendingActionStore,
} from '@pendi/bot-core';
import type { BotRuntime, Reply } from '@pendi/bot-core';
import type { TokenBrokerService } from '../link/token-broker.service';
import type { LiveViewRegistry } from '../live/live-view.registry';
import type { BotRuntimeService } from '../runtime/bot-runtime.service';
import type { DiscordClientProvider } from './discord-client.provider';
import {
  COMMAND_FORM_NOTES,
  InteractionsService,
  isEphemeral,
} from './interactions.service';

// ── Fakes ──────────────────────────────────────────────────────────────────

class FakeInteraction {
  deferred = false;
  replied = false;
  readonly calls: string[] = [];
  deferReplyOptions: unknown;
  shownModal: unknown;
  editedWith: unknown;
  readonly user = { id: 'discord-1', username: 'sam', displayName: 'Sam' };
  readonly channelId = 'chan-1';
  readonly locale = 'en-GB';
  readonly token = 'interaction-token';
  readonly createdTimestamp = 1_700_000_000_000;
  readonly webhook = {
    editMessage: async () => ({ id: 'm1', channelId: 'chan-1' }),
  };

  constructor(readonly context: InteractionContextType) {}

  async deferReply(options?: unknown): Promise<void> {
    this.calls.push('deferReply');
    this.deferReplyOptions = options;
    this.deferred = true;
  }
  async deferUpdate(): Promise<void> {
    this.calls.push('deferUpdate');
    this.deferred = true;
  }
  async reply(body: unknown): Promise<void> {
    this.calls.push('reply');
    this.replied = true;
    this.editedWith = body;
  }
  async editReply(body: unknown): Promise<{ id: string; channelId: string }> {
    // Discord refuses to edit a response that does not exist yet, and so does
    // discord.js — `InteractionResponses#editReply` throws InteractionNotReplied
    // when neither deferred nor replied. The fake enforces it because a fake
    // that tolerates what the platform rejects proves only its own tolerance,
    // and this exact hazard shipped once already.
    if (!this.deferred && !this.replied) {
      throw new Error('InteractionNotReplied: the reply has not been sent yet');
    }
    this.calls.push('editReply');
    this.editedWith = body;
    return { id: 'msg-1', channelId: this.channelId };
  }

  async fetchReply(): Promise<{ id: string; channelId: string }> {
    this.calls.push('fetchReply');
    return { id: 'msg-1', channelId: this.channelId };
  }
  async followUp(): Promise<{ id: string; channelId: string }> {
    this.calls.push('followUp');
    return { id: 'msg-2', channelId: this.channelId };
  }
  async showModal(modal: unknown): Promise<void> {
    this.calls.push('showModal');
    this.replied = true;
    this.shownModal = modal;
  }
}

class FakeCommand extends FakeInteraction {
  constructor(
    context: InteractionContextType,
    readonly commandName = 'day',
    optionData: unknown[] = [],
  ) {
    super(context);
    this.options = { data: optionData };
  }
  options: { data: unknown[] };
  isChatInputCommand = () => true;
  isButton = () => false;
  isStringSelectMenu = () => false;
  isModalSubmit = () => false;
}

class FakeButton extends FakeInteraction {
  constructor(
    context: InteractionContextType,
    readonly customId: string,
  ) {
    super(context);
  }
  isChatInputCommand = () => false;
  isButton = () => true;
  isStringSelectMenu = () => false;
  isModalSubmit = () => false;
}

class FakeSelect extends FakeInteraction {
  constructor(
    context: InteractionContextType,
    readonly values: string[],
  ) {
    super(context);
  }
  readonly customId = 'pendi.choice';
  isChatInputCommand = () => false;
  isButton = () => false;
  isStringSelectMenu = () => true;
  isModalSubmit = () => false;
}

class FakeModalSubmit extends FakeInteraction {
  constructor(
    context: InteractionContextType,
    readonly customId: string,
    readonly fromMessage = true,
  ) {
    super(context);
  }
  readonly fields = {
    fields: new Map([
      [
        'amount',
        { type: ComponentType.TextInput, customId: 'amount', value: '5' },
      ],
      ['ignored', { type: ComponentType.StringSelect, customId: 'ignored' }],
    ]),
  };
  isFromMessage = () => this.fromMessage;
  isChatInputCommand = () => false;
  isButton = () => false;
  isStringSelectMenu = () => false;
  isModalSubmit = () => true;
}

interface Dispatched {
  command?: string;
  subcommand?: string;
  args?: unknown;
  actionId?: string;
  values?: Record<string, string>;
  ephemeral: boolean;
}

function build(reply: Reply, opts: { runtime?: boolean } = {}) {
  const dispatched: Dispatched[] = [];
  const registered: { ephemeral: boolean; handle: unknown }[] = [];
  const forgotten: string[] = [];

  const runtime: BotRuntime = {
    async handleCommand(inv) {
      dispatched.push({
        command: inv.command,
        ...(inv.subcommand ? { subcommand: inv.subcommand } : {}),
        args: inv.args,
        ephemeral: inv.caps.ephemeral,
      });
      await inv.reply.finish(reply);
      return reply;
    },
    async handleAction(inv) {
      dispatched.push({
        actionId: inv.actionId,
        ...(inv.values ? { values: inv.values } : {}),
        ephemeral: inv.caps.ephemeral,
      });
      await inv.reply.finish(reply);
      return reply;
    },
  };

  const service = new InteractionsService(
    { client: null } as unknown as DiscordClientProvider,
    {
      runtime: opts.runtime === false ? null : runtime,
      store: new MemoryPendingActionStore(),
    } as unknown as BotRuntimeService,
    { noteHandle: () => {} } as unknown as TokenBrokerService,
    {
      register: async (_id: string, ephemeral: boolean, handle: unknown) => {
        registered.push({ ephemeral, handle });
      },
      forget: async (id: string) => {
        forgotten.push(id);
      },
    } as unknown as LiveViewRegistry,
  );

  // `dispatch` is the private entry the gateway listener calls; driving it
  // directly is the point of the fakes.
  const run = (interaction: unknown) =>
    (service as unknown as { dispatch(i: unknown): Promise<void> }).dispatch(
      interaction,
    );

  return { run, dispatched, registered, forgotten };
}

const TEXT: Reply = { text: 'Here is your day.' };
const CARD: Reply = {
  text: 'Focusing',
  card: { title: 'Focusing', fields: [{ label: 'Phase', value: 'Focusing' }] },
};
const FORM: Reply = {
  text: 'How much?',
  form: {
    title: 'Log progress',
    fields: [{ key: 'amount', label: 'How much', kind: 'number' }],
  },
};

// ── Ephemerality ───────────────────────────────────────────────────────────

describe('isEphemeral — the privacy question, per context', () => {
  it('is false ONLY in the bot own DM', () => {
    const cases: [InteractionContextType, boolean][] = [
      [InteractionContextType.Guild, true],
      [InteractionContextType.PrivateChannel, true],
      [InteractionContextType.BotDM, false],
    ];
    for (const [context, expected] of cases) {
      expect(isEphemeral({ context } as never)).toBe(expected);
    }
  });

  it('fails CLOSED for a context it does not recognise', () => {
    // Discord types this nullable, and a future context is not a bot DM.
    expect(isEphemeral({ context: null } as never)).toBe(true);
    expect(isEphemeral({ context: 99 } as never)).toBe(true);
  });
});

describe('commands — where the answer goes', () => {
  it('is ephemeral in a guild', async () => {
    const { run, dispatched } = build(TEXT);
    const interaction = new FakeCommand(InteractionContextType.Guild);
    await run(interaction);
    expect(interaction.deferReplyOptions).toEqual({
      flags: MessageFlags.Ephemeral,
    });
    expect(dispatched[0]?.ephemeral).toBe(true);
  });

  it('is ephemeral in a GROUP DM — the case inGuild() gets wrong', async () => {
    // A private channel is not a guild, and it is also not private: the other
    // people in it would read every non-ephemeral reply.
    const { run, dispatched } = build(TEXT);
    const interaction = new FakeCommand(InteractionContextType.PrivateChannel);
    await run(interaction);
    expect(interaction.deferReplyOptions).toEqual({
      flags: MessageFlags.Ephemeral,
    });
    expect(dispatched[0]?.ephemeral).toBe(true);
  });

  it('is a real message in the bot own DM', async () => {
    const { run, dispatched } = build(TEXT);
    const interaction = new FakeCommand(InteractionContextType.BotDM);
    await run(interaction);
    expect(interaction.deferReplyOptions).toEqual({});
    expect(dispatched[0]?.ephemeral).toBe(false);
  });

  it('defers before doing any work', async () => {
    const { run } = build(TEXT);
    const interaction = new FakeCommand(InteractionContextType.Guild);
    await run(interaction);
    expect(interaction.calls[0]).toBe('deferReply');
  });

  it('answers a command form in words, naming both doors that work', async () => {
    // A command is deferred before its handler runs, so a modal can never open
    // here — `/progress <target>` with no amount used to ask a question with
    // nothing to type into. The ask now survives in bot-core's own wording, and
    // the adapter adds how to supply it on Discord.
    const { run } = build(FORM);
    const interaction = new FakeCommand(
      InteractionContextType.Guild,
      'progress',
    );
    await run(interaction);

    const body = interaction.editedWith as { content: string };
    expect(body.content).toContain('Log progress — tell me: How much');
    expect(body.content).toContain('/progress <target> amount:<number>');
    expect(body.content).toContain('run `/progress` on its own');
  });

  it('names only commands and arguments the core actually declares', async () => {
    // The note hardcodes core vocabulary — a command name and an argument name
    // — so a rename in bot-core would either silently kill it or leave it
    // advertising an option that no longer exists. Neither fails a typecheck.
    for (const command of Object.keys(COMMAND_FORM_NOTES)) {
      const descriptor = BOT_COMMAND_DESCRIPTORS.find(
        (c) => c.name === command,
      );
      expect(descriptor).toBeDefined();

      // Every argument the note tells somebody to pass must exist on it.
      const note = COMMAND_FORM_NOTES[command] ?? '';
      const named = [...note.matchAll(/(\w+):</g)].map((m) => m[1]);
      expect(named.length).toBeGreaterThan(0);
      const args = (descriptor?.args ?? []).map((a) => a.name);
      for (const argName of named) expect(args).toContain(argName);
    }
  });

  it('adds no such note to a command that never draws a form', async () => {
    const { run } = build(TEXT);
    const interaction = new FakeCommand(InteractionContextType.Guild, 'day');
    await run(interaction);
    expect((interaction.editedWith as { content: string }).content).toBe(
      'Here is your day.',
    );
  });

  it('reads subcommand and arguments off the interaction', async () => {
    const { run, dispatched } = build(TEXT);
    const interaction = new FakeCommand(InteractionContextType.Guild, 'todo', [
      {
        name: 'add',
        type: 1,
        options: [{ name: 'title', type: 3, value: 'Buy milk' }],
      },
    ]);
    await run(interaction);
    expect(dispatched[0]).toMatchObject({
      command: 'todo',
      subcommand: 'add',
      args: { title: 'Buy milk' },
    });
  });
});

// ── The live focus card ────────────────────────────────────────────────────

describe('the live card handle follows the same question as the reply', () => {
  it('takes a webhook handle where the reply was ephemeral', async () => {
    const { run, registered } = build(CARD);
    await run(new FakeCommand(InteractionContextType.Guild, 'focus'));
    expect(registered[0]?.ephemeral).toBe(true);
    expect(registered[0]?.handle).toMatchObject({ kind: 'webhook' });
  });

  it('takes a webhook handle in a group DM too', async () => {
    // The bug this guards: a private channel is not a guild, so the old test
    // would have handed a REST handle to a message that has no fetchable
    // channel — and the card would silently stop updating.
    const { run, registered } = build(CARD);
    await run(new FakeCommand(InteractionContextType.PrivateChannel, 'focus'));
    expect(registered[0]?.handle).toMatchObject({ kind: 'webhook' });
  });

  it('takes a REST handle in the bot own DM, where the message is real', async () => {
    const { run, registered } = build(CARD);
    await run(new FakeCommand(InteractionContextType.BotDM, 'focus'));
    expect(registered[0]?.ephemeral).toBe(false);
    expect(registered[0]?.handle).toMatchObject({
      kind: 'rest',
      channelId: 'chan-1',
      messageId: 'msg-1',
    });
  });

  it('forgets the card when the timer has stopped', async () => {
    const { run, registered, forgotten } = build(TEXT);
    await run(new FakeCommand(InteractionContextType.BotDM, 'focus'));
    expect(registered).toEqual([]);
    expect(forgotten).toEqual(['discord-1']);
  });

  it('watches nothing for a command that is not /focus', async () => {
    const { run, registered, forgotten } = build(CARD);
    await run(new FakeCommand(InteractionContextType.BotDM, 'day'));
    expect(registered).toEqual([]);
    expect(forgotten).toEqual([]);
  });
});

// ── Buttons ────────────────────────────────────────────────────────────────

describe('buttons', () => {
  const stopId = encodeAction({ kind: 'pomodoro.ctl', op: 'stop' });

  it('defers with an UPDATE, so the card changes instead of gaining a sibling', async () => {
    const { run, dispatched } = build(TEXT);
    const interaction = new FakeButton(InteractionContextType.Guild, stopId);
    await run(interaction);
    expect(interaction.calls[0]).toBe('deferUpdate');
    expect(dispatched[0]?.actionId).toBe(stopId);
  });

  it('passes a stale id through untouched, for the core to answer warmly', async () => {
    const { run, dispatched } = build({
      text: 'That button is from an older Pendi.',
    });
    const interaction = new FakeButton(
      InteractionContextType.Guild,
      '9|nope|x',
    );
    await run(interaction);
    // Undecodable is not unroutable: `handleAction` owns that copy, so the
    // adapter must not intercept it.
    expect(interaction.calls[0]).toBe('deferUpdate');
    expect(dispatched[0]?.actionId).toBe('9|nope|x');
  });

  it('opens a modal for a form-drawing action, WITHOUT deferring first', async () => {
    const pickId = encodeAction({
      kind: 'progress.pick',
      subject: 'pursuit',
      id: 'p1',
    });
    const { run } = build(FORM);
    const interaction = new FakeButton(InteractionContextType.Guild, pickId);
    await run(interaction);

    // Discord refuses a modal on an acknowledged interaction, so the defer has
    // to be skipped for exactly these.
    expect(interaction.calls).not.toContain('deferUpdate');
    expect(interaction.calls).toContain('showModal');
    expect(interaction.shownModal).toMatchObject({
      custom_id: pickId,
      title: 'Log progress',
    });
  });

  it('DELIVERS the message when a form-drawing action answers with one', async () => {
    const pickId = encodeAction({
      kind: 'progress.pick',
      subject: 'pursuit',
      id: 'p1',
    });
    // The stale-target branch of `progress.pick`: the pursuit was renamed,
    // completed or deleted since the menu was drawn, so it re-resolves, finds
    // nothing, and answers with words instead of a form. The interaction was
    // deliberately NOT deferred so a modal could still open — so the reply has
    // to OPEN the response rather than edit one that was never sent.
    const { run } = build({ text: 'Nothing to log yet.' });
    const interaction = new FakeButton(InteractionContextType.Guild, pickId);
    await run(interaction);

    expect(interaction.calls).toContain('reply');
    expect(interaction.editedWith).toMatchObject({
      content: 'Nothing to log yet.',
      flags: MessageFlags.Ephemeral,
    });
  });
});

// ── Select menus ───────────────────────────────────────────────────────────

describe('select menus', () => {
  const pickId = encodeAction({
    kind: 'progress.pick',
    subject: 'pursuit',
    id: 'p1',
  });

  it('routes the picked VALUE, not the menu marker', async () => {
    const { run, dispatched } = build(TEXT);
    const doneId = encodeAction({ kind: 'todo.done', todoId: 'todo:1' });
    await run(new FakeSelect(InteractionContextType.Guild, [doneId]));
    expect(dispatched[0]?.actionId).toBe(doneId);
  });

  it('opens the modal a picked target asks for', async () => {
    // The whole /progress flow: pick a target from the menu, then say how much.
    // Deferring here is what made the core's only form unreachable on Discord.
    const { run } = build(FORM);
    const interaction = new FakeSelect(InteractionContextType.Guild, [pickId]);
    await run(interaction);

    expect(interaction.calls).not.toContain('deferUpdate');
    expect(interaction.calls).toContain('showModal');
    expect(interaction.shownModal).toMatchObject({ custom_id: pickId });
  });

  it('shows the person something when the picked target went stale', async () => {
    // End to end, the whole hazard: pick a row from `/progress`, and between
    // the menu being drawn and the pick landing, the pursuit was renamed,
    // completed or deleted. `progress.pick` re-resolves (it never trusts the
    // label), finds nothing, and answers with words. Because the interaction
    // was left un-acknowledged so a modal COULD open, editing a reply that was
    // never sent throws — and the pick produced nothing at all.
    const { run } = build({ text: 'Nothing to log yet.' });
    const interaction = new FakeSelect(InteractionContextType.Guild, [pickId]);
    await run(interaction);

    expect(interaction.calls).toContain('reply');
    expect(interaction.editedWith).toMatchObject({
      content: 'Nothing to log yet.',
      flags: MessageFlags.Ephemeral,
    });
  });

  it('still defers for a row that does not draw a form', async () => {
    const commitId = encodeAction({ kind: 'ai.commit', nonce: 'n1' });
    const { run } = build(TEXT);
    const interaction = new FakeSelect(InteractionContextType.Guild, [
      commitId,
    ]);
    await run(interaction);
    expect(interaction.calls[0]).toBe('deferUpdate');
  });

  it('does nothing for a menu that came back with no value', async () => {
    const { run, dispatched } = build(TEXT);
    await run(new FakeSelect(InteractionContextType.Guild, []));
    expect(dispatched).toEqual([]);
  });
});

// ── Modal submissions ──────────────────────────────────────────────────────

describe('modal submissions', () => {
  const pickId = encodeAction({
    kind: 'progress.pick',
    subject: 'pursuit',
    id: 'p1',
  });

  it('routes back by the id the modal was opened with, carrying text values', async () => {
    const { run, dispatched } = build(TEXT);
    await run(new FakeModalSubmit(InteractionContextType.Guild, pickId));
    expect(dispatched[0]).toMatchObject({
      actionId: pickId,
      // Only the text input: a select or a checkbox on a submission is not
      // something a core `BotForm` put there.
      values: { amount: '5' },
    });
  });

  it('updates the card it came from, and replies fresh when it did not', async () => {
    const { run } = build(TEXT);
    const fromCard = new FakeModalSubmit(InteractionContextType.Guild, pickId);
    await run(fromCard);
    expect(fromCard.calls[0]).toBe('deferUpdate');

    const standalone = new FakeModalSubmit(
      InteractionContextType.Guild,
      pickId,
      false,
    );
    await run(standalone);
    expect(standalone.calls[0]).toBe('deferReply');
  });
});

// ── An unconfigured deployment ─────────────────────────────────────────────

describe('with no runtime', () => {
  it('apologises through editReply once it has deferred', async () => {
    const { run } = build(TEXT, { runtime: false });
    const interaction = new FakeCommand(InteractionContextType.Guild);
    await run(interaction);
    expect(interaction.calls).toEqual(['deferReply', 'editReply']);
    expect(interaction.editedWith).toMatchObject({
      content: expect.stringContaining("can't reach Pendi"),
    });
  });

  it('apologises through reply when it deliberately did not defer', async () => {
    // A form-drawing action skips the defer to keep the modal option open, so
    // the apology has to open the conversation rather than edit it.
    const pickId = encodeAction({
      kind: 'progress.pick',
      subject: 'pursuit',
      id: 'p1',
    });
    const { run } = build(TEXT, { runtime: false });
    const interaction = new FakeButton(InteractionContextType.Guild, pickId);
    await run(interaction);
    expect(interaction.calls).toEqual(['reply']);
    expect(interaction.editedWith).toMatchObject({
      flags: MessageFlags.Ephemeral,
    });
  });
});
