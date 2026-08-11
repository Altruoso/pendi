import { ButtonStyle, ComponentType, TextInputStyle } from 'discord.js';
import {
  buttonBudget,
  capLimit,
  CONSERVATIVE_LIMITS,
  decodeAction,
  DISCORD_LIMITS,
  MemoryPendingActionStore,
  type BotButton,
  type Reply,
} from '@pendi/bot-core';
import { CHOICE_MENU_ID } from './custom-id';
import { DISCORD_LAYOUT } from './discord-limits';
import {
  capabilitiesFor,
  CLEMENTINE,
  MAX_BUTTONS,
  renderModal,
  renderReply,
} from './renderer';

const store = () => new MemoryPendingActionStore();
const caps = capabilitiesFor(true);

const button = (
  label: string,
  style: BotButton['style'] = 'secondary',
): BotButton => ({
  label,
  style,
  action: { kind: 'pomodoro.ctl', op: 'stop' },
  textFallback: `/focus stop`,
});

describe('capabilitiesFor', () => {
  it('is ephemeral in a guild and not in a DM', () => {
    expect(capabilitiesFor(true).ephemeral).toBe(true);
    expect(capabilitiesFor(false).ephemeral).toBe(false);
  });

  it('reserves a row for a select menu, so a full message always fits', () => {
    // Twenty buttons is four rows; a select takes the fifth. Five is the cap.
    expect(MAX_BUTTONS).toBe(
      (DISCORD_LAYOUT.actionRows - 1) * DISCORD_LAYOUT.buttonsPerRow,
    );
    expect(caps.tier).toBe('rich');
    expect(caps.edits).toBe(true);
  });

  it('hands the core Discord limits, never letting it fall back', () => {
    // Omitting `limits` is not neutral: the core would use CONSERVATIVE_LIMITS,
    // a cramped floor meant for a caller with no platform in hand, and draw ten
    // select rows where twenty-five fit.
    expect(caps.limits).toBe(DISCORD_LIMITS);
    expect(caps.limits?.choiceOptions).toBe(25);
    expect(caps.limits?.cardFields).toBe(25);
    expect(caps.limits?.formFields).toBe(5);
    expect(capLimit(caps, 'choiceOptions')).toBe(25);
    expect(capLimit(caps, 'choiceOptions')).not.toBe(
      CONSERVATIVE_LIMITS.choiceOptions,
    );
  });

  it('keeps maxButtons and limits.buttons deliberately different', () => {
    // `limits.buttons` is Discord's raw ceiling; `maxButtons` is this adapter's
    // composition of it, and the core clamps to the composed one.
    expect(caps.limits?.buttons).toBe(25);
    expect(caps.maxButtons).toBe(20);
    expect(buttonBudget(caps)).toBe(20);
  });
});

describe('renderReply — text', () => {
  it('puts the answer in content and nothing else', async () => {
    const rendered = await renderReply({ text: 'All done ✓' }, caps, store());
    expect(rendered.primary).toEqual({
      content: 'All done ✓',
      embeds: [],
      components: [],
    });
    expect(rendered.followUps).toEqual([]);
  });

  it('continues a long answer in follow-up messages, in order', async () => {
    const text = `${'word '.repeat(600)}`.trim();
    const rendered = await renderReply({ text }, caps, store());
    expect(rendered.primary.content.length).toBeLessThanOrEqual(2000);
    expect(rendered.followUps.length).toBeGreaterThan(0);
    for (const message of rendered.followUps) {
      expect(message.content.length).toBeLessThanOrEqual(2000);
    }
  });

  it('renders the core follow-ups after the text continuation', async () => {
    const reply: Reply = {
      text: 'Here are the first few:',
      followUps: [{ text: '…and more:', actions: [button('Done ✓')] }],
    };
    const rendered = await renderReply(reply, caps, store());
    expect(rendered.followUps).toHaveLength(1);
    expect(rendered.followUps[0]?.content).toBe('…and more:');
    expect(rendered.followUps[0]?.components).toHaveLength(1);
  });
});

