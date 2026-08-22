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
  /** Make `editReply` throw, to prove the confession swallows its own failure. */
  failEditReply = false;
  readonly user = { id: 'discord-1', username: 'sam', displayName: 'Sam' };
  readonly channelId = 'chan-1';
  readonly locale = 'en-GB';
  readonly token = 'interaction-token';
  readonly createdTimestamp = 1_700_000_000_000;
  readonly webhook = {
    editMessage: async () => ({ id: 'm1', channelId: 'chan-1' }),
  };

  constructor(readonly context: InteractionContextType) {}

  /** Every interaction this adapter handles is repliable; the real class
   *  exposes this and the fake must too, or a guard written against the
   *  platform passes here and throws in production. */
  isRepliable = () => true;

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
    if (this.failEditReply) throw new Error('Discord said no');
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

function build(reply: Reply, opts: { runtime?: boolean; throws?: Error } = {}) {
  const dispatched: Dispatched[] = [];
  const registered: { ephemeral: boolean; handle: unknown }[] = [];
  const forgotten: string[] = [];

  const runtime: BotRuntime = {
    async handleCommand(inv) {
      if (opts.throws) throw opts.throws;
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
      if (opts.throws) throw opts.throws;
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

// ── A handler that throws ──────────────────────────────────────────────────
//
// `deferReply` posts a "thinking" placeholder that only a later write replaces.
// Nothing in the gateway listener owed the interaction an answer when a handler
// threw — the rejection was logged and dropped — so the placeholder stood until
// Discord expired it fifteen minutes later. Every command shares that path, so
// one broken call read as a bot that stopped mid-sentence.

describe('a handler that throws still gets answered', () => {
  const boom = new Error('getEntitlement exploded');

  it('replaces the thinking placeholder instead of leaving it up', async () => {
    const { run } = build(TEXT, { throws: boom });
    const interaction = new FakeCommand(InteractionContextType.Guild);
    await run(interaction);
    expect(interaction.calls).toEqual(['deferReply', 'editReply']);
    expect(
      String((interaction.editedWith as { content?: string }).content),
    ).toContain('fell over');
  });

  it('does not leave the interaction unanswered in any context', async () => {
    for (const ctx of [
      InteractionContextType.Guild,
      InteractionContextType.BotDM,
      InteractionContextType.PrivateChannel,
    ]) {
      const { run } = build(TEXT, { throws: boom });
      const interaction = new FakeCommand(ctx);
      await run(interaction);
      expect(interaction.calls).toContain('editReply');
    }
  });

  it('says it BESIDE a pressed button, never over the card', async () => {
    // `deferUpdate` acknowledged without a placeholder, so there is nothing to
    // replace — and `editReply` here would rewrite the card the person pressed,
    // turning a failed action into a destroyed message.
    const { run } = build(TEXT, { throws: boom });
    const interaction = new FakeButton(
      InteractionContextType.Guild,
      encodeAction({ kind: 'pomodoro.ctl', op: 'stop' }),
    );
    await run(interaction);
    expect(interaction.calls).toEqual(['deferUpdate', 'followUp']);
    expect(interaction.calls).not.toContain('editReply');
  });

  it('swallows its own failure rather than crashing the listener', async () => {
    // The confession runs inside the handler for a throw. A second throw here
    // would replace a message nobody received with a rejection nobody sees.
    const { run } = build(TEXT, { throws: boom });
    const interaction = new FakeCommand(InteractionContextType.Guild);
    interaction.failEditReply = true;
    await expect(run(interaction)).resolves.toBeUndefined();
  });
});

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

// ── Page controls ──────────────────────────────────────────────────────────
//
// The carousel, proved end to end rather than assumed. A page turn is an
// ordinary action — nothing in this service names `page.turn` — so what makes
// Previous and Next edit the message they sit on is the button path itself:
// `deferUpdate` acknowledges without opening a response, and the relay's first
// delivery then goes out as `editReply`, which targets the message the
// component was attached to.
//
// Two things would break that, and both are asserted against by name. `reply`
// means nothing had acknowledged, so Discord opens a SECOND message under the
// card. `followUp` means the render produced more than one message, and every
// turn would leave another one behind it. The tests below run the real
// StreamRelay and the real InteractionRelayTarget, so those are the actual
// calls the adapter would make to Discord.

describe('page controls edit the message they are drawn on', () => {
  const turn = (page: number) =>
    encodeAction({ kind: 'page.turn', cursor: 'c1', page });

  /** One page of `/playlist list`, the shape a carousel sends. */
  const pageReply = (page: number): Reply => ({
    text: 'In your playlist:',
    card: { title: `Title ${page}`, role: 'entry' },
    paging: {
      page,
      pageCount: 12,
      cursor: 'c1',
      textFallback: `/playlist list page:${page}`,
    },
  });

  it('answers a page turn by EDITING, never by posting', async () => {
    const { run, dispatched } = build(pageReply(4));
    const interaction = new FakeButton(InteractionContextType.Guild, turn(4));
    await run(interaction);

    // The whole requirement, in one assertion: acknowledge the press, then
    // edit. Nothing else was called, so nothing else was sent.
    expect(interaction.calls).toEqual(['deferUpdate', 'editReply']);
    expect(interaction.calls).not.toContain('followUp');
    expect(interaction.calls).not.toContain('reply');
    expect(dispatched[0]?.actionId).toBe(turn(4));
  });

  it('replaces the card in place, so the same message now shows page 4', async () => {
    const { run } = build(pageReply(4));
    const interaction = new FakeButton(InteractionContextType.Guild, turn(4));
    await run(interaction);

    const body = interaction.editedWith as {
      content: string;
      embeds: { title?: string; footer?: { text: string } }[];
      components: { components: { label?: string }[] }[];
    };
    expect(body.content).toBe('In your playlist:');
    expect(body.embeds).toHaveLength(1);
    expect(body.embeds[0]?.title).toBe('Title 4');
    expect(body.embeds[0]?.footer).toEqual({ text: 'Page 4 of 12' });
    // And the edited message carries the controls to keep going with.
    expect(
      body.components.flatMap((r) => r.components.map((c) => c.label)),
    ).toEqual(['Previous', 'Next']);
  });

  it('leaves nothing behind however many pages are turned', async () => {
    // Each press is its own interaction on the same message, so the check that
    // matters is that NO press ever posts. Ten turns, ten edits, no residue.
    for (let page = 2; page <= 11; page += 1) {
      const { run } = build(pageReply(page));
      const interaction = new FakeButton(
        InteractionContextType.Guild,
        turn(page),
      );
      await run(interaction);
      expect(interaction.calls).toEqual(['deferUpdate', 'editReply']);
    }
  });

  it('edits in place in a DM too, where the message is real', async () => {
    // The privacy question changes what the message IS, not how it is reached:
    // an edit is an edit in both contexts, and neither may grow a sibling.
    const { run, dispatched } = build(pageReply(4));
    const interaction = new FakeButton(InteractionContextType.BotDM, turn(4));
    await run(interaction);
    expect(interaction.calls).toEqual(['deferUpdate', 'editReply']);
    expect(dispatched[0]?.ephemeral).toBe(false);
  });

  it('keeps an ephemeral page ephemeral without re-declaring it', async () => {
    // An edit inherits the flags of the message it edits, and re-sending them
    // is not how that works — `editReply` takes no privacy flag. The guard is
    // that the reply stays on the ephemeral path and never becomes a follow-up,
    // which is the one send that DOES have to ask for privacy again.
    const { run, dispatched } = build(pageReply(4));
    const interaction = new FakeButton(InteractionContextType.Guild, turn(4));
    await run(interaction);
    expect(dispatched[0]?.ephemeral).toBe(true);
    expect(interaction.calls).not.toContain('followUp');
    expect(interaction.editedWith).not.toMatchObject({
      flags: MessageFlags.Ephemeral,
    });
  });

  it('is not treated as a form-drawing action, so it always defers', async () => {
    // `page.turn` must never join FORM_DRAWING_ACTIONS: skipping the defer is
    // what would leave the relay with no response to edit, and the first
    // delivery would open a new message instead of replacing the card.
    const { run } = build(pageReply(4));
    const interaction = new FakeButton(InteractionContextType.Guild, turn(4));
    await run(interaction);
    expect(interaction.calls[0]).toBe('deferUpdate');
    expect(interaction.calls).not.toContain('showModal');
  });

  it('WOULD post a second message if a page ever rendered as two', async () => {
    // The negative assertions above are only worth something if `followUp` is
    // reachable from this harness at all — so here it is, reached. A reply that
    // renders to more than one message sends the extra as a NEW message, and on
    // a carousel that is a fresh sibling under the card after every single
    // turn. This is the contract a page has to keep, written as the failure it
    // avoids: one entry, one message, nothing trailing.
    const { run } = build({
      ...pageReply(4),
      followUps: [{ text: 'and another thing' }],
    });
    const interaction = new FakeButton(InteractionContextType.Guild, turn(4));
    await run(interaction);
    expect(interaction.calls).toEqual(['deferUpdate', 'editReply', 'followUp']);
  });

  it('degrades a stale page press warmly, and in place', async () => {
    // A cursor too big to ride inside a custom id spills to the pending store,
    // where a TTL eventually collects it — so a page button left alone long
    // enough comes back pointing at nothing. The core owns what that says; the
    // adapter's job is to route the id untouched and put the answer where the
    // dead button is, rather than dropping the press silently or posting the
    // apology as a new message underneath the stale card.
    const { run, dispatched } = build({
      text: 'That button is from an older Pendi.',
    });
    const interaction = new FakeButton(
      InteractionContextType.Guild,
      'r|gone-nonce',
    );
    await run(interaction);

    expect(dispatched[0]?.actionId).toBe('r|gone-nonce');
    expect(interaction.calls).toEqual(['deferUpdate', 'editReply']);
    expect(interaction.editedWith).toMatchObject({
      content: 'That button is from an older Pendi.',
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