describe('renderReply — cards', () => {
  it('draws a card as one clementine embed', async () => {
    const reply: Reply = {
      text: 'Focusing — 12 min left',
      card: {
        title: 'Focusing',
        subtitle: '12 min left',
        fields: [
          { label: 'Phase', value: 'Focusing' },
          { label: 'Intervals', value: '2' },
        ],
      },
    };
    const rendered = await renderReply(reply, caps, store());
    expect(rendered.primary.embeds).toEqual([
      {
        title: 'Focusing',
        description: '12 min left',
        color: CLEMENTINE,
        fields: [
          { name: 'Phase', value: 'Focusing', inline: true },
          { name: 'Intervals', value: '2', inline: true },
        ],
      },
    ]);
  });

  it('draws an instant as a Discord timestamp, so it counts down unedited', async () => {
    const rendered = await renderReply(
      {
        text: 'Focusing',
        card: {
          title: 'Focusing',
          fields: [{ label: 'Ends', value: '2026-08-11T14:32:00.000Z' }],
        },
      },
      caps,
      store(),
    );
    const unix = Math.floor(Date.parse('2026-08-11T14:32:00.000Z') / 1000);
    expect(rendered.primary.embeds[0]?.fields?.[0]?.value).toBe(
      `<t:${unix}:t> (<t:${unix}:R>)`,
    );
  });

  it('leaves a value that is not an instant alone', async () => {
    const rendered = await renderReply(
      {
        text: 'x',
        card: {
          title: 'x',
          fields: [
            { label: 'Day', value: '2026-08-11' },
            { label: 'Remaining', value: '12 min left' },
          ],
        },
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.fields?.map((f) => f.value)).toEqual([
      '2026-08-11',
      '12 min left',
    ]);
  });

  it('never emits an empty field value, which Discord rejects outright', async () => {
    const rendered = await renderReply(
      {
        text: 'x',
        card: { title: 'x', fields: [{ label: 'Note', value: '' }] },
      },
      caps,
      store(),
    );
    expect(rendered.primary.embeds[0]?.fields?.[0]?.value).toBe('—');
  });
});

describe('renderReply — buttons', () => {
  it('maps every style, and gives a URL button no custom id', async () => {
    const reply: Reply = {
      text: 'Connect first',
      actions: [
        button('Go', 'primary'),
        button('Wait', 'secondary'),
        button('Disconnect', 'danger'),
        {
          label: 'Connect Pendi',
          style: 'primary',
          url: 'https://pendi.io/link/abc',
          textFallback: 'Connect Pendi: https://pendi.io/link/abc',
        },
      ],
    };
    const rendered = await renderReply(reply, caps, store());
    const row = rendered.primary.components[0];
    expect(row?.type).toBe(ComponentType.ActionRow);
    const buttons = row?.components as {
      style: number;
      custom_id?: string;
      url?: string;
    }[];
    expect(buttons.map((b) => b.style)).toEqual([
      ButtonStyle.Primary,
      ButtonStyle.Secondary,
      ButtonStyle.Danger,
      ButtonStyle.Link,
    ]);
    // A link carries no custom id and never comes back to us.
    expect(buttons[3]?.custom_id).toBeUndefined();
    expect(buttons[3]?.url).toBe('https://pendi.io/link/abc');
    expect(decodeAction(buttons[0]?.custom_id ?? '')).toEqual({
      kind: 'pomodoro.ctl',
      op: 'stop',
    });
  });

  it('breaks buttons into rows of five and never exceeds five rows', async () => {
    const actions = Array.from({ length: 40 }, (_, i) => button(`b${i}`));
    const rendered = await renderReply(
      { text: 'Lots', actions },
      caps,
      store(),
    );

    expect(rendered.primary.components.length).toBeLessThanOrEqual(
      DISCORD_LAYOUT.actionRows,
    );
    for (const row of rendered.primary.components) {
      expect(row.components.length).toBeLessThanOrEqual(
        DISCORD_LAYOUT.buttonsPerRow,
      );
    }
    // Nothing is dropped: `degrade` moved the overflow into follow-ups.
    const drawn =
      rendered.primary.components.reduce((n, r) => n + r.components.length, 0) +
      rendered.followUps.reduce(
        (n, m) => n + m.components.reduce((k, r) => k + r.components.length, 0),
        0,
      );
    expect(drawn).toBe(40);
  });

  it('fits a select AND a full button set inside five rows', async () => {
    const reply: Reply = {
      text: 'Pick one',
      actions: Array.from({ length: MAX_BUTTONS }, (_, i) => button(`b${i}`)),
      choices: {
        placeholder: 'Pick a to-do',
        options: [
          {
            label: 'Buy milk',
            action: { kind: 'todo.done', todoId: 'todo:1' },
            textFallback: '/todo done buy milk',
          },
        ],
      },
    };
    const rendered = await renderReply(reply, caps, store());
    expect(rendered.primary.components).toHaveLength(DISCORD_LAYOUT.actionRows);
    expect(rendered.primary.components[0]?.components[0]?.type).toBe(
      ComponentType.StringSelect,
    );
  });
});

describe('renderReply — select menus', () => {
  it('puts the action on the OPTION, and a marker on the menu', async () => {
    const reply: Reply = {
      text: 'Which one?',
      choices: {
        placeholder: 'Pick a to-do',
        options: [
          {
            label: 'Buy milk',
            description: 'from the corner shop',
            action: { kind: 'todo.done', todoId: 'todo:1' },
            textFallback: '/todo done buy milk',
          },
        ],
      },
    };
    const rendered = await renderReply(reply, caps, store());
    const menu = rendered.primary.components[0]?.components[0] as {
      type: number;
      custom_id: string;
      placeholder: string;
      options: { label: string; value: string; description?: string }[];
    };
    expect(menu.type).toBe(ComponentType.StringSelect);
    expect(menu.custom_id).toBe(CHOICE_MENU_ID);
    expect(menu.placeholder).toBe('Pick a to-do');
    expect(menu.options[0]?.description).toBe('from the corner shop');
    // One menu, many actions: the routing is the value.
    expect(decodeAction(menu.options[0]?.value ?? '')).toEqual({
      kind: 'todo.done',
      todoId: 'todo:1',
    });
  });
});

describe('renderModal', () => {
  const form: Reply = {
    text: 'How much?',
    form: {
      title: 'Log progress',
      fields: [
        { key: 'amount', label: 'How much', kind: 'number' },
        { key: 'note', label: 'A note', kind: 'text', required: false },
      ],
    },
  };

  it('identifies the modal by the action that drew it', async () => {
    const modal = renderModal(form, '1|progress.pick|pursuit|p1|');
    expect(modal?.custom_id).toBe('1|progress.pick|pursuit|p1|');
    expect(modal?.title).toBe('Log progress');
    expect(modal?.components).toHaveLength(2);
  });

  it('draws a number as a short text input that says so', () => {
    const modal = renderModal(form, 'id');
    const first = modal?.components[0] as {
      components: { style: number; required: boolean; placeholder?: string }[];
    };
    expect(first.components[0]?.style).toBe(TextInputStyle.Short);
    expect(first.components[0]?.required).toBe(true);
    expect(first.components[0]?.placeholder).toBe('A number');
    const second = modal?.components[1] as {
      components: { required: boolean }[];
    };
    expect(second.components[0]?.required).toBe(false);
  });

  it('is nothing at all for a reply with no form', () => {
    expect(renderModal({ text: 'hi' }, 'id')).toBeUndefined();
  });

  it('stays silent about a message when the caller can open a modal', async () => {
    const rendered = await renderReply(form, caps, store(), {
      modalId: 'action-id',
    });
    expect(rendered.modal).toBeDefined();
    // The form is still a form: it was NOT folded into the text, because it is
    // about to be drawn properly.
    expect(rendered.primary.content).toBe('How much?');
  });

  it('folds a form nobody can open into the CORE the wording', async () => {
    // No modal id means the interaction is already acknowledged, so the ask has
    // to survive as words. The sentence comes from bot-core's own `degrade`, so
    // it is the same one every text-only surface shows.
    const asMessage = await renderReply(form, caps, store());
    expect(asMessage.modal).toBeUndefined();
    expect(asMessage.primary.content).toContain('How much?');
    expect(asMessage.primary.content).toContain(
      'Log progress — tell me: How much, A note (optional)',
    );
  });

  it('adds the caller note naming the doors that work', async () => {
    const asMessage = await renderReply(form, caps, store(), {
      formNote: 'Or pass amount: on the command.',
    });
    expect(asMessage.primary.content).toContain(
      'Or pass amount: on the command.',
    );
  });

  it('does not fold a select menu away while folding a form', async () => {
    // The fold runs on a reply carrying only the text and the form, precisely
    // so a select — which Discord draws perfectly well — survives it.
    const withBoth: Reply = {
      ...form,
      choices: {
        placeholder: 'Pick a to-do',
        options: [
          {
            label: 'Buy milk',
            action: { kind: 'todo.done', todoId: 'todo:1' },
            textFallback: '/todo done buy milk',
          },
        ],
      },
    };
    const rendered = await renderReply(withBoth, caps, store());
    expect(rendered.primary.components[0]?.components[0]?.type).toBe(
      ComponentType.StringSelect,
    );
  });
});
